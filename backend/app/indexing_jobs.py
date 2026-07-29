from __future__ import annotations

import asyncio
import logging
import uuid

from sqlalchemy import text

from .db import AsyncSessionLocal
from .models_db import Document, User
from .quotas import decrement_document_count, decrement_storage
from .services import (
    EmptyPDFError,
    PDFTooLargeError,
    ProcessedPDF,
    delete_index,
    generate_document_intelligence,
    process_pdf,
)

logger = logging.getLogger(__name__)


def index_document_job(
    *,
    doc_id: str,
    user_id: str,
    user_id_hex: str,
    filename: str,
    source_path: str,
    upload_bytes: int,
) -> None:
    """RQ entry point — sync wrapper around async logic.

    Creates a fresh event loop per job to avoid conflicts with any
    existing loop in the worker process.
    """
    loop = asyncio.new_event_loop()
    try:
        asyncio.set_event_loop(loop)
        loop.run_until_complete(
            _index_document(
                doc_id=doc_id,
                user_id=uuid.UUID(user_id),
                user_id_hex=user_id_hex,
                filename=filename,
                source_path=source_path,
                upload_bytes=upload_bytes,
            )
        )
    finally:
        loop.close()
        asyncio.set_event_loop(None)


async def _index_document(
    *,
    doc_id: str,
    user_id: uuid.UUID,
    user_id_hex: str,
    filename: str,
    source_path: str,
    upload_bytes: int,
) -> None:
    logger.info("RQ indexing started doc=%s user=%s file=%s", doc_id, user_id, filename)

    # Mark document as processing
    async with AsyncSessionLocal() as session:
        document = await session.get(Document, doc_id)
        if document is None:
            logger.warning("Document %s not found in DB, aborting job", doc_id)
            return
        document.status = "processing"
        document.error_message = None
        await session.commit()

    try:
        # process_pdf is CPU-bound (pdfplumber + fastembed) — run in thread pool
        # so it doesn't block the event loop.
        # Note: process_pdf handles its own DB writes (chunks + status="ready")
        # via SyncSessionLocal internally.
        result: ProcessedPDF = await asyncio.to_thread(
            process_pdf,
            source_path,
            filename,
            user_id_hex,
            doc_id,
        )

    except EmptyPDFError as exc:
        logger.warning("Empty PDF doc=%s: %s", doc_id, exc)
        await _mark_document_failed(doc_id, user_id, upload_bytes, str(exc))

    except PDFTooLargeError as exc:
        logger.warning("PDF too large doc=%s: %s", doc_id, exc)
        await _mark_document_failed(doc_id, user_id, upload_bytes, str(exc))

    except Exception as exc:
        logger.exception("RQ indexing failed doc=%s", doc_id)
        error_msg = f"Failed to process PDF: {type(exc).__name__}: {str(exc)}"
        await _mark_document_failed(doc_id, user_id, upload_bytes, error_msg)

    else:
        # process_pdf already wrote status="ready" + chunk counts to DB.
        # Just log — no second DB write needed.
        logger.info(
            "RQ indexing ready doc=%s chunks=%d pages=%d chars=%d",
            doc_id, result.chunks, result.page_count, result.char_count,
        )
        # Second pass: auto-generate document intelligence (summary, entities,
        # risks, suggested questions) so the user gets instant value before
        # they type a single question. Runs in the same job — failures are
        # recorded on the document row but do NOT fail the indexing job.
        await _run_intelligence_pass(
            doc_id=doc_id,
            user_id_hex=user_id_hex,
            filename=filename,
            page_count=result.page_count,
        )


def retry_intelligence_job(
    *,
    doc_id: str,
    user_id_hex: str,
    filename: str,
    page_count: int,
) -> None:
    """RQ entry point for a stand-alone intelligence retry.

    Skips the PDF indexing pass entirely — assumes chunks + embeddings already
    exist for `doc_id`. Used by the `POST /documents/{id}/intelligence/retry`
    endpoint when the first auto-intelligence pass failed.
    """
    loop = asyncio.new_event_loop()
    try:
        asyncio.set_event_loop(loop)
        loop.run_until_complete(
            _run_intelligence_pass(
                doc_id=doc_id,
                user_id_hex=user_id_hex,
                filename=filename,
                page_count=page_count,
            )
        )
    finally:
        loop.close()
        asyncio.set_event_loop(None)


async def _run_intelligence_pass(
    *,
    doc_id: str,
    user_id_hex: str,
    filename: str,
    page_count: int,
) -> None:
    """Generate the auto-intelligence payload for a freshly-indexed document.

    Stored on `documents.intelligence` (JSON). Errors are recorded on
    `documents.intelligence_error` and the indexing job itself stays green.
    """
    async with AsyncSessionLocal() as session:
        doc = await session.get(Document, doc_id)
        if doc is None:
            logger.warning("Document %s vanished before intelligence pass", doc_id)
            return
        doc.intelligence_status = "processing"
        doc.intelligence_error = None
        await session.commit()

    try:
        payload = await generate_document_intelligence(
            user_id=user_id_hex,
            doc_id=doc_id,
            filename=filename,
            page_count=page_count,
        )
    except RuntimeError as exc:
        logger.warning("Intelligence skipped for doc=%s: %s", doc_id, exc)
        await _mark_intelligence_failed(doc_id, str(exc))
        return
    except Exception as exc:
        logger.exception("Intelligence generation failed for doc=%s", doc_id)
        await _mark_intelligence_failed(
            doc_id,
            f"{type(exc).__name__}: {exc}"[:500],
        )
        return

    async with AsyncSessionLocal() as session:
        doc = await session.get(Document, doc_id)
        if doc is None:
            return
        doc.intelligence = payload
        doc.intelligence_status = "ready"
        doc.intelligence_error = None
        await session.commit()
    logger.info(
        "Intelligence ready doc=%s summary_chars=%d risks=%d questions=%d",
        doc_id,
        len(payload.get("summary") or ""),
        len(payload.get("risks") or []),
        len(payload.get("suggested_questions") or []),
    )


async def _mark_intelligence_failed(doc_id: str, message: str) -> None:
    async with AsyncSessionLocal() as session:
        doc = await session.get(Document, doc_id)
        if doc is None:
            return
        doc.intelligence_status = "failed"
        doc.intelligence_error = message[:500]
        await session.commit()


async def _mark_document_failed(
    doc_id: str,
    user_id: uuid.UUID,
    upload_bytes: int,
    message: str,
) -> None:
    """Mark a document failed and release everything it reserved.

    A failed document keeps its row (so the user can see the error) but must
    not consume quota: give back the document slot and storage bytes, and
    purge any chunks written before the failure so they don't orphan.
    The DELETE /documents route skips the count decrement for failed docs.
    """
    async with AsyncSessionLocal() as session:
        document = await session.get(Document, doc_id)
        user = await session.get(User, user_id)
        if document is not None:
            document.status = "failed"
            document.error_message = message
        if user is not None:
            decrement_document_count(user)
            if upload_bytes > 0:
                decrement_storage(user, upload_bytes)
        await session.execute(
            text("DELETE FROM chunks WHERE document_id = :doc_id"),
            {"doc_id": doc_id},
        )
        await session.commit()
    logger.warning("RQ indexing failed doc=%s detail=%s", doc_id, message)