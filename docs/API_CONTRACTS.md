# API Contracts — mobile-bridge-poc

Single source of truth for route shapes. Backend agent implements, frontend agent consumes, tests assert. Pydantic schemas live at `backend/src/schemas.py` — this file mirrors them in human form.

## Base URL
- Prod: `https://mobile-bridge.example.com`
- Dev: `http://localhost:13760`

All bodies are JSON unless noted. All timestamps are ISO-8601 UTC.

---

## Auth

### `POST /api/auth/login`
**Body:**
```json
{ "username": "demo", "password": "demo" }
```
**200 Response:**
```json
{
  "access_token": "eyJ...",
  "refresh_token": "eyJ...",
  "token_type": "bearer",
  "expires_in": 900
}
```

### `POST /api/auth/refresh`
**Body:** `{ "refresh_token": "..." }`
**200:** same as login.

### `GET /api/auth/me`  (Bearer required)
**200:** `{ "user_id": 1, "username": "demo", "role": "fleet-driver" }`

---

## Devices

### `POST /api/devices/register`  (Bearer required)
**Body:**
```json
{
  "platform": "ios" | "android",
  "device_token": "abc123...",
  "app_version": "1.4.2"
}
```
**201 Response:**
```json
{ "device_id": 7, "registered_at": "2026-04-23T19:00:00Z" }
```

---

## Telemetry

### `POST /api/telemetry/ingest`  (Bearer required)
Vehicle TCU sends batches. Simulated from mobile-sim panel.
**Body:**
```json
{
  "vin": "1ZVBP8AM5C0000001",
  "events": [
    {
      "ts": "2026-04-23T18:59:58Z",
      "speed_kph": 72.5,
      "battery_soc": 0.84,
      "lat": 42.317,
      "lon": -83.176,
      "fault_codes": []
    }
  ]
}
```
**202:** `{ "accepted": 1, "queued": 0 }`

### `GET /api/vehicle/{vin}`  (Bearer required)
**200:**
```json
{
  "vin": "1ZVBP8AM5C0000001",
  "model": "Compact EV",
  "last_seen": "2026-04-23T18:59:58Z",
  "battery_soc": 0.84
}
```

### `GET /api/vehicle/{vin}/trips?cursor=...&limit=20`  (Bearer required)
Cursor-paginated. Mobile-friendly.
**200:**
```json
{
  "trips": [ { "trip_id": 12, "start_ts": "...", "end_ts": "...", "distance_km": 42.1 } ],
  "next_cursor": "eyJ0cmlwX2lkIjogMTJ9"
}
```

---

## Offline-first sync

### `POST /api/sync`  (Bearer required)
Mobile sends batched pending operations from local SQLite queue.
**Body:**
```json
{
  "operations": [
    {
      "idempotency_key": "uuid-...",
      "op": "note.create",
      "payload": { "vin": "...", "text": "...", "ts": "..." }
    }
  ],
  "client_last_sync_ts": "2026-04-23T18:50:00Z"
}
```
**200:**
```json
{
  "applied": [ { "idempotency_key": "...", "server_id": 42 } ],
  "conflicts": [],
  "server_ts": "2026-04-23T19:00:00Z",
  "pulls": [ { "op": "note.create", "server_id": 41, "payload": {} } ]
}
```

Conflict-resolution strategy: **server-wins on same-record edits; last-write-wins otherwise.** Idempotency key prevents duplicate application.

---

## Push notifications (simulated)

### `POST /api/notify`  (Bearer required, admin only)
**Body:**
```json
{
  "device_id": 7,
  "title": "Scheduled maintenance",
  "body": "Your vehicle needs a tyre rotation.",
  "silent": false
}
```
**202:** `{ "dispatched": true, "provider": "apns", "simulated": true }`

Backend logs the provider call it *would* have made. No real FCM/APNs keys.

---

## OTA updates

### `GET /api/ota/manifest?vin=...&current_version=1.4.2`  (Bearer required)
**200:**
```json
{
  "update_available": true,
  "target_version": "1.5.0",
  "delta_url": "https://mobile-bridge.example.com/mock-ota/delta-1.4.2-to-1.5.0.bin",
  "size_bytes": 4823104,
  "sha256": "deadbeef..."
}
```

---

## WebSocket

### `WS /ws/telemetry`  (Bearer as query `?token=...`)
Server pushes JSON frames:
```json
{ "type": "telemetry", "vin": "...", "ts": "...", "speed_kph": ..., "battery_soc": ... }
{ "type": "alert", "vin": "...", "code": "low_battery", "message": "..." }
```

---

## Error shape
```json
{ "detail": "human readable", "code": "optional_machine_code" }
```

Standard HTTP codes: 400 (bad body), 401 (no/bad token), 403 (forbidden), 404 (not found), 409 (conflict), 422 (validation), 429 (rate limited), 500 (server).

---

## Seeded demo users (dev only)
- `demo / demo` → role `fleet-driver`
- `admin / admin` → role `fleet-admin`

## Seeded demo VINs (dev only)
Synthetic, OEM-neutral. Structurally valid but invented; not tied to any
manufacturer.
- `1ZVBP8AM5C0000001` — Compact EV
- `2T1BURHE0J0000002` — Mid-size Sedan
- `3VWLL7AJ9B0000003` — Crossover EV
