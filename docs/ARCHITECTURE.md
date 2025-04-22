# Architecture — mobile-bridge-poc

> **PoC banner:** simulated telemetry, simulated push providers, no real vehicle data.

Deep-dive companion to `README.md` and `llms.txt`. Read
`API_CONTRACTS.md` first — this document assumes those shapes.

---

## 1. Component diagram

```
+-----------------------------------------------------------+
|                    Browser (mobile-bridge.example.com)               |
|                                                            |
|  +------------------+      +-------------------------+     |
|  |    Dashboard     |      |    Mobile-sim           |     |
|  |  - WebSocket     |      |  - Auth (login /        |     |
|  |  - Fleet table   |      |    refresh / logout)    |     |
|  |  - Frame log     |      |  - Device register      |     |
|  |                  |      |  - Offline queue        |     |
|  |                  |      |  - Swift / Kotlin       |     |
|  |                  |      |    snippet panel        |     |
|  +--------+---------+      +-----------+-------------+     |
|           |                            |                   |
|           |  axios + WebSocket         |  axios            |
+-----------|----------------------------|-------------------+
            |                            |
            v                            v
+-----------------------------------------------------------+
|                FastAPI (uvicorn :13760)                    |
|                                                            |
|  routers/   auth  devices  telemetry  vehicle  sync        |
|             notify  ota  ws                                |
|                                                            |
|  services/                                                 |
|    push.py       — dispatch() — simulated FCM / APNs       |
|    seed.py       — demo users + multi-OEM VINs on empty DB |
|                                                            |
|  auth.py         — bcrypt, JWT encode/decode, jti per tok  |
|  deps.py         — SessionDep / CurrentUserDep / AdminDep  |
|  db.py           — async engine + sessionmaker             |
|  models.py       — SQLAlchemy 2 declarative ORM            |
|  schemas.py      — pydantic request/response DTOs          |
|                                                            |
|  routers/ws.py   — process-wide per-VIN VinState dict      |
|                    + round-robin 2s tick + physics advance |
+------------------------+----------------------------------+
                         |
                         v
              +--------------------+
              | SQLite (aiosqlite) |    Postgres swap via DSN
              +--------------------+
```

Everything inside the FastAPI box is one uvicorn process. Scaling
moves the physics simulator / broadcast fanout to Redis and the DB to
Postgres; the routing layer stays put.

---

## 2. Request lifecycle per endpoint

Every authenticated route runs: CORS → FastAPI dependency resolution
(`get_session` + `get_current_user` decoding the JWT) → route handler
→ session commit/rollback → response. What follows is what happens
*inside* the handler.

### `POST /api/auth/login`

1. Validate body against `LoginRequest`.
2. `authenticate_user()` loads by username, verifies `bcrypt.verify`.
3. Mint an access token (15 min) and a refresh token (7 days). Both
   are JWTs with payload `{sub, type, iat, exp, jti}`. The `jti` is a
   fresh UUID4 per issuance — guarantees byte-distinct tokens on
   back-to-back refreshes and gives us a future handle for a
   revocation list.
4. Return `{access_token, refresh_token, token_type: "bearer",
   expires_in}`.

### `POST /api/auth/refresh`

1. Decode refresh JWT; reject 401 if `type != "refresh"` or signature
   fails.
2. Look up the user by `sub`; reject 401 if gone.
3. Mint a new access + refresh pair (new `jti`s). Old refresh token is
   still valid until it expires on its own — **no server-side
   revocation yet** (see §7).
4. Return the new pair.

### `GET /api/auth/me`

`get_current_user` decodes the access JWT (rejecting `type != "access"`
or `exp` in the past) and returns `{user_id, username, role}`.

### `POST /api/devices/register`

Creates a row in `devices` linked to `user_id` with `platform`
(ios/android), `device_token`, `app_version`. Returns `device_id` +
`registered_at`. Real apps would upsert on `(user_id, device_token)`;
PoC creates on every call for demo clarity.

### `POST /api/telemetry/ingest`

1. Load (or auto-create) the `Vehicle` row for the VIN.
2. Insert each event as a `TelemetryEvent` row.
3. Update `vehicle.last_seen` + `vehicle.battery_soc` with the newest
   event. **Important:** both sides of the `ts > latest_ts` compare
   are coerced to UTC-aware via `_as_utc()` because SQLite returns
   `DateTime(timezone=True)` column values as naive, and pydantic
   inputs are aware — see the K-fix1 note in PROGRESS.md.
4. `session.commit()`. Return `{accepted, queued: 0}`.

### `GET /api/vehicle/{vin}`

One `SELECT`. Returns 404 if the VIN isn't seeded / hasn't appeared
in ingest.

### `GET /api/vehicle/{vin}/trips?cursor&limit`

1. Decode cursor (`base64(json({trip_id}))`) if present.
2. `SELECT … WHERE trip_id < cursor ORDER BY trip_id DESC LIMIT
   limit+1`.
3. If we got `limit+1` rows, slice the last one off and encode its id
   as `next_cursor`.
4. Return `{trips, next_cursor}`.

Cursor pagination is stable under concurrent inserts / deletes —
`OFFSET` would skip or duplicate rows when a trip finishes
mid-scroll.

### `POST /api/sync`

See §3.

### `POST /api/notify`

1. `AdminUserDep` — requires `role == "fleet-admin"`, else 403.
2. Load device row; 404 if missing.
3. Call `services.push.dispatch(device, title=…, body=…, silent=…)`.
4. The simulated dispatcher writes a structured log line
   `[simulated-push] provider=apns device_id=... …` and returns
   `{dispatched: true, provider: "apns"|"fcm", simulated: true}`.

### `GET /api/ota/manifest?vin&current_version`

Compares `current_version` to a hardcoded `LATEST_VERSION` (`1.5.0`).
If the device is current, `{update_available: false}`. Otherwise
returns a manifest with `delta_url`, `size_bytes`, `sha256` drawn from
an in-router dict. A real system would key this on `vin` to support
rollout rings.

### `WS /ws/telemetry`

1. Pull token from query `?token=…` (browsers can't set custom
   headers on the WS upgrade).
2. Decode via `user_from_ws_token()`; close with 1008 if bad.
3. `ws.accept()`.
4. Every 2s: pick the next VIN in the round-robin list, advance its
   `VinState` in place (see §3 for physics), send a `{type:
   "telemetry", vin, ts, speed_kph, battery_soc}` frame. Emit a
   separate `{type: "alert", vin, code, message}` frame when the VIN
   crosses a threshold (low battery, overspeed) with a 60-tick
   (~2 min) per-VIN cooldown.

`VinState` lives in a process-wide dict, so every connected WS client
sees the same fleet state. Scaling to multiple uvicorn workers means
moving this dict to Redis or an in-memory grid.

---

## 3. Offline-first sync walkthrough

The non-trivial piece. End-to-end below.

### Client side

In the live PoC the mobile-sim page keeps an **in-memory** per-phone
queue (iOS / Android). A real app uses on-device SQLite:

- iOS: Core Data or plain SQLite behind an actor.
- Android: Room DAO over SQLite, WAL mode.

Each queued op has the shape:

```ts
{ idempotency_key: UUID, op: string, payload: object }
```

When the user hits **Sync now** with the phone marked online, all
queued ops are POSTed as one batch to `/api/sync` with a
`client_last_sync_ts`.

### Server side — `routers/sync.py`

For each incoming op:

1. **Idempotent replay.** `SELECT FROM sync_ops WHERE
   idempotency_key = ?`. If found, return the stored `server_id` and
   skip the write. This is why a retry after a dropped network can't
   double-apply.
2. **Conflict check.** Derive a same-record key from the payload
   (`op.split('.')[0]` + the payload's `id` / `record_id` /
   `note_id`). Load any prior `SyncOp` rows in the same op-family and
   find one with the same record key.
3. **If a prior op exists and the server's timestamp is newer than
   `incoming.payload.ts`,** emit a `conflict`:
   `{idempotency_key, reason: "server-wins: server record is newer",
   server_value: prior_payload}`. Skip the write.
4. **Otherwise** insert a new `SyncOp(idempotency_key, op, payload,
   server_id=0, user_id=current_user.id)`, flush to assign the PK,
   then set `server_id = new_op.id` and append an `applied` entry.

After the loop, the handler selects `SyncOp` rows with `applied_at >
client_last_sync_ts` (skipping ops the client just sent us) and
returns them as `pulls`. That way one round-trip reconciles both
directions.

### Why server-wins on same-record edits

Chosen for the PoC because it is the honest middle ground:
last-write-wins silently loses edits; CRDTs are complex. For a
fleet-management context, a tech's note made in the shop beats a
driver's stale offline edit. The real product decision would be
per-record-type (CRDTs for note bodies, server-wins for status fields).

### Known limitations

- No vector clocks. Two offline clients editing the same record at
  the same wall-clock moment pick one winner by timestamp alone.
- Conflict body returns the server version. The client has to re-queue
  a merged edit itself; there's no three-way merge UI.
- tz handling: `same_key.applied_at` from SQLite comes back naive, so
  it's explicitly coerced to UTC-aware before comparing against
  `incoming_ts` (same fix as in telemetry — see PROGRESS K-fix1).

---

## 4. Push notification walkthrough

1. Admin (`role == "fleet-admin"`) issues `POST /api/notify` with
   `{device_id, title, body, silent}`.
2. `AdminUserDep` enforces the role; returns 403 if the caller is a
   `fleet-driver`.
3. Route loads the device row; 404 if missing.
4. `services.push.dispatch()` picks `"apns"` when
   `device.platform == "ios"` and `"fcm"` otherwise, logs a structured
   line describing the call that a real provider would receive, and
   returns `{dispatched: True, provider, simulated: True}`.
5. Handler returns 202.

There is **no** `PushProvider` class hierarchy in the current code —
`dispatch()` is a plain function. The "pluggable" story is: swap that
function body for a real call to the FCM v1 API or APNs HTTP/2, keep
the signature. Route, auth, device lookup, and response shape don't
change.

---

## 5. Data model

Actual schema from `backend/src/models.py`:

```
users(id, username UNIQUE, hashed_password, role, created_at)

devices(id, user_id FK→users, platform, device_token,
        app_version, registered_at)

vehicles(id, vin UNIQUE, model, last_seen NULLABLE, battery_soc NULLABLE)

telemetry_events(id, vin, ts, speed_kph NULLABLE, battery_soc NULLABLE,
                 lat NULLABLE, lon NULLABLE, fault_codes JSON)

trips(id, vin, start_ts, end_ts, distance_km)

sync_ops(id, idempotency_key UNIQUE, op, payload JSON,
         server_id, applied_at, user_id FK→users NULLABLE)
```

Indexes the ORM creates:

- `users(username)` — unique, primary lookup for login.
- `devices(user_id)` — finding this user's devices.
- `vehicles(vin)` — unique, every ingest looks up by VIN first.
- `telemetry_events(vin)` and `telemetry_events(ts)` — fleet feed
  queries.
- `trips(vin)` + primary-key scan for cursor pagination.
- `sync_ops(idempotency_key)` — both a unique constraint and an
  index; idempotent replay looks it up on every sync op.

All `DateTime` columns use `timezone=True`. SQLite returns them naive
on read (library quirk); the telemetry and sync handlers normalise to
UTC-aware before comparing.

What is **not** in the schema (despite earlier drafts of this doc):

- No `refresh_tokens` table. Refresh JWTs are stateless; a `jti` is
  present so a future denylist is easy to add. Revocation today = wait
  for `exp`.
- No `notes` or `applied_ops` table. Sync payloads are opaque JSON
  inside `sync_ops.payload`; the conflict check is schema-agnostic and
  keys off whatever id the payload exposes.
- No `ota_manifests` table. Manifests are a hardcoded dict in
  `routers/ota.py`. A real rollout plane would model them in the DB.

---

## 6. Deployment topology

### Reference single-host deployment

```
    Internet
       |
    CDN / TLS terminator (origin cert)
       |
    nginx (reverse proxy + static)
       |
       +-- /                     -> poc/frontend/dist (static, SPA try_files)
       +-- /api/*                -> proxy_pass http://127.0.0.1:13760
       +-- /ws/*                 -> proxy_pass http://127.0.0.1:13760 (Upgrade)
       +-- /docs, /openapi.json, -> proxy_pass http://127.0.0.1:13760
           /health
                                      |
                               uvicorn (managed by pm2
                               via ecosystem.config.js)
                                      |
                               SQLite file on disk
```

Single host. pm2 keeps uvicorn alive; nginx reloads on cert renewal.

### Scale path

```
    Internet
       |
    CloudFront / ALB
       |
       +-- static  -> S3 bucket (frontend dist)
       +-- /api    -> ECS / Cloud Run service (N replicas)
                         |
                         +-- Postgres (RDS)
                         +-- Redis (ElastiCache) for WS fanout + per-VIN state
                         +-- FCM / APNs via provider SDK
                         +-- Secrets Manager for JWT key, DB creds, provider keys
```

Rollout is incremental:

1. **Swap `DATABASE_URL` to Postgres DSN.** Re-run Alembic.
2. **Move the per-VIN `VinState` dict to Redis.** The WebSocket
   handler reads/writes through Redis instead of in-process; multiple
   uvicorn workers then share the simulation state.
3. **Replace `dispatch()` body with real FCM / APNs SDK calls.**
   Secrets come from AWS Secrets Manager.
4. **Package as a container.** Same `uv run uvicorn` command, pinned
   Python + system libs in the Dockerfile.

Nothing on the client changes. That is the point of the interface
boundaries — request contracts in `schemas.py` are the contract.

---

## 7. Open questions

Day-one discussion material with the real team:

- **Tenancy model.** Row-level per-OEM (cheaper) or schema-level
  (stronger isolation)? PoC treats one tenant.
- **Telemetry retention.** Hot for N days, then rolled up? PoC keeps
  everything forever.
- **OTA rollout safety.** Canary by `vin_prefix`? By random 1%? The
  manifest endpoint is dumb right now — real rollout needs a control
  plane.
- **Refresh-token revocation.** Currently stateless: `jti` is present
  but not denylisted. A proper denylist + family-revocation on reuse
  detection is the right next step for production.
- **Push deduplication.** If the same event fires the same
  notification from two services, dedupe server-side or trust the
  client? Dispatch today is silent on this.
- **Vehicle auth vs. user auth.** TCUs shouldn't be using the same
  JWT flow as drivers. mTLS with per-TCU device-identity certificates
  is the right answer; out of scope for the PoC.
- **Multi-worker WS fanout.** The in-process `VinState` dict breaks
  the moment there's more than one uvicorn worker. Redis pub/sub is
  the cheapest fix; NATS or Kafka when the fleet gets big.

---

## 8. Live test harness

`poc/docs/E2E_RESULTS.txt` captures the last run of `/tmp/e2e.py`
— 44 assertions covering every public route, every protected
endpoint with auth pass/fail, repeat ingest (tz-bug regression guard),
latency budget, idempotent sync replay, cursor pagination, OTA both
branches, and WebSocket round-robin + speed bounds + bad-token
rejection.

Running it locally:

```bash
python3 /tmp/e2e.py          # or adapt BASE to localhost
```
