"""
routes_password_reset.py — Password reset endpoints for AI Document Search.

Endpoints
---------
POST /api/auth/forgot-password
    Body: { "email": "user@example.com" }
    Always returns 200 (no user enumeration).
    Generates a signed JWT reset token (1 h TTL) and emails it via Resend.

POST /api/auth/reset-password
    Body: { "token": "<jwt>", "password": "<new password>" }
    Verifies token, checks user exists and is active, updates password hash.

Both endpoints are intentionally rate-limit friendly and never reveal
whether an email address exists in the database.
"""
from __future__ import annotations

import logging
import os
from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Depends, HTTPException
from jose import JWTError, jwt
from pydantic import BaseModel, EmailStr
from sqlalchemy import func, select

from .db import get_async_session
from .email_service import send_password_reset_email
from .models_db import User
from fastapi_users.password import PasswordHelper

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/api/auth", tags=["auth"])

# Reuse the same secret as JWT auth — already validated on startup in auth.py
_JWT_SECRET = os.getenv("JWT_SECRET", "dev-secret-change-me")
_RESET_TOKEN_EXPIRE_HOURS = 1
_RESET_TOKEN_AUDIENCE = "ai-doc-search:password-reset"

_password_helper = PasswordHelper()


# ── schemas ──────────────────────────────────────────────────────────────────

class ForgotPasswordRequest(BaseModel):
    email: EmailStr


class ResetPasswordRequest(BaseModel):
    token: str
    password: str


# ── helpers ───────────────────────────────────────────────────────────────────

def _create_reset_token(user_id: str) -> str:
    expire = datetime.now(timezone.utc) + timedelta(hours=_RESET_TOKEN_EXPIRE_HOURS)
    payload = {
        "sub": user_id,
        "exp": expire,
        "aud": _RESET_TOKEN_AUDIENCE,
    }
    return jwt.encode(payload, _JWT_SECRET, algorithm="HS256")


def _decode_reset_token(token: str) -> str:
    """Returns user_id (str) or raises HTTPException 400."""
    try:
        payload = jwt.decode(
            token,
            _JWT_SECRET,
            algorithms=["HS256"],
            audience=_RESET_TOKEN_AUDIENCE,
        )
        user_id: str | None = payload.get("sub")
        if not user_id:
            raise HTTPException(status_code=400, detail="Invalid reset token")
        return user_id
    except JWTError:
        raise HTTPException(status_code=400, detail="Invalid or expired reset token")


# ── endpoints ─────────────────────────────────────────────────────────────────

@router.post("/forgot-password", status_code=200)
async def forgot_password(
    body: ForgotPasswordRequest,
    session=Depends(get_async_session),
):
    """
    Request a password reset link.
    Always returns 200 so attackers cannot enumerate registered emails.
    """
    email_norm = body.email.strip().lower()
    result = await session.execute(
        select(User).where(func.lower(User.email) == email_norm)
    )
    user: User | None = result.scalar_one_or_none()

    if user and user.is_active:
        token = _create_reset_token(str(user.id))
        sent = await send_password_reset_email(user.email, token)
        if not sent:
            # Log but still return 200 — don't leak info
            logger.error(
                "forgot_password: email send failed for user_id=%s", user.id
            )

    # Always the same response — no user enumeration
    return {
        "success": True,
        "message": "If that email is registered you will receive a reset link shortly.",
    }


@router.post("/reset-password", status_code=200)
async def reset_password(
    body: ResetPasswordRequest,
    session=Depends(get_async_session),
):
    """
    Consume a reset token and set a new password.
    Token is a signed JWT (1 h TTL) containing the user_id.
    """
    if len(body.password) < 8:
        raise HTTPException(
            status_code=422, detail="Password must be at least 8 characters."
        )

    user_id = _decode_reset_token(body.token)

    from uuid import UUID
    try:
        uid = UUID(user_id)
    except ValueError:
        raise HTTPException(status_code=400, detail="Invalid reset token")

    result = await session.execute(select(User).where(User.id == uid))
    user: User | None = result.scalar_one_or_none()

    if not user or not user.is_active:
        raise HTTPException(status_code=400, detail="Invalid or expired reset token")

    # Hash and persist the new password
    user.hashed_password = _password_helper.hash(body.password)
    await session.commit()

    logger.info("reset_password: password updated for user_id=%s", user.id)
    return {"success": True, "message": "Password updated. You can now log in."}
