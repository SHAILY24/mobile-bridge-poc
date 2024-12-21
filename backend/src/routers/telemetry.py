"""Telemetry ingest route."""

from __future__ import annotations

from datetime import datetime, timezone

from fastapi import APIRouter, status
from sqlalchemy import select

from ..deps import CurrentUserDep, SessionDep
from ..models import TelemetryEvent, Vehicle
from ..schemas import TelemetryIngestRequest, TelemetryIngestResponse

router = APIRouter(prefix="/api/telemetry", tags=["telemetry"])


def _as_utc(dt: datetime | None) -> datetime | None:
    """Coerce a datetime to UTC-aware.

    SQLite reads `DateTime(timezone=True)` columns back as naive, even when
    the stored value was written as aware. Compare-against-aware then blows
    up with `TypeError`. This normaliser keeps the comparison safe.
    """
    if dt is None:
        return None
    if dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


@router.post(
    "/ingest",
    status_code=status.HTTP_202_ACCEPTED,
    response_model=TelemetryIngestResponse,
)
async def ingest(
    body: TelemetryIngestRequest,
    _user: CurrentUserDep,
    session: SessionDep,
) -> TelemetryIngestResponse:
    # Ensure the vehicle exists (auto-register unseen VINs for PoC).
    res = await session.execute(select(Vehicle).where(Vehicle.vin == body.vin))
    vehicle = res.scalar_one_or_none()
    if vehicle is None:
        vehicle = Vehicle(vin=body.vin, model="unknown")
        session.add(vehicle)

    accepted = 0
    latest_ts = _as_utc(vehicle.last_seen)
    latest_soc = vehicle.battery_soc
    for evt in body.events:
        evt_ts = _as_utc(evt.ts)
        session.add(
            TelemetryEvent(
                vin=body.vin,
                ts=evt_ts,
                speed_kph=evt.speed_kph,
                battery_soc=evt.battery_soc,
                lat=evt.lat,
                lon=evt.lon,
                fault_codes=list(evt.fault_codes),
            )
        )
        accepted += 1
        if evt_ts is not None and (latest_ts is None or evt_ts > latest_ts):
            latest_ts = evt_ts
            if evt.battery_soc is not None:
                latest_soc = evt.battery_soc

    if latest_ts is not None:
        vehicle.last_seen = latest_ts
    if latest_soc is not None:
        vehicle.battery_soc = latest_soc

    await session.commit()
    return TelemetryIngestResponse(accepted=accepted, queued=0)
