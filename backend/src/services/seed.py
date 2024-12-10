"""Startup seed — populates demo users + VINs when DB is empty."""

from __future__ import annotations

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from ..auth import hash_password
from ..models import User, Vehicle

DEMO_USERS = [
    {"username": "demo", "password": "demo", "role": "fleet-driver"},
    {"username": "admin", "password": "admin", "role": "fleet-admin"},
]

DEMO_VINS = [
    # Synthetic, OEM-neutral demo fleet. VINs are structurally valid but
    # invented; the WMI prefixes are not tied to any specific manufacturer.
    ("1ZVBP8AM5C0000001", "Compact EV"),
    ("2T1BURHE0J0000002", "Mid-size Sedan"),
    ("3VWLL7AJ9B0000003", "Crossover EV"),
]


async def seed_if_empty(session: AsyncSession) -> None:
    """Insert demo users + vehicles if the relevant tables are empty."""
    users = (await session.execute(select(User).limit(1))).first()
    if users is None:
        for u in DEMO_USERS:
            session.add(
                User(
                    username=u["username"],
                    hashed_password=hash_password(u["password"]),
                    role=u["role"],
                )
            )

    vehicles = (await session.execute(select(Vehicle).limit(1))).first()
    if vehicles is None:
        for vin, model in DEMO_VINS:
            session.add(Vehicle(vin=vin, model=model))

    await session.commit()
