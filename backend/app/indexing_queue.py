from __future__ import annotations

import os

from redis import Redis
from rq import Queue

QUEUE_NAME = os.getenv("INDEXING_QUEUE_NAME", "document-indexing")
REDIS_URL = os.getenv("REDIS_URL", "redis://redis:6379/0")


def get_indexing_queue() -> Queue:
    redis = Redis.from_url(REDIS_URL)
    return Queue(QUEUE_NAME, connection=redis, default_timeout="2h")


def enqueue_document_indexing(
    *,
    doc_id: str,
    user_id: str,
    user_id_hex: str,
    filename: str,
    source_path: str,
    upload_bytes: int,
) -> str:
    queue = get_indexing_queue()
    job = queue.enqueue(
        "app.indexing_jobs.index_document_job",
        kwargs={
            "doc_id": doc_id,
            "user_id": user_id,
            "user_id_hex": user_id_hex,
            "filename": filename,
            "source_path": source_path,
            "upload_bytes": upload_bytes,
        },
        job_timeout="2h",
        result_ttl=3600,
        failure_ttl=86400,
    )
    return job.id


def enqueue_intelligence_retry(
    *,
    doc_id: str,
    user_id_hex: str,
    filename: str,
    page_count: int,
) -> str:
    """Re-run only the auto-intelligence pass for an already-indexed document.

    Used when the first pass failed (e.g. prompt-template / model error) and
    the user wants to retry without re-uploading the PDF.
    """
    queue = get_indexing_queue()
    job = queue.enqueue(
        "app.indexing_jobs.retry_intelligence_job",
        kwargs={
            "doc_id": doc_id,
            "user_id_hex": user_id_hex,
            "filename": filename,
            "page_count": page_count,
        },
        job_timeout="30m",
        result_ttl=3600,
        failure_ttl=86400,
    )
    return job.id
