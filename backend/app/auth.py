from __future__ import annotations

import hashlib
import logging
import os
import uuid
from datetime import datetime, timezone
from typing import AsyncGenerator

from dotenv import load_dotenv
from fastapi import Depends, HTTPException, Request
from fastapi_users import BaseUserManager, FastAPIUsers, UUIDIDMixin
from fastapi_users.authentication import (
    AuthenticationBackend,
    BearerTransport,
    JWTStrategy,
)
from fastapi_users_db_sqlalchemy import SQLAlchemyUserDatabase
from sqlalchemy import select

from .db import get_async_session
from .models_db import ApiKey, User, get_user_db

logger = logging.getLogger(__name__)

# This module is imported before main.py runs load_dotenv(), so load it here
# to ensure JWT_SECRET from backend/.env is visible for the startup check.
load_dotenv()

_JWT_PLACEHOLDER_VALUES = {
    "",
    "replace-with-a-long-random-string",
    "dev-secret-change-me",
    "__JWT_SECRET__",
}
_JWT_MIN_LENGTH = 32


def _load_jwt_secret() -> str:
    secret = os.getenv("JWT_SECRET", "").strip()
    if secret in _JWT_PLACEHOLDER_VALUES or len(secret) < _JWT_MIN_LENGTH:
        raise RuntimeError(
            "JWT_SECRET is missing, a known placeholder, or shorter than "
            f"{_JWT_MIN_LENGTH} characters. Refusing to start with an insecure "
            "signing key. Generate one with:\n"
            '  python -c "import secrets; print(secrets.token_hex(32))"\n'
            "and set it as JWT_SECRET in backend/.env."
        )
    return secret


JWT_SECRET = _load_jwt_secret()

JWT_LIFETIME_SECONDS = int(os.getenv("JWT_LIFETIME_SECONDS", str(7 * 24 * 3600)))
ADMIN_EMAILS = {
    email.strip().lower()
    for email in os.getenv("ADMIN_EMAILS", "").split(",")
    if email.strip()
}


class UserManager(UUIDIDMixin, BaseUserManager[User, uuid.UUID]):
    reset_password_token_secret = JWT_SECRET
    verification_token_secret = JWT_SECRET

    async def on_after_register(
        self, user: User, request: Request | None = None
    ) -> None:
        logger.info("User registered id=%s email=%s", user.id, user.email)
        # Automatically request email verification token on registration
        try:
            await self.request_verify(user, request)
        except Exception as exc:
            logger.error("Failed to automatically request verify: %s", exc)

    async def on_after_request_verify(
        self, user: User, token: str, request: Request | None = None
    ) -> None:
        logger.info("Verification requested for user id=%s email=%s", user.id, user.email)
        from .email_service import send_verification_email
        sent = await send_verification_email(user.email, token)
        if not sent:
            logger.error("Failed to send verification email to user_id=%s", user.id)


async def get_user_manager(
    user_db: SQLAlchemyUserDatabase = Depends(get_user_db),
) -> AsyncGenerator[UserManager, None]:
    yield UserManager(user_db)


bearer_transport = BearerTransport(tokenUrl="api/auth/jwt/login")


def get_jwt_strategy() -> JWTStrategy:
    return JWTStrategy(secret=JWT_SECRET, lifetime_seconds=JWT_LIFETIME_SECONDS)


auth_backend = AuthenticationBackend(
    name="jwt",
    transport=bearer_transport,
    get_strategy=get_jwt_strategy,
)

fastapi_users = FastAPIUsers[User, uuid.UUID](get_user_manager, [auth_backend])

current_active_user = fastapi_users.current_user(active=True)
current_active_verified_user = fastapi_users.current_user(active=True, verified=True)
optional_current_active_user = fastapi_users.current_user(
    active=True, optional=True
)
optional_current_active_verified_user = fastapi_users.current_user(
    active=True, verified=True, optional=True
)


async def get_api_key(
    request: Request,
    session: "AsyncSession" = Depends(get_async_session),
) -> User:
    """Authenticate via X-API-Key header. Raises 401 if missing/invalid/revoked."""
    raw_key = request.headers.get("X-API-Key")
    if not raw_key:
        raise HTTPException(status_code=401, detail="Missing X-API-Key header")

    key_hash = hashlib.sha256(raw_key.encode()).hexdigest()
    prefix = raw_key[:12]

    result = await session.execute(
        select(ApiKey).where(
            ApiKey.key_prefix == prefix,
            ApiKey.key_hash == key_hash,
            ApiKey.is_active == True,
        )
    )
    api_key_row = result.scalar_one_or_none()
    if api_key_row is None:
        raise HTTPException(status_code=401, detail="Invalid or revoked API key")

    api_key_row.last_used_at = datetime.now(timezone.utc)
    await session.commit()

    # Record the authenticating key on the request so downstream dependencies
    # can read its collection binding. The auth dependencies all return a bare
    # `User`, which cannot express "this caller is scoped to collection X".
    request.state.api_key_id = api_key_row.id
    request.state.api_key_collection_id = api_key_row.collection_id

    user_result = await session.execute(select(User).where(User.id == api_key_row.user_id))
    user = user_result.scalar_one_or_none()
    if user is None or not user.is_active:
        raise HTTPException(status_code=401, detail="User not found or inactive")
    if not user.is_verified:
        raise HTTPException(status_code=403, detail="Email verification required")
    return user


def api_key_collection_id(request: Request) -> str | None:
    """The collection this request's API key is bound to, if any.

    Returns None for browser (JWT) sessions and for unbound keys, which both
    mean "scope to the caller's own documents".
    """
    return getattr(request.state, "api_key_collection_id", None)


async def require_superuser(
    user: User = Depends(current_active_user),
    session: "AsyncSession" = Depends(get_async_session),
) -> User:
    """Dependency that fails if the current user is not a superuser."""
    if user.email.lower() in ADMIN_EMAILS and not user.is_superuser:
        user.is_superuser = True
        await session.commit()
        await session.refresh(user)
    if not user.is_superuser:
        raise HTTPException(status_code=403, detail="Superuser access required")
    return user


async def get_current_user_or_api_key(
    request: Request,
    user_from_jwt: User | None = Depends(optional_current_active_user),
    session: "AsyncSession" = Depends(get_async_session),
) -> User:
    """Authenticate via JWT Bearer token OR X-API-Key header. Raises 401 if neither is valid."""
    if user_from_jwt is not None:
        return user_from_jwt

    raw_key = request.headers.get("X-API-Key")
    if raw_key:
        try:
            return await get_api_key(request, session)
        except HTTPException:
            pass

    raise HTTPException(status_code=401, detail="Not authenticated")


async def get_optional_user(
    request: Request,
    user_from_jwt: User | None = Depends(optional_current_active_user),
    session: "AsyncSession" = Depends(get_async_session),
) -> User | None:
    """Return User via JWT Bearer or X-API-Key header. Returns None if neither is provided (does NOT raise)."""
    if user_from_jwt is not None:
        return user_from_jwt

    raw_key = request.headers.get("X-API-Key")
    if raw_key:
        try:
            return await get_api_key(request, session)
        except HTTPException:
            pass

    return None


async def get_current_verified_user_or_api_key(
    request: Request,
    user_from_jwt: User | None = Depends(optional_current_active_verified_user),
    session: "AsyncSession" = Depends(get_async_session),
) -> User:
    """Authenticate via JWT Bearer token OR X-API-Key header, requiring verification. Raises 401/403 if invalid."""
    if user_from_jwt is not None:
        return user_from_jwt

    raw_key = request.headers.get("X-API-Key")
    if raw_key:
        try:
            return await get_api_key(request, session)
        except HTTPException as exc:
            raise exc

    raise HTTPException(status_code=401, detail="Not authenticated")
