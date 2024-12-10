"""Pydantic schemas — SoT for API shapes (mirrors docs/API_CONTRACTS.md verbatim).

Frontend reads these shapes. Any change here must update API_CONTRACTS.md in the
same commit.
"""

from __future__ import annotations

from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field


# ---------- Auth ----------


class LoginRequest(BaseModel):
    username: str
    password: str


class TokenResponse(BaseModel):
    access_token: str
    refresh_token: str
    token_type: Literal["bearer"] = "bearer"
    expires_in: int


class RefreshRequest(BaseModel):
    refresh_token: str


class MeResponse(BaseModel):
    user_id: int
    username: str
    role: str


# ---------- Devices ----------


class DeviceRegisterRequest(BaseModel):
    platform: Literal["ios", "android"]
    device_token: str
    app_version: str


class DeviceRegisterResponse(BaseModel):
    device_id: int
    registered_at: datetime


# ---------- Telemetry ----------


class TelemetryEventIn(BaseModel):
    ts: datetime
    speed_kph: float | None = None
    battery_soc: float | None = None
    lat: float | None = None
    lon: float | None = None
    fault_codes: list[str] = Field(default_factory=list)


class TelemetryIngestRequest(BaseModel):
    vin: str
    events: list[TelemetryEventIn]


class TelemetryIngestResponse(BaseModel):
    accepted: int
    queued: int = 0


class VehicleSnapshot(BaseModel):
    vin: str
    model: str
    last_seen: datetime | None = None
    battery_soc: float | None = None


class TripSummary(BaseModel):
    trip_id: int
    start_ts: datetime
    end_ts: datetime
    distance_km: float


class TripsPage(BaseModel):
    trips: list[TripSummary]
    next_cursor: str | None = None


# ---------- Sync ----------


class SyncOperation(BaseModel):
    """One pending op from the mobile queue."""

    model_config = ConfigDict(extra="forbid")

    idempotency_key: str
    op: str
    payload: dict


class SyncRequest(BaseModel):
    operations: list[SyncOperation]
    client_last_sync_ts: datetime | None = None


class SyncApplied(BaseModel):
    idempotency_key: str
    server_id: int


class SyncConflict(BaseModel):
    idempotency_key: str
    reason: str
    server_value: dict | None = None


class SyncPull(BaseModel):
    op: str
    server_id: int
    payload: dict


class SyncResponse(BaseModel):
    applied: list[SyncApplied]
    conflicts: list[SyncConflict]
    server_ts: datetime
    pulls: list[SyncPull]


# ---------- Notify ----------


class NotifyRequest(BaseModel):
    device_id: int
    title: str
    body: str
    silent: bool = False


class NotifyResponse(BaseModel):
    dispatched: bool
    provider: Literal["apns", "fcm"]
    simulated: bool = True


# ---------- OTA ----------


class OtaManifestResponse(BaseModel):
    update_available: bool
    target_version: str | None = None
    delta_url: str | None = None
    size_bytes: int | None = None
    sha256: str | None = None


# ---------- Error ----------


class ErrorResponse(BaseModel):
    detail: str
    code: str | None = None
