"""OTA update manifest route."""

from __future__ import annotations

from fastapi import APIRouter, Query

from ..deps import CurrentUserDep
from ..schemas import OtaManifestResponse

router = APIRouter(prefix="/api/ota", tags=["ota"])

# PoC: a fixed "latest version" catalogue. A real backend would key this on VIN.
LATEST_VERSION = "1.5.0"
DELTA_ARTIFACTS: dict[str, dict] = {
    "1.4.2": {
        "delta_url": "https://mobile-bridge.example.com/mock-ota/delta-1.4.2-to-1.5.0.bin",
        "size_bytes": 4823104,
        "sha256": "deadbeef" + "0" * 56,
    },
    "1.4.1": {
        "delta_url": "https://mobile-bridge.example.com/mock-ota/delta-1.4.1-to-1.5.0.bin",
        "size_bytes": 5120000,
        "sha256": "cafebabe" + "0" * 56,
    },
}


def _semver_tuple(v: str) -> tuple[int, int, int]:
    parts = v.split(".")
    padded = (parts + ["0", "0", "0"])[:3]
    try:
        return tuple(int(p) for p in padded)  # type: ignore[return-value]
    except ValueError:
        return (0, 0, 0)


@router.get("/manifest", response_model=OtaManifestResponse)
async def manifest(
    _user: CurrentUserDep,
    vin: str = Query(...),
    current_version: str = Query(...),
) -> OtaManifestResponse:
    if _semver_tuple(current_version) >= _semver_tuple(LATEST_VERSION):
        return OtaManifestResponse(update_available=False)
    artifact = DELTA_ARTIFACTS.get(current_version) or {
        "delta_url": f"https://mobile-bridge.example.com/mock-ota/delta-{current_version}-to-{LATEST_VERSION}.bin",
        "size_bytes": 4_500_000,
        "sha256": "abadfeed" + "0" * 56,
    }
    return OtaManifestResponse(
        update_available=True,
        target_version=LATEST_VERSION,
        delta_url=artifact["delta_url"],
        size_bytes=artifact["size_bytes"],
        sha256=artifact["sha256"],
    )
