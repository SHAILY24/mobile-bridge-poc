"""Auth routes — login, refresh, me."""

from __future__ import annotations

import pytest


@pytest.mark.asyncio
async def test_login_returns_tokens(client):
    resp = await client.post(
        "/api/auth/login", json={"username": "demo", "password": "demo"}
    )
    assert resp.status_code == 200
    body = resp.json()
    assert body["token_type"] == "bearer"
    assert body["expires_in"] > 0
    assert body["access_token"].count(".") == 2
    assert body["refresh_token"].count(".") == 2


@pytest.mark.asyncio
async def test_login_rejects_bad_password(client):
    resp = await client.post(
        "/api/auth/login", json={"username": "demo", "password": "wrong"}
    )
    assert resp.status_code == 401


@pytest.mark.asyncio
async def test_me_requires_token(client):
    resp = await client.get("/api/auth/me")
    assert resp.status_code == 401


@pytest.mark.asyncio
async def test_me_returns_profile(client, demo_auth):
    resp = await client.get("/api/auth/me", headers=demo_auth)
    assert resp.status_code == 200
    body = resp.json()
    assert body["username"] == "demo"
    assert body["role"] == "fleet-driver"
    assert isinstance(body["user_id"], int)


@pytest.mark.asyncio
async def test_refresh_issues_new_access_token(client, demo_tokens):
    resp = await client.post(
        "/api/auth/refresh", json={"refresh_token": demo_tokens["refresh_token"]}
    )
    assert resp.status_code == 200
    new_tokens = resp.json()
    assert new_tokens["access_token"]
    # Use the new access token on a protected endpoint.
    me = await client.get(
        "/api/auth/me",
        headers={"Authorization": f"Bearer {new_tokens['access_token']}"},
    )
    assert me.status_code == 200


@pytest.mark.asyncio
async def test_refresh_rejects_access_token(client, demo_tokens):
    resp = await client.post(
        "/api/auth/refresh", json={"refresh_token": demo_tokens["access_token"]}
    )
    assert resp.status_code == 401
