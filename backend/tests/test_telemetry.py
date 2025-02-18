"""Telemetry ingest + vehicle snapshot tests."""

from __future__ import annotations

import pytest

VIN = "1ZVBP8AM5C0000001"


@pytest.mark.asyncio
async def test_telemetry_ingest_accepts_batch(client, demo_auth):
    body = {
        "vin": VIN,
        "events": [
            {
                "ts": "2026-04-23T18:59:58Z",
                "speed_kph": 72.5,
                "battery_soc": 0.84,
                "lat": 42.317,
                "lon": -83.176,
                "fault_codes": [],
            },
            {
                "ts": "2026-04-23T19:00:08Z",
                "speed_kph": 70.0,
                "battery_soc": 0.83,
                "lat": 42.32,
                "lon": -83.18,
                "fault_codes": ["P0420"],
            },
        ],
    }
    resp = await client.post("/api/telemetry/ingest", headers=demo_auth, json=body)
    assert resp.status_code == 202
    data = resp.json()
    assert data["accepted"] == 2
    assert data["queued"] == 0


@pytest.mark.asyncio
async def test_vehicle_snapshot_reflects_latest_event(client, demo_auth):
    # Seed an event.
    await client.post(
        "/api/telemetry/ingest",
        headers=demo_auth,
        json={
            "vin": VIN,
            "events": [
                {"ts": "2026-04-23T18:00:00Z", "speed_kph": 50.0, "battery_soc": 0.9}
            ],
        },
    )
    resp = await client.get(f"/api/vehicle/{VIN}", headers=demo_auth)
    assert resp.status_code == 200
    data = resp.json()
    assert data["vin"] == VIN
    assert data["model"] == "Compact EV"
    assert data["battery_soc"] == 0.9
    assert data["last_seen"].startswith("2026-04-23T18:00:00")


@pytest.mark.asyncio
async def test_vehicle_unknown_vin_returns_404(client, demo_auth):
    resp = await client.get("/api/vehicle/NOPE123", headers=demo_auth)
    assert resp.status_code == 404


@pytest.mark.asyncio
async def test_vehicle_trips_page_default(client, demo_auth):
    resp = await client.get(f"/api/vehicle/{VIN}/trips", headers=demo_auth)
    assert resp.status_code == 200
    data = resp.json()
    assert data["trips"] == []
    assert data["next_cursor"] is None
