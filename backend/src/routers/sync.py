"""Offline-first batch sync.

Behavior (from API_CONTRACTS.md):
- For each op, look up `idempotency_key` in `sync_ops` — if present, return the
  stored `server_id` (idempotent replay).
- Otherwise apply the op, persist a SyncOp record, return the new server_id.
- Conflict strategy: server-wins on same-record edits (timestamp-based);
  last-write-wins otherwise.
- `pulls` lists server-side sync ops applied since `client_last_sync_ts`.
"""

from __future__ import annotations

from datetime import datetime, timezone

from fastapi import APIRouter
from sqlalchemy import select

from ..deps import CurrentUserDep, SessionDep
from ..models import SyncOp
from ..schemas import (
    SyncApplied,
    SyncConflict,
    SyncPull,
    SyncRequest,
    SyncResponse,
)

router = APIRouter(prefix="/api/sync", tags=["sync"])


def _parse_ts(raw: str | None) -> datetime | None:
    if not raw:
        return None
    try:
        if isinstance(raw, datetime):
            return raw if raw.tzinfo else raw.replace(tzinfo=timezone.utc)
        return datetime.fromisoformat(raw.replace("Z", "+00:00"))
    except ValueError:
        return None


def _payload_ts(payload: dict) -> datetime | None:
    ts = payload.get("ts") or payload.get("updated_at")
    if isinstance(ts, datetime):
        return ts if ts.tzinfo else ts.replace(tzinfo=timezone.utc)
    if isinstance(ts, str):
        return _parse_ts(ts)
    return None


def _same_record_key(op: SyncOp) -> str | None:
    """Stable identity for 'same record edits' — (op-family, record id)."""
    family = op.op.split(".")[0] if op.op else None
    payload = op.payload or {}
    rid = payload.get("id") or payload.get("record_id") or payload.get("note_id")
    if family and rid is not None:
        return f"{family}:{rid}"
    return None


@router.post("", response_model=SyncResponse)
async def sync(
    body: SyncRequest,
    user: CurrentUserDep,
    session: SessionDep,
) -> SyncResponse:
    applied: list[SyncApplied] = []
    conflicts: list[SyncConflict] = []
    newly_created_ids: set[int] = set()

    for op in body.operations:
        # Idempotent replay — return the previously applied result.
        existing = (
            await session.execute(
                select(SyncOp).where(SyncOp.idempotency_key == op.idempotency_key)
            )
        ).scalar_one_or_none()
        if existing is not None:
            applied.append(
                SyncApplied(idempotency_key=op.idempotency_key, server_id=existing.server_id)
            )
            continue

        # Conflict check — server-wins on same-record edits if server payload is newer.
        same_key = None
        incoming_ts = _payload_ts(op.payload)
        record_key = None
        record_family = op.op.split(".")[0] if op.op else None
        rid = op.payload.get("id") or op.payload.get("record_id") or op.payload.get("note_id")
        if record_family and rid is not None:
            record_key = f"{record_family}:{rid}"
        if record_key is not None:
            candidates = (
                await session.execute(
                    select(SyncOp).where(SyncOp.op.like(f"{record_family}.%"))
                )
            ).scalars().all()
            for cand in candidates:
                if _same_record_key(cand) == record_key:
                    same_key = cand
                    break

        if same_key is not None:
            server_ts = _payload_ts(same_key.payload) or same_key.applied_at
            # SQLite returns tz-naive datetimes even for timezone-aware columns;
            # coerce both sides to UTC-aware before comparing.
            if server_ts is not None and server_ts.tzinfo is None:
                server_ts = server_ts.replace(tzinfo=timezone.utc)
            if server_ts and incoming_ts and server_ts > incoming_ts:
                conflicts.append(
                    SyncConflict(
                        idempotency_key=op.idempotency_key,
                        reason="server-wins: server record is newer",
                        server_value=same_key.payload,
                    )
                )
                continue
            # last-write-wins — fall through and persist new op as the winning version.

        new_op = SyncOp(
            idempotency_key=op.idempotency_key,
            op=op.op,
            payload=op.payload,
            server_id=0,  # set after flush
            user_id=user.id,
        )
        session.add(new_op)
        await session.flush()  # populate PK
        new_op.server_id = new_op.id
        applied.append(SyncApplied(idempotency_key=op.idempotency_key, server_id=new_op.server_id))
        newly_created_ids.add(new_op.id)

    await session.commit()

    # Pulls — server-side ops applied since client's last sync, excluding ops the
    # client just sent us this round.
    client_cut = body.client_last_sync_ts
    pull_stmt = select(SyncOp)
    if client_cut is not None:
        cut = client_cut if client_cut.tzinfo else client_cut.replace(tzinfo=timezone.utc)
        pull_stmt = pull_stmt.where(SyncOp.applied_at > cut)
    pull_stmt = pull_stmt.order_by(SyncOp.applied_at.asc())
    pull_rows = (await session.execute(pull_stmt)).scalars().all()
    pulls = [
        SyncPull(op=row.op, server_id=row.server_id, payload=row.payload)
        for row in pull_rows
        if row.id not in newly_created_ids
    ]

    return SyncResponse(
        applied=applied,
        conflicts=conflicts,
        server_ts=datetime.now(timezone.utc),
        pulls=pulls,
    )
