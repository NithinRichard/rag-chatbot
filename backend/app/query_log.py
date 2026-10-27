"""Record every retrieval — as an audit trail and as a knowledge-gap register.

Two things that look like separate features are one table. See
`alembic/versions/..._0018_retrieval_queries.py` for the reasoning; this module
is the write path and the read path.

Three rules hold here:

1. **A log write must never fail a user's request.** Every entry point
   swallows its exceptions after a warning. A missing audit row is a problem
   for tomorrow; a 500 on a search is a problem now.
2. **Never store retrieved content.** Only `top_external_ids` — keys into the
   system of record. A log that quotes the chunks it returned is a second copy
   of the corpus with weaker access control than the first.
3. **Own connection, not the request's session.** Logging runs on a separate
   short-lived sync session so it cannot be rolled back by, or roll back,
   whatever the request was doing.
"""
from __future__ import annotations

import hashlib
import logging
import uuid
from typing import Any, Iterable, Sequence

import anyio
from sqlalchemy import text

from .db import SyncSessionLocal

logger = logging.getLogger(__name__)

MAX_QUERY_CHARS = 2000
MAX_IDS = 10

_INSERT = text(
    """
    INSERT INTO retrieval_queries
        (id, endpoint, user_id, api_key_id, collection_id, query_text,
         query_hash, candidates, passing, best_similarity, threshold,
         abstained, top_external_ids, generated, duration_ms)
    VALUES
        (:id, :endpoint, :user_id, :api_key_id, :collection_id, :query_text,
         :query_hash, :candidates, :passing, :best_similarity, :threshold,
         :abstained, :top_external_ids, :generated, :duration_ms)
    """
)


def normalise(query: str) -> str:
    """Lowercased, whitespace-collapsed form used for grouping repeats."""
    return " ".join((query or "").lower().split())


def query_hash(query: str) -> str:
    return hashlib.sha256(normalise(query).encode("utf-8")).hexdigest()


def _ids_from_matches(matches: Iterable[Any]) -> str | None:
    out: list[str] = []
    for m in matches:
        if len(out) >= MAX_IDS:
            break
        ext = m.get("external_id") if isinstance(m, dict) else getattr(m, "external_id", None)
        if ext:
            out.append(str(ext)[:120])
    return ",".join(out) or None


def _write(row: dict) -> None:
    with SyncSessionLocal() as session:
        session.execute(_INSERT, row)
        session.commit()


def record_blocking(
    *,
    endpoint: str,
    query: str,
    collection_id: str | None = None,
    user_id: Any = None,
    api_key_id: str | None = None,
    candidates: int | None = None,
    passing: int | None = None,
    best_similarity: float | None = None,
    threshold: float | None = None,
    abstained: bool = False,
    matches: Sequence[Any] = (),
    generated: bool = False,
    duration_ms: int | None = None,
) -> None:
    """Synchronous write. Safe to call from a worker thread or a script."""
    try:
        _write(
            {
                "id": uuid.uuid4().hex,
                "endpoint": endpoint[:32],
                "user_id": str(user_id) if user_id else None,
                "api_key_id": str(api_key_id)[:64] if api_key_id else None,
                "collection_id": collection_id,
                "query_text": (query or "")[:MAX_QUERY_CHARS],
                "query_hash": query_hash(query),
                "candidates": candidates,
                "passing": passing,
                "best_similarity": best_similarity,
                "threshold": threshold,
                "abstained": bool(abstained),
                "top_external_ids": _ids_from_matches(matches),
                "generated": bool(generated),
                "duration_ms": duration_ms,
            }
        )
    except Exception as e:  # never surface a logging failure to the caller
        logger.warning("retrieval log write failed: %s: %s", type(e).__name__, e)


async def record(**kwargs: Any) -> None:
    """Async wrapper — runs the insert off the event loop."""
    try:
        await anyio.to_thread.run_sync(lambda: record_blocking(**kwargs))
    except Exception as e:
        logger.warning("retrieval log dispatch failed: %s: %s", type(e).__name__, e)


# ---------------------------------------------------------------- gap register

GAPS_SQL = text(
    """
    SELECT min(query_text)          AS question,
           count(*)                 AS asks,
           max(best_similarity)     AS best_ever,
           max(threshold)           AS threshold,
           max(created_at)          AS last_asked
      FROM retrieval_queries
     WHERE abstained
       AND (:collection_id IS NULL OR collection_id = :collection_id)
       AND created_at > now() - make_interval(days => :days)
     GROUP BY query_hash
     ORDER BY count(*) DESC, max(best_similarity) DESC NULLS LAST
     LIMIT :limit
    """
)


def gaps(collection_id: str | None = None, days: int = 90, limit: int = 50) -> list[dict]:
    """Questions the corpus could not answer, most-asked first.

    `best_ever` is the useful column: a gap at 0.52 against a 0.55 threshold is
    probably a document that exists and retrieves badly, while a gap at 0.18 is
    a document that does not exist at all. Those need different fixes, and the
    number tells them apart.
    """
    with SyncSessionLocal() as session:
        rows = session.execute(
            GAPS_SQL,
            {"collection_id": collection_id, "days": days, "limit": limit},
        ).mappings().all()
    return [dict(r) for r in rows]
