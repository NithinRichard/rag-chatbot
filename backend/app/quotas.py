"""Usage quotas and tier limits."""

from __future__ import annotations

from datetime import datetime, timezone
from typing import TYPE_CHECKING

from fastapi import HTTPException

if TYPE_CHECKING:
    from .models_db import User


TIER_LIMITS = {
    "free": {
        "requests_per_day": 100,
        "max_documents": 10,
        "max_storage_bytes": 100 * 1024 * 1024,  # 100 MB
    },
    "pro": {
        "requests_per_day": 1000,
        "max_documents": 100,
        "max_storage_bytes": 5 * 1024 * 1024 * 1024,  # 5 GB
    },
}


class QuotaExceeded(HTTPException):
    def __init__(self, detail: str) -> None:
        super().__init__(status_code=429, detail=detail)


def _get_limits(tier: str) -> dict:
    return TIER_LIMITS.get(tier, TIER_LIMITS["free"])


def _should_reset_monthly(quota_reset_at: datetime | None) -> bool:
    if quota_reset_at is None:
        return True
    now = datetime.now(timezone.utc)
    return (now - quota_reset_at).days >= 30


async def check_upload_quota(user: "User") -> None:
    limits = _get_limits(user.subscription_tier)

    if user.document_count >= limits["max_documents"]:
        raise QuotaExceeded(
            f"Document limit reached ({limits['max_documents']}). Upgrade to Pro."
        )

    if user.storage_bytes >= limits["max_storage_bytes"]:
        mb = limits["max_storage_bytes"] // (1024 * 1024)
        raise QuotaExceeded(f"Storage limit reached ({mb} MB). Upgrade to Pro.")


async def check_request_quota(user: "User", session: "AsyncSession") -> None:
    limits = _get_limits(user.subscription_tier)

    if _should_reset_monthly(user.quota_reset_at):
        user.monthly_requests = 0
        user.quota_reset_at = datetime.now(timezone.utc)

    if user.monthly_requests >= limits["requests_per_day"]:
        raise QuotaExceeded(
            f"Request limit reached ({limits['requests_per_day']}/day). Upgrade to Pro."
        )


def increment_request_count(user: "User") -> None:
    user.monthly_requests += 1
    user.request_count += 1


def increment_storage(user: "User", bytes_delta: int) -> None:
    user.storage_bytes += bytes_delta


def increment_document_count(user: "User") -> None:
    user.document_count += 1


def decrement_document_count(user: "User") -> None:
    user.document_count -= 1