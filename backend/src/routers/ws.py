"""WebSocket route — `/ws/telemetry?token=<jwt>` demo stream.

The stream is a physics-coherent simulation, not random noise:

- Each seeded VIN holds its own `VinState` with speed (kph), battery SoC
  (0-1), and a lat/lon point.
- Every 2s we advance the state of one VIN (round-robin) with small
  bounded deltas: speed via a soft random walk on an AR(1)-ish schedule,
  battery drain proportional to recent speed, heading + small noise on
  lat/lon.
- That VIN's new state is pushed as a telemetry frame.
- If the state crosses a threshold (very low battery, fault code), we
  emit an `alert` frame too.
"""

from __future__ import annotations

import asyncio
import math
import random
from dataclasses import dataclass, field
from datetime import datetime, timezone

from fastapi import APIRouter, WebSocket, WebSocketDisconnect, status

from ..auth import user_from_ws_token
from ..db import get_sessionmaker

router = APIRouter(tags=["websocket"])


DEMO_VINS = [
    "1ZVBP8AM5C0000001",  # Compact EV
    "2T1BURHE0J0000002",  # Mid-size Sedan
    "3VWLL7AJ9B0000003",  # Crossover EV
]


@dataclass
class VinState:
    """Per-VIN simulator state, shared across all WS connections for stability."""

    vin: str
    speed_kph: float = 0.0
    battery_soc: float = 0.85
    lat: float = 42.317  # near Dearborn MI
    lon: float = -83.176
    heading: float = 0.0  # radians
    ticks: int = 0
    alert_cooldown: int = 0
    last_alert_code: str | None = field(default=None)


# Process-wide simulator state so every WS client sees the same fleet.
_vins: dict[str, VinState] = {
    DEMO_VINS[0]: VinState(vin=DEMO_VINS[0], speed_kph=72.0, battery_soc=0.84, heading=0.9),
    DEMO_VINS[1]: VinState(vin=DEMO_VINS[1], speed_kph=55.0, battery_soc=0.62, heading=2.2),
    DEMO_VINS[2]: VinState(vin=DEMO_VINS[2], speed_kph=12.0, battery_soc=0.45, heading=1.4),
}
_round_robin_index = 0
_tick_lock = asyncio.Lock()


def _advance(state: VinState) -> None:
    """Advance one VIN's state by ~2s. Mutates in place.

    Physics is intentionally simple but internally consistent:
      speed[t+1] = clamp(0.85 * speed[t] + noise + target, 0, 130)
      battery_soc[t+1] = soc[t] - (speed / 130) * 0.0006 per tick  (~2%/hr at highway)
      lat/lon moves ~speed-proportional along heading + small jitter
    """
    # Speed: mean-reverting random walk toward a target set by trip phase.
    # Parked -> accelerate; cruising -> hold; approaching stop -> decelerate.
    phase = (state.ticks // 30) % 3  # 0=accel, 1=cruise, 2=decel, ~1 min each
    target = {0: 85.0, 1: 70.0, 2: 20.0}[phase]
    noise = random.gauss(0, 3.0)
    state.speed_kph = max(0.0, min(130.0, 0.85 * state.speed_kph + 0.15 * target + noise))

    # Battery drain: 2s step, roughly proportional to speed. At ~80kph this
    # drains ~1% per minute. Also a 0.05% idle drain for HVAC/compute.
    drain = (state.speed_kph / 130.0) * 0.00065 + 0.00005
    state.battery_soc = max(0.0, state.battery_soc - drain)

    # Position: heading drifts slowly; lat/lon advances by speed-proportional step.
    state.heading += random.gauss(0, 0.05)
    meters_per_tick = state.speed_kph * (1000.0 / 3600.0) * 2.0  # 2s
    dlat = (meters_per_tick / 111_000.0) * math.cos(state.heading)
    dlon = (meters_per_tick / 111_000.0) * math.sin(state.heading) / max(
        0.1, math.cos(math.radians(state.lat))
    )
    state.lat += dlat
    state.lon += dlon

    state.ticks += 1
    if state.alert_cooldown > 0:
        state.alert_cooldown -= 1


def _maybe_alert(state: VinState) -> tuple[str, str] | None:
    """Emit at most one alert per VIN per ~60 ticks (~2min)."""
    if state.alert_cooldown > 0:
        return None
    if state.battery_soc < 0.15:
        state.alert_cooldown = 60
        state.last_alert_code = "low_battery"
        return ("low_battery", f"Battery at {round(state.battery_soc * 100)}% — plan a charging stop.")
    if state.speed_kph > 120.0:
        state.alert_cooldown = 60
        state.last_alert_code = "overspeed"
        return ("overspeed", f"Vehicle exceeded 120 kph ({round(state.speed_kph)} kph).")
    return None


async def _next_frame() -> dict:
    """Pick the next VIN in round-robin order, advance it, return a frame."""
    global _round_robin_index
    async with _tick_lock:
        vin = DEMO_VINS[_round_robin_index % len(DEMO_VINS)]
        _round_robin_index += 1
        state = _vins[vin]
        _advance(state)
        alert = _maybe_alert(state)

    frame: dict = {
        "type": "telemetry",
        "vin": state.vin,
        "ts": datetime.now(timezone.utc).isoformat(),
        "speed_kph": round(state.speed_kph, 1),
        "battery_soc": round(state.battery_soc, 3),
    }
    if alert is not None:
        frame["alert"] = {"code": alert[0], "message": alert[1]}
    return frame


@router.websocket("/ws/telemetry")
async def telemetry_ws(ws: WebSocket, token: str | None = None) -> None:
    """Push one VIN's simulated telemetry frame every ~2s."""
    sm = get_sessionmaker()
    async with sm() as session:
        user = await user_from_ws_token(token, session)
    if user is None:
        await ws.close(code=status.WS_1008_POLICY_VIOLATION)
        return

    await ws.accept()
    try:
        while True:
            frame = await _next_frame()
            # Split alert into its own frame so the frontend alert handler
            # can match on type == "alert" directly.
            if "alert" in frame:
                alert_payload = frame.pop("alert")
                await ws.send_json(frame)
                await ws.send_json({
                    "type": "alert",
                    "vin": frame["vin"],
                    "code": alert_payload["code"],
                    "message": alert_payload["message"],
                })
            else:
                await ws.send_json(frame)
            await asyncio.sleep(2.0)
    except WebSocketDisconnect:
        return
    except Exception:
        try:
            await ws.close()
        except Exception:
            pass
