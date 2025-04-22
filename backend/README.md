# backend

FastAPI + async SQLAlchemy 2 backend for the mobile-bridge PoC.

```bash
uv sync
uv run alembic upgrade head
uv run uvicorn src.main:app --reload --port 13760
uv run pytest            # 23 tests
```

- Swagger UI: `http://localhost:13760/docs`
- Health: `http://localhost:13760/health`

Configuration is loaded by `pydantic-settings` from `.env` (see the
root `.env.example`). The package root is `src` — import as
`from src.xxx import ...`. All route I/O is async; ORM only, no raw
SQL in handlers. See the repository root `README.md` and
`docs/ARCHITECTURE.md` for the full picture.
