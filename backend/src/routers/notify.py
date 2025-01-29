"""Simulated push-notification route (admin only)."""

from __future__ import annotations

from fastapi import APIRouter, HTTPException, status
from sqlalchemy import select

from ..deps import AdminUserDep, SessionDep
from ..models import Device
from ..schemas import NotifyRequest, NotifyResponse
from ..services.push import dispatch

router = APIRouter(prefix="/api/notify", tags=["notify"])


@router.post("", status_code=status.HTTP_202_ACCEPTED, response_model=NotifyResponse)
async def notify(
    body: NotifyRequest,
    _admin: AdminUserDep,
    session: SessionDep,
) -> NotifyResponse:
    res = await session.execute(select(Device).where(Device.id == body.device_id))
    device = res.scalar_one_or_none()
    if device is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="device not found")
    result = dispatch(device, title=body.title, body=body.body, silent=body.silent)
    return NotifyResponse(**result)
