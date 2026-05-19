"""Usage quotas and tier limits."""

from __future__ import annotations

from datetime import datetime, timezone
from typing import TYPE_CHECKING

from fastapi import HTTPException

if TYPE_CHECKING:
    from .models_db import User


TIER_LIMITS = {
    "free": {
        "requests_per_period": 100,
        "max_documents": 10,
        "max_storage_bytes": 100 * 1024 * 1024,  # 100 MB
        "max_upload_bytes": 25 * 1024 * 1024,  # 25 MB
    },
    "pro": {
        "requests_per_period": 1000,
        "max_documents": 100,
        "max_storage_bytes": 5 * 1024 * 1024 * 1024,  # 5 GB
        "max_upload_bytes": 100 * 1024 * 1024,  # 100 MB
    },
}


class QuotaExceeded(HTTPException):
    def __init__(self, detail: str) -> None:
        super().__init__(status_code=429, detail=detail)


def _get_limits(tier: str) -> dict:
    return TIER_LIMITS.get(tier, TIER_LIMITS["free"])


def get_tier_limits(tier: str) -> dict:
    return dict(_get_limits(tier))


def effective_tier(user: "User") -> str:
    return _effective_tier(user)


def _effective_tier(user: "User") -> str:
    if (
        user.subscription_tier == "pro"
        and user.subscription_end is not None
        and user.subscription_end <= datetime.now(timezone.utc)
    ):
        return "free"
    return user.subscription_tier


def _should_reset_monthly(quota_reset_at: datetime | None) -> bool:
    if quota_reset_at is None:
        return True
    now = datetime.now(timezone.utc)
    return (now - quota_reset_at).days >= 30


async def check_upload_quota(user: "User", upload_bytes: int) -> None:
    limits = _get_limits(_effective_tier(user))

    if upload_bytes > limits["max_upload_bytes"]:
        mb = limits["max_upload_bytes"] // (1024 * 1024)
        raise QuotaExceeded(f"PDF exceeds the {mb} MB limit for your plan.")

    if user.document_count >= limits["max_documents"]:
        raise QuotaExceeded(
            f"Document limit reached ({limits['max_documents']}). Upgrade to Pro."
        )

    if user.storage_bytes + upload_bytes > limits["max_storage_bytes"]:
        mb = limits["max_storage_bytes"] // (1024 * 1024)
        raise QuotaExceeded(f"Storage limit reached ({mb} MB). Upgrade to Pro.")


async def check_request_quota(user: "User", session: "AsyncSession") -> None:
    limits = _get_limits(_effective_tier(user))

    if _should_reset_monthly(user.quota_reset_at):
        user.monthly_requests = 0
        user.quota_reset_at = datetime.now(timezone.utc)

    if user.monthly_requests >= limits["requests_per_period"]:
        raise QuotaExceeded(
            f"Request limit reached ({limits['requests_per_period']} per 30 days). Upgrade to Pro."
        )


def increment_request_count(user: "User") -> None:
    user.monthly_requests += 1
    user.request_count += 1


def increment_storage(user: "User", bytes_delta: int) -> None:
    user.storage_bytes += bytes_delta


def increment_document_count(user: "User") -> None:
    user.document_count += 1


def decrement_document_count(user: "User") -> None:
    user.document_count = max(0, user.document_count - 1)


def decrement_storage(user: "User", bytes_delta: int) -> None:
    user.storage_bytes = max(0, user.storage_bytes - max(0, bytes_delta))
