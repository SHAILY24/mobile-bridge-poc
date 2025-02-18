"""OTA manifest tests."""

from __future__ import annotations

import pytest


@pytest.mark.asyncio
async def test_ota_manifest_returns_update(client, demo_auth):
    resp = await client.get(
        "/api/ota/manifest",
        headers=demo_auth,
        params={"vin": "1ZVBP8AM5C0000001", "current_version": "1.4.2"},
    )
    assert resp.status_code == 200
    data = resp.json()
    assert data["update_available"] is True
    assert data["target_version"] == "1.5.0"
    assert data["delta_url"].startswith("https://")
    assert data["size_bytes"] > 0
    assert len(data["sha256"]) == 64


@pytest.mark.asyncio
async def test_ota_manifest_noop_when_on_latest(client, demo_auth):
    resp = await client.get(
        "/api/ota/manifest",
        headers=demo_auth,
        params={"vin": "1ZVBP8AM5C0000001", "current_version": "1.5.0"},
    )
    assert resp.status_code == 200
    data = resp.json()
    assert data["update_available"] is False
    assert data["target_version"] is None


@pytest.mark.asyncio
async def test_ota_manifest_requires_auth(client):
    resp = await client.get(
        "/api/ota/manifest",
        params={"vin": "1ZVBP8AM5C0000001", "current_version": "1.4.2"},
    )
    assert resp.status_code == 401
