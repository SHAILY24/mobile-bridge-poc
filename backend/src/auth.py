"""JWT + OAuth2 password flow + current-user dependency."""

from __future__ import annotations

import uuid
from datetime import datetime, timedelta, timezone
from typing import Annotated, Literal

from fastapi import Depends, HTTPException, Query, status
from fastapi.security import OAuth2PasswordBearer
from jose import JWTError, jwt
from passlib.context import CryptContext
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from .config import get_settings
from .db import get_session
from .models import User

# bcrypt is fine for the PoC; password lengths are bounded by demo seed values.
pwd_context = CryptContext(schemes=["bcrypt"], deprecated="auto")

oauth2_scheme = OAuth2PasswordBearer(tokenUrl="/api/auth/login", auto_error=False)


def hash_password(password: str) -> str:
    return pwd_context.hash(password)


def verify_password(plain: str, hashed: str) -> bool:
    return pwd_context.verify(plain, hashed)


def _create_token(sub: str, kind: Literal["access", "refresh"], expires_delta: timedelta) -> str:
    settings = get_settings()
    now = datetime.now(timezone.utc)
    payload = {
        "sub": sub,
        "type": kind,
        "iat": int(now.timestamp()),
        "exp": int((now + expires_delta).timestamp()),
        # RFC 7519 jti — unique identifier per issuance. Guarantees every
        # token is byte-distinct (so a refresh within the same second still
        # produces a rotated value), and gives us a key to revoke against
        # later if we add a denylist.
        "jti": uuid.uuid4().hex,
    }
    return jwt.encode(payload, settings.jwt_secret, algorithm=settings.jwt_algorithm)


def create_access_token(username: str) -> str:
    settings = get_settings()
    return _create_token(
        username,
        "access",
        timedelta(minutes=settings.access_token_expire_minutes),
    )


def create_refresh_token(username: str) -> str:
    settings = get_settings()
    return _create_token(
        username,
        "refresh",
        timedelta(days=settings.refresh_token_expire_days),
    )


def access_token_ttl_seconds() -> int:
    return get_settings().access_token_expire_minutes * 60


def decode_token(token: str, *, expected_type: Literal["access", "refresh"]) -> dict:
    settings = get_settings()
    try:
        payload = jwt.decode(token, settings.jwt_secret, algorithms=[settings.jwt_algorithm])
    except JWTError as exc:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="invalid token",
            headers={"WWW-Authenticate": "Bearer"},
        ) from exc
    if payload.get("type") != expected_type:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail=f"expected {expected_type} token",
            headers={"WWW-Authenticate": "Bearer"},
        )
    return payload


async def authenticate_user(session: AsyncSession, username: str, password: str) -> User | None:
    res = await session.execute(select(User).where(User.username == username))
    user = res.scalar_one_or_none()
    if user is None or not verify_password(password, user.hashed_password):
        return None
    return user


async def get_current_user(
    token: Annotated[str | None, Depends(oauth2_scheme)],
    session: Annotated[AsyncSession, Depends(get_session)],
) -> User:
    if not token:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="missing token",
            headers={"WWW-Authenticate": "Bearer"},
        )
    payload = decode_token(token, expected_type="access")
    username = payload.get("sub")
    if not username:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="invalid token payload",
            headers={"WWW-Authenticate": "Bearer"},
        )
    res = await session.execute(select(User).where(User.username == username))
    user = res.scalar_one_or_none()
    if user is None:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="user not found")
    return user


async def require_admin(
    user: Annotated[User, Depends(get_current_user)],
) -> User:
    if user.role != "fleet-admin":
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="admin only")
    return user


async def user_from_ws_token(token: str | None, session: AsyncSession) -> User | None:
    """WebSocket helper — returns the user or None (caller closes with 4401)."""
    if not token:
        return None
    try:
        payload = jwt.decode(
            token,
            get_settings().jwt_secret,
            algorithms=[get_settings().jwt_algorithm],
        )
    except JWTError:
        return None
    if payload.get("type") != "access":
        return None
    username = payload.get("sub")
    if not username:
        return None
    res = await session.execute(select(User).where(User.username == username))
    return res.scalar_one_or_none()


# Re-exports used by dependency typing elsewhere.
WsTokenQuery = Annotated[str | None, Query(alias="token")]
