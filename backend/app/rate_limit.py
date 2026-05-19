from __future__ import annotations

import os
import time
from collections import defaultdict, deque
from dataclasses import dataclass

from fastapi import HTTPException


@dataclass(frozen=True)
class LimitRule:
    key: str
    max_requests: int
    window_seconds: int


_UPLOAD_RULE = LimitRule(
    key="upload",
    max_requests=int(os.getenv("RATE_LIMIT_UPLOAD_MAX", "20")),
    window_seconds=int(os.getenv("RATE_LIMIT_UPLOAD_WINDOW", "60")),
)
_CHAT_RULE = LimitRule(
    key="chat",
    max_requests=int(os.getenv("RATE_LIMIT_CHAT_MAX", "60")),
    window_seconds=int(os.getenv("RATE_LIMIT_CHAT_WINDOW", "60")),
)
_BRIEF_RULE = LimitRule(
    key="brief",
    max_requests=int(os.getenv("RATE_LIMIT_BRIEF_MAX", "10")),
    window_seconds=int(os.getenv("RATE_LIMIT_BRIEF_WINDOW", "60")),
)
_SHARE_RULE = LimitRule(
    key="share",
    max_requests=int(os.getenv("RATE_LIMIT_SHARE_MAX", "30")),
    window_seconds=int(os.getenv("RATE_LIMIT_SHARE_WINDOW", "60")),
)

_buckets: dict[str, deque[float]] = defaultdict(deque)


def _enforce(rule: LimitRule, principal: str) -> None:
    now = time.monotonic()
    start = now - rule.window_seconds
    bucket_key = f"{rule.key}:{principal}"
    bucket = _buckets[bucket_key]
    while bucket and bucket[0] <= start:
        bucket.popleft()
    if len(bucket) >= rule.max_requests:
        raise HTTPException(
            status_code=429,
            detail=(
                f"Too many {rule.key} requests. "
                f"Limit is {rule.max_requests}/{rule.window_seconds}s."
            ),
        )
    bucket.append(now)


def limit_upload(principal: str) -> None:
    _enforce(_UPLOAD_RULE, principal)


def limit_chat(principal: str) -> None:
    _enforce(_CHAT_RULE, principal)


def limit_brief(principal: str) -> None:
    _enforce(_BRIEF_RULE, principal)


def limit_share(principal: str) -> None:
    _enforce(_SHARE_RULE, principal)
