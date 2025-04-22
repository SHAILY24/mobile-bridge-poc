# mobile-bridge-poc

> **PoC banner:** simulated telemetry, simulated push providers, no real vehicle data.

A FastAPI + React proof-of-concept for a Python + Cloud + Mobile-bridge
backend. The backend acts as the seam between a connected-vehicle cloud
platform and the consumer mobile apps that consume it: auth with
refresh, device registration, telemetry ingest, offline-first sync,
simulated push, OTA manifest, and a WebSocket live feed.

This is a generic, vendor-neutral reference implementation. All seeded
vehicles use synthetic, invented VINs and are not tied to any
manufacturer.

---

## What this is

A small, end-to-end working stand-in for the kind of service a vehicle
OEM or a Tier-1 supplier would ship. Both halves of the app are meant
to be clicked:

- **Dashboard** shows the live WebSocket stream — a physics-coherent
  simulator (per-VIN state, mean-reverting speed, battery drain
  proportional to speed) pushes a frame every 2 seconds, round-robin
  across 3 seeded VINs.
- **Mobile-sim** is a click-by-click simulation of an iOS or Android
  client: login / refresh / logout, device registration with a
  simulated APNs or FCM token, offline queue with idempotency keys,
  batched sync on reconnect. The Swift or Kotlin equivalent of each
  click is shown in a live-updating snippet panel.
- **How it works** is a plain-English architecture page.
- **Source** is an in-page browser of every file in the repo.

Scope is deliberately narrow. SQLite (not Postgres), simulated FCM and
APNs (no real keys), no multi-tenant auth. The point is the shape of
the boundary, not production hardening. Every external provider is
behind a function boundary so the swap to a real one is a one-module
change.

---

## Stack

- **Backend:** Python 3.12, FastAPI, async SQLAlchemy 2, Alembic,
  pydantic-settings, python-jose (JWT), passlib/bcrypt. Managed with
  `uv`.
- **Frontend:** React 18, Vite 5, TypeScript (strict),
  `@tanstack/react-query`, axios, react-router. Managed with `bun`.
- **Tests:** pytest (23 backend unit/integration tests) plus a
  44-assertion end-to-end harness.
- **Process/serve (reference):** uvicorn under pm2 behind nginx.

---

## How to run locally

### Backend

```bash
cd backend
uv sync
uv run alembic upgrade head
uv run uvicorn src.main:app --reload --port 13760
```

- Swagger UI: `http://localhost:13760/docs`
- Health: `http://localhost:13760/health`
- Seeded users: `demo / demo` (role `fleet-driver`), `admin / admin`
  (role `fleet-admin`).
- Seeded VINs (synthetic, OEM-neutral; invented but structurally
  valid):
  - `1ZVBP8AM5C0000001` — Compact EV
  - `2T1BURHE0J0000002` — Mid-size Sedan
  - `3VWLL7AJ9B0000003` — Crossover EV

### Frontend

```bash
cd frontend
bun install
bun run dev
```

Vite opens on `http://localhost:5173` and proxies `/api/*` + `/ws/*`
to `http://localhost:13760`. CORS on the backend accepts it.

### Tests

```bash
cd backend
uv run pytest            # 23 backend unit/integration tests
```

An end-to-end harness output snapshot is in `docs/E2E_RESULTS.txt`
(44 assertions).

---

## Environment variables

Copy `.env.example` to `.env`. Backend loads via `pydantic-settings`.

| Key | Purpose |
|---|---|
| `APP_NAME` | Shown in Swagger title + /health response. |
| `APP_ENV` | `dev` or `prod`. |
| `APP_PORT` | Uvicorn bind port. Default `13760`. |
| `JWT_SECRET` | HS256 signing key. Rotate per env. Prod should move to RS256 + KMS. |
| `JWT_ALGORITHM` | `HS256` by default. |
| `ACCESS_TOKEN_EXPIRE_MINUTES` | Default `15`. |
| `REFRESH_TOKEN_EXPIRE_DAYS` | Default `7`. |
| `DATABASE_URL` | Async DSN. Dev: `sqlite+aiosqlite:///./dev.sqlite3`. Postgres is a drop-in swap. |
| `FCM_API_KEY` | Stubbed (`simulate`). Real value replaces the dispatcher. |
| `APNS_TEAM_ID` / `APNS_KEY_ID` | Stubbed. |
| `CORS_ORIGINS` | Comma-separated allowlist. |

`.env` is git-ignored. `.env.example` is checked in as the template.
No real secrets are stored in this repo.

---

## Architecture summary

```
            +---------------------------+
            |  React + Vite frontend    |
            |  - Dashboard              |
            |  - Mobile-sim             |
            |  - How it works           |
            |  - Source browser         |
            +-------------+-------------+
                          |
                 HTTPS (JSON) + WSS
                          |
            +-------------v-------------+
            |   FastAPI (uvicorn)       |
            |   - JWT access + refresh  |
            |   - RFC 7519 jti per token|
            |   - Async SQLAlchemy 2    |
            |   - Physics-coherent WS   |
            |     simulator (in-proc)   |
            |   - Sync engine (idem)    |
            |   - Push dispatcher (sim) |
            +------+-------+------+-----+
                   |       |      |
                   |       |      +--> simulated FCM/APNs (log intent)
                   |       +--> in-process broadcaster (one uvicorn worker)
                   |
            +------v---------+
            |  SQLite        |
            |  (dev.sqlite3) |  <-- Postgres via DSN swap
            +----------------+
```

The backend is the pivot. Mobile clients POST batched ops to
`/api/sync`; the same records surface on the dashboard over WebSocket.
Offline-first idempotency and server-wins conflict resolution live in
the sync engine.

See `docs/ARCHITECTURE.md` for the per-endpoint lifecycle, the
offline-first sync walkthrough, the push flow, the data model, and the
scale path (Postgres, Redis-backed broadcaster, containerised workers).

---

## Repository layout

```
.
├── README.md
├── llms.txt                   # 1-page project pitch
├── ecosystem.config.js        # pm2 entry (reference)
├── .env.example
├── docs/
│   ├── API_CONTRACTS.md       # single source of truth for routes
│   ├── ARCHITECTURE.md        # deep-dive
│   └── E2E_RESULTS.txt        # captured end-to-end harness output
├── backend/
│   ├── pyproject.toml, uv.lock, alembic.ini
│   ├── alembic/               # migrations
│   ├── src/
│   │   ├── main.py            # FastAPI app factory, router mount, seed on startup
│   │   ├── config.py          # pydantic-settings
│   │   ├── db.py              # async engine + sessionmaker
│   │   ├── models.py          # SQLAlchemy 2 declarative ORM
│   │   ├── schemas.py         # pydantic request/response DTOs
│   │   ├── auth.py            # JWT + bcrypt + get_current_user dep
│   │   ├── deps.py            # SessionDep / CurrentUserDep / AdminUserDep
│   │   ├── routers/           # auth, devices, telemetry, vehicle, sync, notify, ota, ws
│   │   └── services/          # push (simulated FCM/APNs), seed
│   └── tests/                 # pytest, 23 tests, httpx TestClient
└── frontend/
    ├── package.json, bun.lock, vite.config.ts, tsconfig*.json
    ├── index.html
    └── src/
        ├── App.tsx, main.tsx, styles.css
        ├── api/               # axios-typed clients (one file per resource)
        ├── store/             # auth provider + WS hook
        ├── components/        # Nav, Banner, ExplainBox, OfflineBanner
        └── routes/            # Dashboard, MobileSim, Architecture, SourceBrowser
```

---

## Reference deployment

A single-host reference topology (uvicorn under pm2, nginx serving the
static frontend build and reverse-proxying `/api`, `/ws`, `/docs`,
`/openapi.json`, `/health`) is described in `docs/ARCHITECTURE.md` §6,
along with the scale path to Postgres, a Redis-backed broadcaster, and
containerised workers.

---

## AI usage

Built with an AI coding assistant as a pair-programmer. Design
decisions — the API contract, the sync conflict strategy, cursor
pagination over offset, the JWT refresh interceptor approach, and the
async session lifecycle / tz-aware datetime debugging — were
author-driven. The assistant handled scaffolding, boilerplate, and a
second pair of eyes on edge cases. Every file went through review.

---

## License

MIT. See `LICENSE`.
