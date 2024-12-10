"""FastAPI app — mounts routers, CORS, startup seed."""

from __future__ import annotations

from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from .config import get_settings
from .db import get_engine, get_sessionmaker
from .models import Base
from .routers import auth as auth_router
from .routers import devices as devices_router
from .routers import notify as notify_router
from .routers import ota as ota_router
from .routers import sync as sync_router
from .routers import telemetry as telemetry_router
from .routers import vehicle as vehicle_router
from .routers import ws as ws_router
from .services.seed import seed_if_empty


@asynccontextmanager
async def lifespan(app: FastAPI):
    """Create schema (dev fallback) + seed demo data."""
    engine = get_engine()
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
    async with get_sessionmaker()() as session:
        await seed_if_empty(session)
    yield


def create_app() -> FastAPI:
    settings = get_settings()
    app = FastAPI(
        title=settings.app_name,
        version="0.1.0",
        lifespan=lifespan,
    )
    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origins_list,
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )

    for r in (
        auth_router.router,
        devices_router.router,
        telemetry_router.router,
        vehicle_router.router,
        sync_router.router,
        notify_router.router,
        ota_router.router,
        ws_router.router,
    ):
        app.include_router(r)

    @app.get("/health", tags=["health"])
    async def health() -> dict:
        return {"ok": True, "service": settings.app_name}

    return app


app = create_app()
