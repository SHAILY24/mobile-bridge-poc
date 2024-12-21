"""Vehicle snapshot + trips-page routes."""

from __future__ import annotations

import base64
import json

from fastapi import APIRouter, HTTPException, Query, status
from sqlalchemy import select

from ..deps import CurrentUserDep, SessionDep
from ..models import Trip, Vehicle
from ..schemas import TripSummary, TripsPage, VehicleSnapshot

router = APIRouter(prefix="/api/vehicle", tags=["vehicle"])


@router.get("/{vin}", response_model=VehicleSnapshot)
async def get_vehicle(
    vin: str,
    _user: CurrentUserDep,
    session: SessionDep,
) -> VehicleSnapshot:
    res = await session.execute(select(Vehicle).where(Vehicle.vin == vin))
    v = res.scalar_one_or_none()
    if v is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="vin not found")
    return VehicleSnapshot(vin=v.vin, model=v.model, last_seen=v.last_seen, battery_soc=v.battery_soc)


def _encode_cursor(trip_id: int) -> str:
    return base64.urlsafe_b64encode(json.dumps({"trip_id": trip_id}).encode()).decode()


def _decode_cursor(cursor: str | None) -> int | None:
    if not cursor:
        return None
    try:
        obj = json.loads(base64.urlsafe_b64decode(cursor.encode()).decode())
        return int(obj["trip_id"])
    except Exception as exc:  # noqa: BLE001 — untrusted input
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail="bad cursor"
        ) from exc


@router.get("/{vin}/trips", response_model=TripsPage)
async def list_trips(
    vin: str,
    _user: CurrentUserDep,
    session: SessionDep,
    cursor: str | None = Query(default=None),
    limit: int = Query(default=20, ge=1, le=100),
) -> TripsPage:
    after_id = _decode_cursor(cursor)
    stmt = select(Trip).where(Trip.vin == vin).order_by(Trip.id.desc())
    if after_id is not None:
        stmt = stmt.where(Trip.id < after_id)
    stmt = stmt.limit(limit + 1)
    res = await session.execute(stmt)
    rows = list(res.scalars().all())
    has_more = len(rows) > limit
    rows = rows[:limit]
    trips = [
        TripSummary(
            trip_id=t.id, start_ts=t.start_ts, end_ts=t.end_ts, distance_km=t.distance_km
        )
        for t in rows
    ]
    next_cursor = _encode_cursor(rows[-1].id) if has_more and rows else None
    return TripsPage(trips=trips, next_cursor=next_cursor)
