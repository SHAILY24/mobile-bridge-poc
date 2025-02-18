"""Pytest fixtures — isolated in-memory SQLite + httpx ASGI client per test."""

from __future__ import annotations

import os

# Ensure settings never try to read a real .env during tests.
os.environ.setdefault("DATABASE_URL", "sqlite+aiosqlite:///:memory:")
os.environ.setdefault("JWT_SECRET", "test-secret")

from collections.abc import AsyncIterator

import pytest_asyncio
from httpx import ASGITransport, AsyncClient
from sqlalchemy.ext.asyncio import (
    AsyncSession,
    async_sessionmaker,
    create_async_engine,
)

from src import db as db_module
from src.main import create_app
from src.models import Base
from src.services.seed import seed_if_empty


@pytest_asyncio.fixture
async def engine() -> AsyncIterator:
    eng = create_async_engine("sqlite+aiosqlite:///:memory:", future=True)
    async with eng.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
    db_module.override_engine(eng)
    sm = async_sessionmaker(bind=eng, expire_on_commit=False, class_=AsyncSession)
    async with sm() as session:
        await seed_if_empty(session)
    yield eng
    await eng.dispose()


@pytest_asyncio.fixture
async def client(engine) -> AsyncIterator[AsyncClient]:
    """Build app WITHOUT lifespan so the test engine override is honoured."""
    app = create_app()
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as ac:
        yield ac


async def _login(client: AsyncClient, username: str, password: str) -> dict:
    resp = await client.post(
        "/api/auth/login", json={"username": username, "password": password}
    )
    assert resp.status_code == 200, resp.text
    return resp.json()


@pytest_asyncio.fixture
async def demo_tokens(client: AsyncClient) -> dict:
    return await _login(client, "demo", "demo")


@pytest_asyncio.fixture
async def admin_tokens(client: AsyncClient) -> dict:
    return await _login(client, "admin", "admin")


@pytest_asyncio.fixture
async def demo_auth(demo_tokens) -> dict:
    return {"Authorization": f"Bearer {demo_tokens['access_token']}"}


@pytest_asyncio.fixture
async def admin_auth(admin_tokens) -> dict:
    return {"Authorization": f"Bearer {admin_tokens['access_token']}"}
