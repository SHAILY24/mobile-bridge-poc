"""Simulated push-notification tests."""

from __future__ import annotations

import pytest


@pytest.mark.asyncio
async def test_notify_requires_admin(client, demo_auth):
    # Driver tries to call admin-only endpoint.
    resp = await client.post(
        "/api/notify",
        headers=demo_auth,
        json={"device_id": 1, "title": "x", "body": "y", "silent": False},
    )
    assert resp.status_code == 403


@pytest.mark.asyncio
async def test_notify_dispatches_to_registered_device(client, demo_auth, admin_auth):
    # Driver registers their iOS device first.
    r1 = await client.post(
        "/api/devices/register",
        headers=demo_auth,
        json={"platform": "ios", "device_token": "ios-token-xyz", "app_version": "1.4.2"},
    )
    assert r1.status_code == 201
    device_id = r1.json()["device_id"]

    # Admin dispatches a simulated push.
    r2 = await client.post(
        "/api/notify",
        headers=admin_auth,
        json={
            "device_id": device_id,
            "title": "Scheduled maintenance",
            "body": "Your vehicle needs a tyre rotation.",
            "silent": False,
        },
    )
    assert r2.status_code == 202
    body = r2.json()
    assert body["dispatched"] is True
    assert body["simulated"] is True
    assert body["provider"] == "apns"  # because the device registered as iOS


@pytest.mark.asyncio
async def test_notify_404_on_unknown_device(client, admin_auth):
    resp = await client.post(
        "/api/notify",
        headers=admin_auth,
        json={"device_id": 9999, "title": "x", "body": "y", "silent": True},
    )
    assert resp.status_code == 404
