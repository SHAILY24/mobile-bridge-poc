"""Offline-first batch sync tests."""

from __future__ import annotations

import pytest


def _op(key: str, op: str, payload: dict) -> dict:
    return {"idempotency_key": key, "op": op, "payload": payload}


@pytest.mark.asyncio
async def test_sync_applies_new_operations(client, demo_auth):
    body = {
        "operations": [
            _op("key-1", "note.create", {"vin": "V1", "text": "check tyres", "ts": "2026-04-23T18:00:00Z"}),
            _op("key-2", "note.create", {"vin": "V1", "text": "wash it", "ts": "2026-04-23T18:01:00Z"}),
        ],
        "client_last_sync_ts": None,
    }
    resp = await client.post("/api/sync", headers=demo_auth, json=body)
    assert resp.status_code == 200
    data = resp.json()
    assert len(data["applied"]) == 2
    assert data["conflicts"] == []
    server_ids = {a["server_id"] for a in data["applied"]}
    assert len(server_ids) == 2
    assert all(isinstance(sid, int) and sid > 0 for sid in server_ids)


@pytest.mark.asyncio
async def test_sync_is_idempotent_on_replay(client, demo_auth):
    body = {
        "operations": [
            _op("idem-42", "note.create", {"vin": "V2", "text": "foo", "ts": "2026-04-23T18:00:00Z"}),
        ],
        "client_last_sync_ts": None,
    }
    first = await client.post("/api/sync", headers=demo_auth, json=body)
    assert first.status_code == 200
    sid_first = first.json()["applied"][0]["server_id"]

    # Replay the exact same op — same server_id, no duplicate.
    second = await client.post("/api/sync", headers=demo_auth, json=body)
    assert second.status_code == 200
    sid_second = second.json()["applied"][0]["server_id"]
    assert sid_first == sid_second


@pytest.mark.asyncio
async def test_sync_detects_server_wins_conflict(client, demo_auth):
    # First op: server already has an update for note id=7 at ts=19:00.
    server_op = {
        "operations": [
            _op(
                "server-side-edit",
                "note.update",
                {"id": 7, "text": "server version", "ts": "2026-04-23T19:00:00Z"},
            )
        ],
        "client_last_sync_ts": None,
    }
    r1 = await client.post("/api/sync", headers=demo_auth, json=server_op)
    assert r1.status_code == 200
    assert len(r1.json()["applied"]) == 1

    # Client sends an older edit for the same record — should conflict.
    client_op = {
        "operations": [
            _op(
                "stale-client-edit",
                "note.update",
                {"id": 7, "text": "stale client version", "ts": "2026-04-23T18:00:00Z"},
            )
        ],
        "client_last_sync_ts": None,
    }
    r2 = await client.post("/api/sync", headers=demo_auth, json=client_op)
    assert r2.status_code == 200
    data = r2.json()
    assert len(data["conflicts"]) == 1
    assert data["conflicts"][0]["idempotency_key"] == "stale-client-edit"
    assert data["applied"] == []


@pytest.mark.asyncio
async def test_sync_pulls_server_changes(client, demo_auth):
    # Session A uploads an op.
    up = {
        "operations": [
            _op("up-1", "note.create", {"vin": "V3", "text": "hello", "ts": "2026-04-23T17:00:00Z"})
        ],
        "client_last_sync_ts": None,
    }
    r1 = await client.post("/api/sync", headers=demo_auth, json=up)
    assert r1.status_code == 200

    # Session B asks for pulls since an old timestamp — should see session A's op.
    pull = {
        "operations": [],
        "client_last_sync_ts": "2026-01-01T00:00:00Z",
    }
    r2 = await client.post("/api/sync", headers=demo_auth, json=pull)
    assert r2.status_code == 200
    pulls = r2.json()["pulls"]
    assert any(p["op"] == "note.create" and p["payload"].get("vin") == "V3" for p in pulls)
