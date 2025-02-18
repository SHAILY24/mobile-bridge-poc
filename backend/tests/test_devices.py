"""Device-registration tests."""

from __future__ import annotations

import pytest


@pytest.mark.asyncio
async def test_device_register_requires_auth(client):
    resp = await client.post(
        "/api/devices/register",
        json={"platform": "ios", "device_token": "tok-1", "app_version": "1.4.2"},
    )
    assert resp.status_code == 401


@pytest.mark.asyncio
async def test_device_register_returns_device_id(client, demo_auth):
    resp = await client.post(
        "/api/devices/register",
        headers=demo_auth,
        json={"platform": "ios", "device_token": "tok-abc", "app_version": "1.4.2"},
    )
    assert resp.status_code == 201
    body = resp.json()
    assert isinstance(body["device_id"], int)
    assert body["device_id"] > 0
    assert "registered_at" in body


@pytest.mark.asyncio
async def test_device_register_rejects_unknown_platform(client, demo_auth):
    resp = await client.post(
        "/api/devices/register",
        headers=demo_auth,
        json={"platform": "windows", "device_token": "t", "app_version": "1.0.0"},
    )
    assert resp.status_code == 422
