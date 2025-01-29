"""Simulated push-notification dispatcher.

Logs the intent that a real FCM/APNs provider call would have made, and returns a
deterministic response. No real credentials are used.
"""

from __future__ import annotations

import logging
from typing import Literal

from ..models import Device

logger = logging.getLogger("mobile_bridge.push")


def dispatch(device: Device, *, title: str, body: str, silent: bool) -> dict:
    """Pretend to dispatch to APNs (iOS) or FCM (Android)."""
    provider: Literal["apns", "fcm"] = "apns" if device.platform == "ios" else "fcm"
    logger.info(
        "[simulated-push] provider=%s device_id=%s token=%s silent=%s title=%r body=%r",
        provider,
        device.id,
        device.device_token[:12] + "…",
        silent,
        title,
        body,
    )
    return {"dispatched": True, "provider": provider, "simulated": True}
