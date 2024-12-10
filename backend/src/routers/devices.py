"""Device-registration routes."""

from __future__ import annotations

from fastapi import APIRouter, status

from ..deps import CurrentUserDep, SessionDep
from ..models import Device
from ..schemas import DeviceRegisterRequest, DeviceRegisterResponse

router = APIRouter(prefix="/api/devices", tags=["devices"])


@router.post(
    "/register",
    status_code=status.HTTP_201_CREATED,
    response_model=DeviceRegisterResponse,
)
async def register_device(
    body: DeviceRegisterRequest,
    user: CurrentUserDep,
    session: SessionDep,
) -> DeviceRegisterResponse:
    device = Device(
        user_id=user.id,
        platform=body.platform,
        device_token=body.device_token,
        app_version=body.app_version,
    )
    session.add(device)
    await session.commit()
    await session.refresh(device)
    return DeviceRegisterResponse(
        device_id=device.id,
        registered_at=device.registered_at,
    )
