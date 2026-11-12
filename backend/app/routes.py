from __future__ import annotations

import asyncio
import logging
import os
import time
import uuid
from datetime import datetime, timedelta, timezone
from pathlib import Path

from fastapi import (
    APIRouter,
    BackgroundTasks,
    Depends,
    File,
    Form,
    Header,
    HTTPException,
    Query,
    Request,
    Response,
    UploadFile,
)
from fastapi.responses import FileResponse, StreamingResponse
from sqlalchemy import func, select, text
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from .auth import (
    ADMIN_EMAILS,
    api_key_collection_id,
    current_active_user,
    current_active_verified_user,
    get_current_user_or_api_key,
    get_current_verified_user_or_api_key,
)
from . import access, query_log
from .db import AsyncSessionLocal, get_async_session
from .indexing_queue import enqueue_document_indexing, enqueue_intelligence_retry
from .models_db import (
    BillingPayment,
    Brief,
    ChatMessage,
    Collection,
    Conversation,
    Document,
    SharedAnswer,
    User,
)
from .quotas import (
    check_request_quota,
    check_upload_quota,
    decrement_document_count,
    decrement_storage,
    effective_tier,
    get_tier_limits,
    increment_document_count,
    increment_request_count,
    increment_storage,
)
from .rate_limit import (
    limit_brief,
    limit_chat,
    limit_demo,
    limit_share,
    limit_upload,
)
from .schemas import (
    AccountDeleteRequest,
    AnswerRequest,
    AnswerResponse,
    BillingConfirmRequest,
    BillingPaymentOut,
    BillingStatus,
    CheckoutUrl,
    BriefGenerateRequest,
    BriefOut,
    BriefPublic,
    PortalUrl,
    ChatRequest,
    ShareListItem,
    ConversationCreate,
    ConversationDetail,
    ConversationOut,
    ConversationUpdate,
    DemoInfoResponse,
    DemoSearchRequest,
    DemoSearchResponse,
    DocumentIntelligenceOut,
    DocumentIntelligencePayload,
    DocumentOut,
    DocumentUpdate,
    FeedbackOut,
    FeedbackRequest,
    MessageOut,
    SearchMatch,
    SearchRequest,
    SearchResponse,
    ShareCreate,
    ShareOut,
    SharedAnswerPublic,
    SourceRef,
    StatsOut,
    UploadResponse,
    UserRead,
)
from .stripe_service import (
    WEBHOOK_EVENTS_ACTIVATE_PRO,
    WEBHOOK_EVENTS_MARK_FAILED,
    RAZORPAY_PLAN_AMOUNT_PAISA,
    RAZORPAY_PLAN_CURRENCY,
    cancel_payment_link,
    confirm_razorpay_payment_upgrade,
    create_checkout_session,
    create_portal_session,
    failed_status_from_event,
    handle_webhook,
    merged_notes_from_webhook_body,
    payment_fields_from_event,
    subscription_fields_from_event,
)
from .services import (
    SSE_TERMINATOR,
    DATA_DIR,
    EMBED_DIMENSION,
    EMBED_MODEL_NAME,
    MIN_SIMILARITY,
    delete_index,
    generate_conversation_title,
    generate_executive_brief,
    pdf_path,
    search_chunks,
    sse_encode,
    stream_chat_events,
)

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/api", tags=["rag"])


def _doc_scope(user: User, collection_id: str | None) -> list:
    """The WHERE terms deciding which documents a caller may see.

    A collection-bound API key sees that collection and nothing else — not
    even its owner's private documents. Retrieval enforces this in SQL; the
    document API has to agree or the boundary leaks sideways, handing over
    filenames, statuses and whole PDFs that the same key cannot retrieve
    from. Spread into `.where(...)` so both single- and multi-term call
    sites read the same.
    """
    if collection_id:
        return [Document.collection_id == collection_id]
    return [Document.user_id == user.id]

@router.get("/documents", response_model=list[DocumentOut])
async def list_documents(
    user: User = Depends(get_current_verified_user_or_api_key),
    scope_collection_id: str | None = Depends(api_key_collection_id),
    session: AsyncSession = Depends(get_async_session),
) -> list[DocumentOut]:
    stmt = (
        select(Document)
        .where(*_doc_scope(user, scope_collection_id))
        .order_by(Document.created_at.desc())
    )
    result = await session.execute(stmt)
    return [DocumentOut.model_validate(d) for d in result.scalars().all()]


@router.post("/upload", response_model=UploadResponse)
async def upload(
    file: UploadFile = File(...),
    collection: str | None = Form(default=None),
    user: User = Depends(get_current_verified_user_or_api_key),
    scope_collection_id: str | None = Depends(api_key_collection_id),
    session: AsyncSession = Depends(get_async_session),
) -> UploadResponse:
    limit_upload(user.id.hex)
    if not file.filename or not file.filename.lower().endswith(".pdf"):
        raise HTTPException(status_code=400, detail="Only .pdf files are accepted.")

    # A collection-bound key always ingests into its own collection and cannot
    # name another. An unbound caller may target a collection it owns.
    collection_id = scope_collection_id
    if collection_id is None and (collection or "").strip():
        wanted = collection.strip()
        row = (
            await session.execute(
                select(Collection).where(
                    Collection.owner_user_id == user.id,
                    (Collection.id == wanted) | (Collection.slug == wanted),
                )
            )
        ).scalar_one_or_none()
        if row is None:
            raise HTTPException(status_code=404, detail="Collection not found")
        collection_id = row.id

    doc_id = uuid.uuid4().hex
    upload_dir = DATA_DIR / "_uploads"
    upload_dir.mkdir(parents=True, exist_ok=True)
    upload_path = upload_dir / f"{doc_id}.pdf"
    try:
        # Stream upload to disk to avoid loading large PDFs into RAM.
        total_bytes = 0
        wrote_any = False
        # Check quota every ~8MiB to fail fast for very large uploads.
        quota_check_every = 8 * 1024 * 1024
        next_quota_check_at = quota_check_every

        with upload_path.open("wb") as f:
            while True:
                chunk = await file.read(1024 * 1024)  # 1MiB
                if not chunk:
                    break
                wrote_any = True
                f.write(chunk)
                total_bytes += len(chunk)

                if total_bytes >= next_quota_check_at:
                    try:
                        await check_upload_quota(user, total_bytes)
                    except HTTPException as exc:
                        if exc.status_code == 429 and "PDF exceeds" in str(exc.detail):
                            raise HTTPException(status_code=413, detail=exc.detail) from exc
                        raise
                    next_quota_check_at = total_bytes + quota_check_every

        if not wrote_any:
            raise HTTPException(status_code=400, detail="Uploaded file is empty.")

        # Final quota check against the full file size on disk.
        try:
            await check_upload_quota(user, total_bytes)
        except HTTPException as exc:
            if exc.status_code == 429 and "PDF exceeds" in str(exc.detail):
                raise HTTPException(status_code=413, detail=exc.detail) from exc
            raise

        document = Document(
            id=doc_id,
            user_id=user.id,
            collection_id=collection_id,
            filename=file.filename,
            chunks=0,
            status="queued",
            indexed_chunks=0,
        )
        session.add(document)

        increment_storage(user, total_bytes)
        increment_document_count(user)

        await session.commit()

        try:
            enqueue_document_indexing(
                doc_id=doc_id,
                user_id=str(user.id),
                user_id_hex=user.id.hex,
                filename=file.filename,
                source_path=str(upload_path),
                upload_bytes=total_bytes,
            )
        except Exception as exc:
            upload_path.unlink(missing_ok=True)
            await session.delete(document)
            decrement_document_count(user)
            decrement_storage(user, total_bytes)
            await session.commit()
            raise HTTPException(
                status_code=503,
                detail="Could not queue document indexing. Check Redis/worker.",
            ) from exc

        return UploadResponse(
            doc_id=doc_id,
            filename=file.filename,
            chunks=0,
            status="queued",
        )
    except HTTPException:
        upload_path.unlink(missing_ok=True)
        raise
    except Exception as e:
        upload_path.unlink(missing_ok=True)
        logger.exception("Upload failed")
        raise HTTPException(status_code=500, detail="Failed to upload PDF.") from e


@router.get("/documents/{doc_id}/file")
async def get_document_file(
    doc_id: str,
    user: User = Depends(get_current_verified_user_or_api_key),
    scope_collection_id: str | None = Depends(api_key_collection_id),
    session: AsyncSession = Depends(get_async_session),
) -> FileResponse:
    stmt = select(Document).where(
        Document.id == doc_id, *_doc_scope(user, scope_collection_id)
    )
    result = await session.execute(stmt)
    document = result.scalar_one_or_none()
    if document is None:
        raise HTTPException(status_code=404, detail="Document not found.")
    if document.status != "ready":
        raise HTTPException(
            status_code=409,
            detail=f"Document is {document.status}. Wait until indexing is ready.",
        )

    path = pdf_path(user.id.hex, doc_id)
    if not path.exists():
        raise HTTPException(
            status_code=410,
            detail="Source PDF is no longer available for this document.",
        )

    safe_name = document.filename.replace('"', "")
    return FileResponse(
        path=path,
        media_type="application/pdf",
        headers={
            "Content-Disposition": f'inline; filename="{safe_name}"',
            "Cache-Control": "private, max-age=60",
        },
    )


@router.get("/documents/{doc_id}/status", response_model=DocumentOut)
async def get_document_status(
    doc_id: str,
    user: User = Depends(get_current_verified_user_or_api_key),
    scope_collection_id: str | None = Depends(api_key_collection_id),
    session: AsyncSession = Depends(get_async_session),
) -> DocumentOut:
    stmt = select(Document).where(
        Document.id == doc_id, *_doc_scope(user, scope_collection_id)
    )
    document = (await session.execute(stmt)).scalar_one_or_none()
    if document is None:
        raise HTTPException(status_code=404, detail="Document not found.")
    return DocumentOut.model_validate(document)


@router.get("/documents/{doc_id}/status/stream")
async def stream_document_status(
    doc_id: str,
    request: Request,
    user: User = Depends(get_current_verified_user_or_api_key),
    scope_collection_id: str | None = Depends(api_key_collection_id),
) -> StreamingResponse:
    """SSE endpoint that pushes document status changes until both indexing
    and the auto-intelligence pass reach a terminal state."""

    INTEL_TERMINAL = {"ready", "failed", "not_started", "skipped"}

    async def event_stream():
        yield ": connected\n\n"

        last_status: str | None = None
        last_intel_status: str | None = None
        poll_interval_s = 1.0
        max_wait_s = 2 * 60 * 60  # 2 hours (aligns with worker job timeout)
        elapsed_s = 0.0

        while elapsed_s < max_wait_s:
            if await request.is_disconnected():
                break

            async with AsyncSessionLocal() as s2:
                stmt = select(Document).where(
                    Document.id == doc_id, *_doc_scope(user, scope_collection_id)
                )
                row = (await s2.execute(stmt)).scalar_one_or_none()

            if row is None:
                yield sse_encode({"error": "Document not found"})
                yield SSE_TERMINATOR
                return

            current_status = str(row.status or "")
            current_intel = str(row.intelligence_status or "pending")
            changed = (
                current_status != last_status
                or current_intel != last_intel_status
            )
            if changed:
                yield sse_encode(
                    {
                        "status": current_status,
                        "chunks": int(row.chunks or 0),
                        "page_count": row.page_count,
                        "char_count": row.char_count,
                        "error_message": row.error_message,
                        "indexed_chunks": int(row.indexed_chunks or 0),
                        "total_chunks": row.total_chunks,
                        "intelligence_status": current_intel,
                    }
                )
                last_status = current_status
                last_intel_status = current_intel

            indexing_done = current_status in ("ready", "failed")
            intel_done = current_intel in INTEL_TERMINAL
            # If indexing failed we'll never run intelligence — close the stream.
            if current_status == "failed" or (indexing_done and intel_done):
                yield SSE_TERMINATOR
                return

            await asyncio.sleep(poll_interval_s)
            elapsed_s += poll_interval_s

        yield sse_encode({"error": "Status stream timed out"})
        yield SSE_TERMINATOR

    headers = {
        "Cache-Control": "no-cache",
        "Connection": "keep-alive",
        "X-Accel-Buffering": "no",
    }
    return StreamingResponse(
        event_stream(),
        media_type="text/event-stream",
        headers=headers,
    )


@router.get(
    "/documents/{doc_id}/intelligence",
    response_model=DocumentIntelligenceOut,
)
async def get_document_intelligence(
    doc_id: str,
    user: User = Depends(get_current_verified_user_or_api_key),
    session: AsyncSession = Depends(get_async_session),
) -> DocumentIntelligenceOut:
    """Return the auto-generated intelligence payload for a document.

    Status can be one of: pending, processing, ready, failed, not_started,
    skipped. The payload is only populated when status == 'ready'.
    """
    stmt = select(Document).where(
        Document.id == doc_id, Document.user_id == user.id
    )
    document = (await session.execute(stmt)).scalar_one_or_none()
    if document is None:
        raise HTTPException(status_code=404, detail="Document not found.")

    raw = document.intelligence if isinstance(document.intelligence, dict) else None
    payload: DocumentIntelligencePayload | None = None
    if raw:
        try:
            payload = DocumentIntelligencePayload.model_validate(raw)
        except Exception:
            logger.exception(
                "Stored intelligence payload failed validation for doc=%s", doc_id
            )
            payload = None

    raw_status = str(document.intelligence_status or "pending").lower()
    allowed_status = {
        "pending",
        "processing",
        "ready",
        "failed",
        "not_started",
        "skipped",
    }
    safe_status = raw_status if raw_status in allowed_status else "pending"

    return DocumentIntelligenceOut(
        doc_id=document.id,
        filename=document.filename,
        status=safe_status,  # type: ignore[arg-type]
        error_message=document.intelligence_error,
        payload=payload,
    )


@router.post(
    "/documents/{doc_id}/intelligence/retry",
    response_model=DocumentIntelligenceOut,
)
async def retry_document_intelligence(
    doc_id: str,
    user: User = Depends(get_current_verified_user_or_api_key),
    session: AsyncSession = Depends(get_async_session),
) -> DocumentIntelligenceOut:
    """Re-run the auto-intelligence pass for a previously-indexed document.

    Useful when the first pass crashed (prompt error, LLM unavailable, etc.).
    The PDF is not re-uploaded or re-indexed — the worker just regenerates the
    summary / entities / risks / questions using the existing chunks.
    """
    stmt = select(Document).where(
        Document.id == doc_id, Document.user_id == user.id
    )
    document = (await session.execute(stmt)).scalar_one_or_none()
    if document is None:
        raise HTTPException(status_code=404, detail="Document not found.")

    if document.status != "ready":
        raise HTTPException(
            status_code=409,
            detail="Document is not indexed yet. Wait for indexing to finish.",
        )
    if document.intelligence_status in ("pending", "processing"):
        raise HTTPException(
            status_code=409,
            detail="Intelligence is already in progress for this document.",
        )

    document.intelligence_status = "pending"
    document.intelligence_error = None
    await session.commit()
    await session.refresh(document)

    enqueue_intelligence_retry(
        doc_id=document.id,
        user_id_hex=user.id.hex,
        filename=document.filename,
        page_count=int(document.page_count or 0),
    )

    return DocumentIntelligenceOut(
        doc_id=document.id,
        filename=document.filename,
        status="pending",
        error_message=None,
        payload=None,
    )


@router.patch("/documents/{doc_id}", response_model=DocumentOut)
async def update_document(
    doc_id: str,
    payload: DocumentUpdate,
    user: User = Depends(get_current_verified_user_or_api_key),
    scope_collection_id: str | None = Depends(api_key_collection_id),
    session: AsyncSession = Depends(get_async_session),
) -> DocumentOut:
    filename = payload.filename.strip()
    if not filename:
        raise HTTPException(status_code=400, detail="Filename cannot be empty.")

    stmt = select(Document).where(
        Document.id == doc_id, *_doc_scope(user, scope_collection_id)
    )
    result = await session.execute(stmt)
    document = result.scalar_one_or_none()
    if document is None:
        raise HTTPException(status_code=404, detail="Document not found.")

    document.filename = filename
    await session.commit()
    await session.refresh(document)
    return DocumentOut.model_validate(document)


@router.delete(
    "/documents/{doc_id}",
    status_code=204,
    response_class=Response,
)
async def delete_document(
    doc_id: str,
    user: User = Depends(get_current_verified_user_or_api_key),
    session: AsyncSession = Depends(get_async_session),
) -> Response:
    stmt = select(Document).where(
        Document.id == doc_id, Document.user_id == user.id
    )
    result = await session.execute(stmt)
    document = result.scalar_one_or_none()
    if document is None:
        raise HTTPException(status_code=404, detail="Document not found.")

    file_size = 0
    path = pdf_path(user.id.hex, doc_id)
    if path.exists():
        try:
            file_size = path.stat().st_size
        except OSError:
            file_size = 0

    # Failed documents already released their quota slot when the indexing
    # job failed (see indexing_jobs._mark_document_failed) — don't double-count.
    already_released = document.status == "failed"

    await session.delete(document)
    if not already_released:
        decrement_document_count(user)
        if file_size:
            decrement_storage(user, file_size)
    await session.commit()
    delete_index(user.id.hex, doc_id)
    return Response(status_code=204)


@router.get("/stats", response_model=StatsOut)
async def stats(
    user: User = Depends(get_current_user_or_api_key),
    scope_collection_id: str | None = Depends(api_key_collection_id),
    session: AsyncSession = Depends(get_async_session),
) -> StatsOut:
    if user.quota_reset_at is not None:
        now = datetime.now(timezone.utc)
        if (now - user.quota_reset_at).days >= 30:
            user.monthly_requests = 0
            user.quota_reset_at = now
            await session.commit()
            await session.refresh(user)

    totals = (
        await session.execute(
            select(
                func.count(Document.id),
                func.coalesce(func.sum(Document.chunks), 0),
            ).where(*_doc_scope(user, scope_collection_id))
        )
    ).one()
    doc_count, chunk_total = int(totals[0]), int(totals[1])

    doc_ids = (
        await session.execute(
            select(Document.id).where(*_doc_scope(user, scope_collection_id))
        )
    ).scalars().all()

    total_bytes = 0
    for did in doc_ids:
        p = pdf_path(user.id.hex, did)
        try:
            total_bytes += p.stat().st_size
        except OSError:
            continue

    tier = effective_tier(user)
    limits = get_tier_limits(tier)

    return StatsOut(
        documents=doc_count,
        chunks=chunk_total,
        bytes=total_bytes,
        tier=tier,
        requests_used=user.monthly_requests,
        request_limit=limits["requests_per_period"],
        document_limit=limits["max_documents"],
        storage_limit_bytes=limits["max_storage_bytes"],
        max_upload_bytes=limits["max_upload_bytes"],
        quota_reset_at=user.quota_reset_at,
    )


# ---------- Conversations ----------


async def _owned_conversation(
    conv_id: str, user: User, session: AsyncSession
) -> Conversation:
    stmt = select(Conversation).where(
        Conversation.id == conv_id, Conversation.user_id == user.id
    )
    conv = (await session.execute(stmt)).scalar_one_or_none()
    if conv is None:
        raise HTTPException(status_code=404, detail="Conversation not found.")
    return conv


async def _serialize_conv(
    conv: Conversation, session: AsyncSession
) -> ConversationOut:
    msg_count = int(
        (
            await session.execute(
                select(func.count(ChatMessage.id)).where(
                    ChatMessage.conversation_id == conv.id
                )
            )
        ).scalar_one()
    )
    filename: str | None = None
    if conv.doc_id:
        filename = (
            await session.execute(
                select(Document.filename).where(Document.id == conv.doc_id)
            )
        ).scalar_one_or_none()
    return ConversationOut(
        id=conv.id,
        title=conv.title,
        doc_id=conv.doc_id,
        doc_filename=filename,
        search_all=conv.search_all,
        message_count=msg_count,
        created_at=conv.created_at,
        updated_at=conv.updated_at,
    )


@router.get("/conversations", response_model=list[ConversationOut])
async def list_conversations(
    doc_id: str | None = Query(default=None),
    search_all: bool | None = Query(default=None),
    user: User = Depends(get_current_verified_user_or_api_key),
    session: AsyncSession = Depends(get_async_session),
) -> list[ConversationOut]:
    stmt = select(Conversation).where(Conversation.user_id == user.id)
    if doc_id is not None:
        stmt = stmt.where(Conversation.doc_id == doc_id)
    if search_all is not None:
        stmt = stmt.where(Conversation.search_all.is_(search_all))
    stmt = stmt.order_by(Conversation.updated_at.desc())
    rows = (await session.execute(stmt)).scalars().all()
    return [await _serialize_conv(c, session) for c in rows]


@router.post("/conversations", response_model=ConversationOut, status_code=201)
async def create_conversation(
    payload: ConversationCreate,
    user: User = Depends(get_current_verified_user_or_api_key),
    scope_collection_id: str | None = Depends(api_key_collection_id),
    session: AsyncSession = Depends(get_async_session),
) -> ConversationOut:
    if payload.doc_id:
        owned = (
            await session.execute(
                select(Document).where(
                    Document.id == payload.doc_id,
                    *_doc_scope(user, scope_collection_id),
                )
            )
        ).scalar_one_or_none()
        if owned is None:
            raise HTTPException(status_code=404, detail="Document not found.")
        if owned.status != "ready":
            raise HTTPException(
                status_code=409,
                detail=f"Document is {owned.status}. Wait until indexing is ready.",
            )

    conv = Conversation(
        id=uuid.uuid4().hex,
        user_id=user.id,
        title="New chat",
        doc_id=payload.doc_id,
        search_all=payload.search_all,
    )
    session.add(conv)
    await session.commit()
    await session.refresh(conv)
    return await _serialize_conv(conv, session)


@router.get(
    "/conversations/{conv_id}", response_model=ConversationDetail
)
async def get_conversation(
    conv_id: str,
    user: User = Depends(get_current_verified_user_or_api_key),
    session: AsyncSession = Depends(get_async_session),
) -> ConversationDetail:
    conv = await _owned_conversation(conv_id, user, session)
    base = await _serialize_conv(conv, session)
    messages = [MessageOut.model_validate(m) for m in conv.messages]
    return ConversationDetail(**base.model_dump(), messages=messages)


@router.patch(
    "/conversations/{conv_id}", response_model=ConversationOut
)
async def rename_conversation(
    conv_id: str,
    payload: ConversationUpdate,
    user: User = Depends(get_current_verified_user_or_api_key),
    session: AsyncSession = Depends(get_async_session),
) -> ConversationOut:
    conv = await _owned_conversation(conv_id, user, session)
    conv.title = payload.title.strip()[:200]
    await session.commit()
    await session.refresh(conv)
    return await _serialize_conv(conv, session)


@router.delete(
    "/conversations/{conv_id}",
    status_code=204,
    response_class=Response,
)
async def delete_conversation(
    conv_id: str,
    user: User = Depends(current_active_verified_user),
    session: AsyncSession = Depends(get_async_session),
) -> Response:
    conv = await _owned_conversation(conv_id, user, session)
    await session.delete(conv)
    await session.commit()
    return Response(status_code=204)


# ---------- Share + Shared ----------


@router.post("/share", response_model=ShareOut, status_code=201)
async def create_share(
    payload: ShareCreate,
    user: User = Depends(current_active_verified_user),
    session: AsyncSession = Depends(get_async_session),
) -> ShareOut:
    limit_share(user.id.hex)
    now = datetime.now(timezone.utc)
    expires_at = None
    if payload.ttl_hours:
        expires_at = now + timedelta(hours=payload.ttl_hours)
    share_id = uuid.uuid4().hex
    record = SharedAnswer(
        id=share_id,
        user_id=user.id,
        question=payload.question.strip(),
        answer=payload.answer,
        sources=[s.model_dump() for s in payload.sources],
        expires_at=expires_at,
    )
    session.add(record)
    await session.commit()
    return ShareOut(id=share_id)


@router.get("/share", response_model=list[ShareListItem])
async def list_shares(
    user: User = Depends(current_active_verified_user),
    session: AsyncSession = Depends(get_async_session),
) -> list[ShareListItem]:
    stmt = (
        select(SharedAnswer)
        .where(SharedAnswer.user_id == user.id)
        .order_by(SharedAnswer.created_at.desc())
    )
    rows = (await session.execute(stmt)).scalars().all()
    return [ShareListItem.model_validate(r) for r in rows]


@router.post("/share/{share_id}/revoke", status_code=204, response_class=Response)
async def revoke_share(
    share_id: str,
    user: User = Depends(current_active_verified_user),
    session: AsyncSession = Depends(get_async_session),
) -> Response:
    stmt = select(SharedAnswer).where(
        SharedAnswer.id == share_id, SharedAnswer.user_id == user.id
    )
    row = (await session.execute(stmt)).scalar_one_or_none()
    if row is None:
        raise HTTPException(status_code=404, detail="Shared answer not found.")
    if row.revoked_at is None:
        row.revoked_at = datetime.now(timezone.utc)
        await session.commit()
    return Response(status_code=204)


@router.get("/shared/{share_id}", response_model=SharedAnswerPublic)
async def get_shared(
    share_id: str,
    session: AsyncSession = Depends(get_async_session),
) -> SharedAnswerPublic:
    """Public endpoint — no auth. Answer fetched by opaque share id."""
    stmt = select(SharedAnswer).where(SharedAnswer.id == share_id)
    record = (await session.execute(stmt)).scalar_one_or_none()
    if record is None:
        raise HTTPException(status_code=404, detail="Shared answer not found.")
    now = datetime.now(timezone.utc)
    if record.revoked_at is not None:
        raise HTTPException(status_code=410, detail="This shared answer was revoked.")
    if record.expires_at is not None and record.expires_at <= now:
        raise HTTPException(status_code=410, detail="This shared answer has expired.")
    return SharedAnswerPublic.model_validate(record)


# ---------- Executive briefs ----------


async def _conversation_with_messages(
    conv_id: str, user: User, session: AsyncSession
) -> Conversation:
    stmt = (
        select(Conversation)
        .where(Conversation.id == conv_id, Conversation.user_id == user.id)
        .options(selectinload(Conversation.messages))
    )
    conv = (await session.execute(stmt)).scalar_one_or_none()
    if conv is None:
        raise HTTPException(status_code=404, detail="Conversation not found.")
    return conv


@router.post(
    "/briefs/generate",
    response_model=BriefOut,
    status_code=201,
)
async def create_brief(
    payload: BriefGenerateRequest,
    user: User = Depends(current_active_verified_user),
    session: AsyncSession = Depends(get_async_session),
) -> BriefOut:
    """Generate a structured executive brief from chat + RAG on the conv scope."""
    limit_brief(user.id.hex)
    conv = await _conversation_with_messages(
        payload.conversation_id, user, session
    )
    single_doc_id: str | None = None
    doc_ids_for_global: list[str] | None = None
    if conv.doc_id:
        owned = (
            await session.execute(
                select(Document).where(
                    Document.id == conv.doc_id, Document.user_id == user.id
                )
            )
        ).scalar_one_or_none()
        if owned is None:
            raise HTTPException(
                status_code=410,
                detail="The document for this conversation is gone.",
            )
        if owned.status != "ready":
            raise HTTPException(
                status_code=409,
                detail=f"Document is {owned.status}. Wait until indexing is ready.",
            )
        single_doc_id = owned.id
    else:
        doc_ids_for_global = list(
            (
                await session.execute(
                    select(Document.id).where(
                        Document.user_id == user.id,
                        Document.status == "ready",
                    )
                )
            ).scalars().all()
        )
        if not doc_ids_for_global:
            raise HTTPException(
                status_code=400,
                detail="Upload at least one document to generate a brief.",
            )

    messages = sorted(
        conv.messages, key=lambda m: (m.created_at, m.id)
    )
    sections, sources = await generate_executive_brief(
        user.id.hex,
        list(messages),
        doc_id=single_doc_id,
        doc_ids_for_global=doc_ids_for_global,
    )
    brief_id = uuid.uuid4().hex
    out_payload: dict = {
        **sections.model_dump(),
        "retrieval_sources": sources,
    }
    row = Brief(
        id=brief_id,
        user_id=user.id,
        conversation_id=conv.id,
        title=sections.title[:300],
        payload=out_payload,
    )
    session.add(row)
    await session.commit()
    await session.refresh(row)
    return BriefOut.model_validate(row)


@router.get("/briefs/{brief_id}", response_model=BriefOut)
async def get_brief(
    brief_id: str,
    user: User = Depends(current_active_verified_user),
    session: AsyncSession = Depends(get_async_session),
) -> BriefOut:
    stmt = select(Brief).where(
        Brief.id == brief_id, Brief.user_id == user.id
    )
    row = (await session.execute(stmt)).scalar_one_or_none()
    if row is None:
        raise HTTPException(status_code=404, detail="Brief not found.")
    return BriefOut.model_validate(row)


@router.get(
    "/briefs/share/{brief_id}",
    response_model=BriefPublic,
)
async def get_brief_shared(
    brief_id: str,
    session: AsyncSession = Depends(get_async_session),
) -> BriefPublic:
    """Public: read-only view for stakeholders (no auth)."""
    stmt = select(Brief).where(Brief.id == brief_id)
    row = (await session.execute(stmt)).scalar_one_or_none()
    if row is None:
        raise HTTPException(status_code=404, detail="Brief not found.")
    raw_sources = (row.payload or {}).get("retrieval_sources") or []
    sources: list[SourceRef] = []
    for item in raw_sources:
        if isinstance(item, dict):
            try:
                sources.append(SourceRef.model_validate(item))
            except Exception:
                continue
    return BriefPublic(
        id=row.id,
        title=row.title,
        payload=row.payload,
        sources=sources,
        created_at=row.created_at,
    )


# ---------- Billing ----------


def _billing_status_for_user(user: User) -> BillingStatus:
    now = datetime.now(timezone.utc)
    end = user.subscription_end
    is_active = (
        user.subscription_tier == "pro"
        and end is not None
        and end > now
        and user.subscription_status in {"active", "cancel_at_period_end"}
    )
    if is_active:
        return BillingStatus(
            tier="pro",
            subscription_status=user.subscription_status,
            subscription_end=end,
            cancel_at_period_end=user.subscription_status == "cancel_at_period_end",
        )
    if user.subscription_tier == "pro" and end is not None and end <= now:
        return BillingStatus(
            tier="free",
            subscription_status="expired",
            subscription_end=end,
        )
    return BillingStatus(
        tier=user.subscription_tier,
        subscription_status=user.subscription_status,
        subscription_end=end,
        cancel_at_period_end=user.subscription_status == "cancel_at_period_end",
    )


async def _expire_subscription_if_needed(user: User, session: AsyncSession) -> None:
    now = datetime.now(timezone.utc)
    if (
        user.subscription_tier == "pro"
        and user.subscription_end is not None
        and user.subscription_end <= now
    ):
        user.subscription_tier = "free"
        user.subscription_status = "expired"
        await session.commit()
        await session.refresh(user)


async def _find_billing_payment_by_payment_id(
    session: AsyncSession, payment_id: str
) -> BillingPayment | None:
    return (
        await session.execute(
            select(BillingPayment).where(BillingPayment.payment_id == payment_id)
        )
    ).scalar_one_or_none()


def _payment_already_applied(row: BillingPayment | None) -> bool:
    """A payment row with period_end set has already extended a subscription.

    Replaying it must not re-extend (or worse, regress) subscription_end.
    """
    return row is not None and row.period_end is not None


def _apply_subscription_upgrade(
    user: User, status: str, period_end: datetime | None
) -> None:
    """Set Pro subscription fields, never moving subscription_end backwards."""
    user.subscription_tier = "pro"
    user.subscription_status = status
    if period_end is not None and (
        user.subscription_end is None or period_end > user.subscription_end
    ):
        user.subscription_end = period_end


async def _upsert_billing_payment(
    session: AsyncSession,
    *,
    user_id: uuid.UUID,
    payment_link_id: str | None,
    payment_id: str | None,
    status: str,
    amount: int = RAZORPAY_PLAN_AMOUNT_PAISA,
    currency: str = RAZORPAY_PLAN_CURRENCY,
    period_start: datetime | None = None,
    period_end: datetime | None = None,
    raw_event: dict | None = None,
) -> BillingPayment:
    row: BillingPayment | None = None
    if payment_id:
        row = (
            await session.execute(
                select(BillingPayment).where(BillingPayment.payment_id == payment_id)
            )
        ).scalar_one_or_none()
    if row is None and payment_link_id:
        row = (
            await session.execute(
                select(BillingPayment).where(
                    BillingPayment.payment_link_id == payment_link_id
                )
            )
        ).scalar_one_or_none()
    if row is None:
        row = BillingPayment(
            id=uuid.uuid4().hex,
            user_id=user_id,
            payment_link_id=payment_link_id,
            payment_id=payment_id,
            status=status,
            amount=amount,
            currency=currency,
            period_start=period_start,
            period_end=period_end,
            raw_event=raw_event,
        )
        session.add(row)
    else:
        if payment_link_id:
            row.payment_link_id = payment_link_id
        if payment_id:
            row.payment_id = payment_id
        row.status = status
        row.amount = amount
        row.currency = currency
        if period_start is not None and row.period_start is None:
            row.period_start = period_start
        if period_end is not None and row.period_end is None:
            row.period_end = period_end
        if raw_event is not None:
            row.raw_event = raw_event
    return row


@router.get("/billing/status", response_model=BillingStatus)
async def billing_status(
    user: User = Depends(current_active_user),
    session: AsyncSession = Depends(get_async_session),
) -> BillingStatus:
    await _expire_subscription_if_needed(user, session)
    return _billing_status_for_user(user)


@router.get("/billing/payments", response_model=list[BillingPaymentOut])
async def billing_payments(
    user: User = Depends(current_active_user),
    session: AsyncSession = Depends(get_async_session),
) -> list[BillingPaymentOut]:
    stmt = (
        select(BillingPayment)
        .where(BillingPayment.user_id == user.id)
        .order_by(BillingPayment.created_at.desc())
        .limit(20)
    )
    rows = (await session.execute(stmt)).scalars().all()
    return [BillingPaymentOut.model_validate(row) for row in rows]


@router.post("/billing/checkout", response_model=CheckoutUrl)
async def billing_checkout(
    user: User = Depends(current_active_user),
    session: AsyncSession = Depends(get_async_session),
) -> CheckoutUrl:
    await _expire_subscription_if_needed(user, session)
    if _billing_status_for_user(user).tier == "pro":
        raise HTTPException(status_code=400, detail="Your Pro plan is already active.")

    pending = (
        await session.execute(
            select(BillingPayment)
            .where(
                BillingPayment.user_id == user.id,
                BillingPayment.status.in_(("created", "issued")),
                BillingPayment.payment_link_id.is_not(None),
            )
            .order_by(BillingPayment.created_at.desc())
        )
    ).scalars().first()
    pending_url = (pending.raw_event or {}).get("short_url") if pending else None
    if isinstance(pending_url, str) and pending_url:
        return CheckoutUrl(url=pending_url)

    try:
        url, payment_link_id, payment_link = await create_checkout_session(user)
        await _upsert_billing_payment(
            session,
            user_id=user.id,
            payment_link_id=payment_link_id,
            payment_id=None,
            status="created",
            raw_event=payment_link,
        )
        await session.commit()
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except RuntimeError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception:
        logger.exception("Razorpay checkout creation failed for user=%s", user.id)
        raise HTTPException(
            status_code=502,
            detail="Billing provider error while creating checkout.",
        )
    return CheckoutUrl(url=url)


@router.post("/billing/portal", response_model=PortalUrl)
async def billing_portal(
    user: User = Depends(current_active_user),
) -> PortalUrl:
    try:
        url = await create_portal_session(user)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except RuntimeError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception:
        logger.exception("Razorpay portal action failed for user=%s", user.id)
        raise HTTPException(
            status_code=400,
            detail="Razorpay portal is unavailable in this build.",
        )
    return PortalUrl(url=url)


@router.post("/billing/cancel", response_model=BillingStatus)
async def billing_cancel(
    user: User = Depends(current_active_user),
    session: AsyncSession = Depends(get_async_session),
) -> BillingStatus:
    await _expire_subscription_if_needed(user, session)
    pending_rows = (
        await session.execute(
            select(BillingPayment).where(
                BillingPayment.user_id == user.id,
                BillingPayment.status.in_(("created", "issued")),
                BillingPayment.payment_link_id.is_not(None),
            )
        )
    ).scalars().all()
    for row in pending_rows:
        try:
            result = await asyncio.to_thread(cancel_payment_link, row.payment_link_id)
            row.status = "cancelled"
            row.raw_event = result
        except ValueError:
            logger.warning(
                "Could not cancel Razorpay payment link id=%s for user=%s",
                row.payment_link_id,
                user.id,
            )

    status = _billing_status_for_user(user)
    if status.tier == "pro":
        user.subscription_status = "cancel_at_period_end"
    else:
        user.subscription_status = "canceled"
        user.subscription_tier = "free"
        user.subscription_end = datetime.now(timezone.utc)
    await session.commit()
    await session.refresh(user)
    return _billing_status_for_user(user)


@router.post("/billing/confirm", response_model=BillingStatus)
async def billing_confirm(
    body: BillingConfirmRequest,
    user: User = Depends(current_active_user),
    session: AsyncSession = Depends(get_async_session),
) -> BillingStatus:
    """Activate Pro after Razorpay redirects back with razorpay_payment_id (no webhook required)."""
    payment_id = body.razorpay_payment_id.strip()

    # Idempotency: a payment that already extended a subscription must not be
    # applied again (double-submit, replay of an old payment_id, etc.).
    existing = await _find_billing_payment_by_payment_id(session, payment_id)
    if _payment_already_applied(existing):
        if existing.user_id != user.id:
            raise HTTPException(
                status_code=400,
                detail="This payment belongs to a different account.",
            )
        logger.info(
            "billing_confirm: payment_id=%s already applied for user=%s — idempotent no-op",
            payment_id,
            user.id,
        )
        return _billing_status_for_user(user)

    try:
        status, period_end, payment = await asyncio.to_thread(
            confirm_razorpay_payment_upgrade,
            user.id,
            payment_id,
        )
    except RuntimeError as exc:
        raise HTTPException(
            status_code=503,
            detail=str(exc),
        ) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    payment_link_id = payment.get("payment_link_id")
    now = datetime.now(timezone.utc)
    payment_row = await _upsert_billing_payment(
        session,
        user_id=user.id,
        payment_link_id=str(payment_link_id) if payment_link_id else None,
        payment_id=payment_id,
        status=str(payment.get("status") or status).lower(),
        amount=int(payment.get("amount") or RAZORPAY_PLAN_AMOUNT_PAISA),
        currency=str(payment.get("currency") or RAZORPAY_PLAN_CURRENCY).upper(),
        period_start=now,
        period_end=period_end,
        raw_event=payment,
    )
    _apply_subscription_upgrade(user, status, payment_row.period_end or period_end)
    await session.commit()
    await session.refresh(user)
    return _billing_status_for_user(user)


@router.post("/billing/webhook", status_code=204, response_class=Response)
async def stripe_webhook(
    request: Request,
    razorpay_signature: str | None = Header(
        default=None, alias="X-Razorpay-Signature"
    ),
    session: AsyncSession = Depends(get_async_session),
) -> Response:
    sig = (razorpay_signature or "").strip()
    if not sig:
        raise HTTPException(
            status_code=400,
            detail="Missing X-Razorpay-Signature header.",
        )
    payload = await request.body()
    try:
        event = await handle_webhook(payload, sig)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except RuntimeError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception:
        logger.exception("Razorpay webhook parse failed")
        raise HTTPException(
            status_code=400,
            detail="Invalid webhook payload/signature.",
        )
    event_type = event["type"]
    data = event["data"]
    logger.info("Razorpay webhook received type=%s", event_type)

    if event_type in WEBHOOK_EVENTS_ACTIVATE_PRO:
        notes = merged_notes_from_webhook_body(data)
        user_id = notes.get("user_id")
        if user_id:
            try:
                uid = uuid.UUID(user_id)
            except ValueError:
                uid = None
            row = await session.get(User, uid) if uid else None
            if row is not None:
                status, period_end = subscription_fields_from_event(data)
                payment_fields = payment_fields_from_event(data)

                # Idempotency: Razorpay retries webhooks; a payment that has
                # already been applied must not extend the subscription again.
                webhook_payment_id = payment_fields["payment_id"]
                if webhook_payment_id:
                    existing = await _find_billing_payment_by_payment_id(
                        session, str(webhook_payment_id)
                    )
                    if _payment_already_applied(existing):
                        logger.info(
                            "Razorpay webhook duplicate ignored payment_id=%s user=%s",
                            webhook_payment_id,
                            row.id,
                        )
                        return Response(status_code=204)

                now = datetime.now(timezone.utc)
                payment_row = await _upsert_billing_payment(
                    session,
                    user_id=row.id,
                    payment_link_id=payment_fields["payment_link_id"],  # type: ignore[arg-type]
                    payment_id=payment_fields["payment_id"],  # type: ignore[arg-type]
                    status=str(payment_fields["status"]),
                    amount=int(payment_fields["amount"]),
                    currency=str(payment_fields["currency"]),
                    period_start=now,
                    period_end=period_end,
                    raw_event=data,
                )
                _apply_subscription_upgrade(
                    row, status, payment_row.period_end or period_end
                )
                await session.commit()
                logger.info(
                    "Billing upgraded user=%s status=%s until=%s",
                    row.id,
                    row.subscription_status,
                    row.subscription_end,
                )
            else:
                logger.warning(
                    "Razorpay webhook could not map user_id from notes: %s",
                    user_id,
                )
        else:
            logger.warning("Razorpay webhook missing notes.user_id for type=%s", event_type)

    elif event_type in WEBHOOK_EVENTS_MARK_FAILED:
        notes = merged_notes_from_webhook_body(data)
        user_id = notes.get("user_id")
        payment_fields = payment_fields_from_event(data)
        if user_id:
            try:
                uid = uuid.UUID(user_id)
            except ValueError:
                uid = None
            row = await session.get(User, uid) if uid else None
            if row is not None:
                status = failed_status_from_event(event_type)
                await _upsert_billing_payment(
                    session,
                    user_id=row.id,
                    payment_link_id=payment_fields["payment_link_id"],  # type: ignore[arg-type]
                    payment_id=payment_fields["payment_id"],  # type: ignore[arg-type]
                    status=status,
                    amount=int(payment_fields["amount"]),
                    currency=str(payment_fields["currency"]),
                    raw_event=data,
                )
                if row.subscription_tier != "pro":
                    row.subscription_status = status
                await session.commit()
                logger.info(
                    "Billing event recorded user=%s event=%s status=%s",
                    row.id,
                    event_type,
                    status,
                )
        else:
            logger.warning("Razorpay webhook missing notes.user_id for type=%s", event_type)

    else:
        logger.info(
            "Razorpay webhook ignored for billing (event=%s). "
            "Enable these events in the Razorpay dashboard and retry: %s",
            event_type,
            ", ".join(sorted(WEBHOOK_EVENTS_ACTIVATE_PRO)),
        )

    return Response(status_code=204)


# ---------- Account ----------


@router.get("/account/me", response_model=UserRead)
async def account_me(
    user: User = Depends(current_active_user),
    session: AsyncSession = Depends(get_async_session),
) -> User:
    if user.email.lower() in ADMIN_EMAILS and not user.is_superuser:
        user.is_superuser = True
        await session.commit()
        await session.refresh(user)
    return user


@router.delete("/account", status_code=204, response_class=Response)
async def delete_account(
    payload: AccountDeleteRequest,
    user: User = Depends(current_active_user),
    session: AsyncSession = Depends(get_async_session),
) -> Response:
    if payload.confirmation.strip().lower() != "delete my account":
        raise HTTPException(
            status_code=400,
            detail='Confirmation must be exactly "delete my account".',
        )

    await session.delete(user)
    await session.commit()
    return Response(status_code=204)


# ---------- Chat ----------


async def _collection_min_similarity(
    session: AsyncSession, collection_id: str | None
) -> float | None:
    """The collection's abstain threshold, or None for the deployment default."""
    if not collection_id:
        return None
    row = (
        await session.execute(
            select(Collection.min_similarity).where(Collection.id == collection_id)
        )
    ).scalar_one_or_none()
    return row


@router.post("/chat")
async def chat(
    payload: ChatRequest,
    user: User = Depends(get_current_verified_user_or_api_key),
    scope_collection_id: str | None = Depends(api_key_collection_id),
    session: AsyncSession = Depends(get_async_session),
) -> StreamingResponse:
    limit_chat(user.id.hex)
    await check_request_quota(user, session)
    increment_request_count(user)
    await session.commit()
    conv = await _owned_conversation(payload.conversation_id, user, session)

    min_similarity = await _collection_min_similarity(session, scope_collection_id)

    # Resolve scope from conversation
    single_doc_id: str | None = None
    doc_ids_for_global: list[str] | None = None
    if conv.doc_id:
        # When the caller is bound to a collection, membership of that
        # collection — not ownership — is what authorises the document.
        doc_filter = [Document.id == conv.doc_id]
        if scope_collection_id:
            doc_filter.append(Document.collection_id == scope_collection_id)
        else:
            doc_filter.append(Document.user_id == user.id)
        owned = (
            await session.execute(select(Document).where(*doc_filter))
        ).scalar_one_or_none()
        if owned is None:
            raise HTTPException(
                status_code=410,
                detail="The document for this conversation is gone.",
            )
        if owned.status != "ready":
            raise HTTPException(
                status_code=409,
                detail=f"Document is {owned.status}. Wait until indexing is ready.",
            )
        single_doc_id = owned.id
    elif scope_collection_id:
        # The collection itself is the boundary; retrieval filters on it
        # directly, so no document id list is passed down.
        doc_ids_for_global = None
    else:
        stmt = select(Document.id).where(
            Document.user_id == user.id,
            Document.status == "ready",
        )
        doc_ids_for_global = list((await session.execute(stmt)).scalars().all())
        if not doc_ids_for_global:
            raise HTTPException(
                status_code=400,
                detail="You have no documents yet. Upload a PDF first.",
            )

    # Branch on mode to decide the effective question + which rows to drop.
    mode = payload.mode
    payload_question = (payload.question or "").strip()

    # Load current messages so we can resolve "last user message" for
    # regenerate/edit and compute the pre-turn count for title heuristics.
    existing_msgs = list(
        (
            await session.execute(
                select(ChatMessage)
                .where(ChatMessage.conversation_id == conv.id)
                .order_by(ChatMessage.created_at.asc(), ChatMessage.id.asc())
            )
        ).scalars().all()
    )
    last_user_msg = next(
        (m for m in reversed(existing_msgs) if m.role == "user"), None
    )
    last_ai_msg = next(
        (m for m in reversed(existing_msgs) if m.role == "ai"), None
    )

    if mode == "regenerate":
        if last_user_msg is None:
            raise HTTPException(
                status_code=400,
                detail="Nothing to regenerate — conversation has no questions yet.",
            )
        question = last_user_msg.content.strip()
        # Drop the trailing assistant message (if any) so the new reply replaces it.
        if last_ai_msg is not None and (
            not existing_msgs or existing_msgs[-1].id == last_ai_msg.id
        ):
            await session.delete(last_ai_msg)
    elif mode == "edit":
        if last_user_msg is None:
            raise HTTPException(
                status_code=400,
                detail="Nothing to edit — conversation has no questions yet.",
            )
        # Drop the last user/ai pair, then persist the new user msg below.
        if last_ai_msg is not None:
            await session.delete(last_ai_msg)
        await session.delete(last_user_msg)
        question = payload_question
    else:  # "new"
        question = payload_question

    if not question:
        raise HTTPException(status_code=400, detail="Question is required.")

    # For "new" and "edit" we persist a fresh user message. For "regenerate" we
    # reuse the existing one so there's no duplication.
    if mode in ("new", "edit"):
        session.add(
            ChatMessage(
                id=uuid.uuid4().hex,
                conversation_id=conv.id,
                role="user",
                content=question,
            )
        )

    # Title fallback: first question → short slug. Replaced by LLM-generated
    # title after the turn completes (for mode="new" only).
    is_first_turn = (
        mode == "new"
        and last_user_msg is None
        and (not conv.title or conv.title == "New chat")
    )
    if is_first_turn:
        conv.title = _derive_title(question)

    await session.commit()

    user_id_hex = user.id.hex
    conv_id = conv.id
    should_generate_title = is_first_turn

    async def event_stream():
        content_parts: list[str] = []
        token_count = 0
        sources_payload: list[dict] = []
        stream_error: str | None = None
        started_at = time.perf_counter()

        try:
            async for ev in stream_chat_events(
                user_id=user_id_hex,
                question=question,
                doc_id=single_doc_id,
                doc_ids_for_global=doc_ids_for_global,
                collection_id=scope_collection_id,
                min_similarity=min_similarity,
            ):
                if "error" in ev and ev["error"]:
                    stream_error = str(ev["error"])
                if "sources" in ev:
                    sources_payload = ev["sources"]
                elif "token" in ev:
                    content_parts.append(ev["token"])
                    token_count += 1
                yield sse_encode(ev)
        finally:
            duration_ms = int((time.perf_counter() - started_at) * 1000)
            content = "".join(content_parts)
            # Persist assistant row for normal replies, or for terminal errors
            # only (e.g. no RAG hits) so the UI does not drop the message on refetch.
            error_only = (
                bool(stream_error)
                and not content
                and not sources_payload
            )
            should_save = bool(content or sources_payload) or error_only
            if should_save:
                try:
                    async with AsyncSessionLocal() as s2:
                        ai_msg = ChatMessage(
                            id=uuid.uuid4().hex,
                            conversation_id=conv_id,
                            role="ai",
                            content=stream_error if error_only else content,
                            is_error=error_only,
                            sources=sources_payload or None,
                            token_count=None if error_only else token_count,
                            duration_ms=duration_ms,
                        )
                        s2.add(ai_msg)
                        await s2.commit()
                except Exception:
                    logger.exception(
                        "Failed to persist assistant message for conv=%s",
                        conv_id,
                    )

            # After the first successful turn, ask Groq for a topical title.
            if should_generate_title and content:
                title = await generate_conversation_title(question, content)
                if title:
                    try:
                        async with AsyncSessionLocal() as s3:
                            row = await s3.get(Conversation, conv_id)
                            if row is not None:
                                row.title = title
                                await s3.commit()
                                yield sse_encode({"title": title})
                    except Exception:
                        logger.exception(
                            "Failed to persist new title for conv=%s", conv_id
                        )

            yield SSE_TERMINATOR

    headers = {
        "Cache-Control": "no-cache",
        "Connection": "keep-alive",
        "X-Accel-Buffering": "no",
    }
    return StreamingResponse(
        event_stream(),
        media_type="text/event-stream",
        headers=headers,
    )


def _derive_title(question: str) -> str:
    q = " ".join(question.strip().split())
    if len(q) <= 80:
        return q or "New chat"
    return q[:77].rstrip() + "…"


# ---------- Search endpoint (retrieval only) ---------------------------------


async def _resolve_scope(
    session: AsyncSession,
    user: User,
    scope_collection_id: str | None,
    requested: str | None,
) -> tuple[str | None, float | None]:
    """Decide which collection a request may read, and at what floor.

    Returns `(collection_id, min_similarity)` from **one** query. These used to
    be two sequential round-trips — resolve the slug, then fetch the threshold
    for the id you just resolved — and the second one already had the row in
    hand.

    A collection-bound API key cannot widen its own scope, so `requested` is
    ignored outright when the key is bound; that is the whole value of the
    binding. An unbound caller may name any collection it may *read*, which
    since `access.py` means one it owns or one shared with it.

    A collection the caller cannot read is a 404, identical to one that does
    not exist — a distinct "exists but not yours" would make the slug
    namespace an enumeration oracle.
    """
    if scope_collection_id is not None:
        # The key's binding already names the id, so only the floor is
        # outstanding.
        floor = (
            await session.execute(
                select(Collection.min_similarity).where(
                    Collection.id == scope_collection_id
                )
            )
        ).scalar_one_or_none()
        return scope_collection_id, floor
    if not requested:
        return None, None
    row = await access.resolve_readable(session, user, requested)
    if row is None:
        raise HTTPException(status_code=404, detail="Collection not found")
    return row.id, row.min_similarity


@router.post("/search", response_model=SearchResponse)
async def search(
    payload: SearchRequest,
    request: Request,
    background: BackgroundTasks,
    user: User = Depends(get_current_verified_user_or_api_key),
    scope_collection_id: str | None = Depends(api_key_collection_id),
    session: AsyncSession = Depends(get_async_session),
) -> SearchResponse:
    """Rank indexed records against a piece of text. No answer is generated.

    This is the cheap half of RAG on its own, and it is a different product
    from `/api/answer`:

      * **nothing leaves this box** — one local embedding and one index
        lookup, no third-party LLM call, so it carries none of the data-egress
        questions that generation does;
      * it returns a *ranking with scores*, which is what a caller doing
        duplicate detection, prior-art lookup or routing actually needs;
      * `below_threshold` lets that caller say "no prior match" on a number
        rather than render four weak rows.
    """
    query = (payload.query or "").strip()
    if not query:
        raise HTTPException(status_code=400, detail="Query is required.")

    limit_chat(user.id.hex)
    await check_request_quota(user, session)
    increment_request_count(user)
    await session.commit()

    collection_id, collection_floor = await _resolve_scope(
        session, user, scope_collection_id, payload.collection
    )

    if collection_id is None:
        has_docs = (
            await session.execute(
                select(func.count(Document.id)).where(
                    Document.user_id == user.id, Document.status == "ready"
                )
            )
        ).scalar_one()
        if not has_docs:
            raise HTTPException(
                status_code=400, detail="Nothing indexed in this scope yet."
            )

    min_similarity = (
        payload.min_similarity
        if payload.min_similarity is not None
        else collection_floor
    )

    started_at = time.perf_counter()
    try:
        result = await asyncio.to_thread(
            search_chunks,
            query,
            None if collection_id else user.id.hex,
            collection_id,
            payload.limit,
            min_similarity,
            payload.dedupe_by_group,
            payload.max_per_site,
        )
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e)) from e
    duration_ms = int((time.perf_counter() - started_at) * 1000)

    # The audit row is written *after* the response is sent. It is an audit
    # trail and a gap register, not part of the answer — and awaiting it here
    # charged the caller for a second Postgres connection, an INSERT and a
    # commit before they saw a single result. Its id is minted now so the
    # response can carry it, which is what lets a reader attach a verdict to
    # this exact search (`POST /api/feedback`).
    #
    # `query_log.record_blocking` already swallows its own exceptions, so a
    # failed log write cannot surface here either — and now it cannot delay
    # anything either.
    query_id = uuid.uuid4().hex
    background.add_task(
        query_log.record_blocking,
        row_id=query_id,
        endpoint="search",
        query=query,
        collection_id=collection_id,
        user_id=user.id,
        api_key_id=getattr(request.state, "api_key_id", None),
        candidates=result["candidates"],
        passing=len(result["matches"]),
        best_similarity=result["best_similarity"],
        threshold=result["threshold"],
        abstained=bool(result["below_threshold"]),
        matches=result["matches"],
        generated=False,
        duration_ms=duration_ms,
    )

    return SearchResponse(
        matches=[SearchMatch.model_validate(m) for m in result["matches"]],
        best_similarity=result["best_similarity"],
        threshold=result["threshold"],
        below_threshold=result["below_threshold"],
        candidates=result["candidates"],
        collapsed=result.get("collapsed", 0),
        site_collapsed=result.get("site_collapsed", 0),
        collection_id=collection_id,
        duration_ms=duration_ms,
        query_id=query_id,
    )


@router.post("/feedback", response_model=FeedbackOut, status_code=201)
async def record_feedback(
    payload: FeedbackRequest,
    user: User = Depends(get_current_verified_user_or_api_key),
    scope_collection_id: str | None = Depends(api_key_collection_id),
    session: AsyncSession = Depends(get_async_session),
) -> FeedbackOut:
    """Record whether one returned hit was actually useful.

    This exists because the abstain floor is not doing the job it was given.
    Measured on the ticket corpus, 30 Oct 2026: a hit a reader would act on
    and a hit that is plainly irrelevant occupy the *same* band, 0.703–0.810,
    median 0.726 — two examples a hundredth apart, one right and one useless.
    No amount of re-reading the corpus fixes that, because "useful to the
    person who asked" is not a property of the corpus. It is a judgement, and
    judgements have to be collected before a floor can be chosen on evidence
    rather than by eye.

    One vote per person per (question, record); re-voting replaces. Two people
    disagreeing is signal worth keeping, one person clicking twice is not.

    Writing a label requires only *read* access to the collection — a member
    of the pilot is exactly who should be labelling, and requiring ownership
    would mean the only labels ever collected came from the one account that
    owns everything.
    """
    # Scope is authorised the same way search is, so a label cannot be written
    # against a corpus the caller cannot read — otherwise the external_id
    # field would let someone probe for records in collections they have no
    # access to by watching which writes succeed.
    collection_id, _ = await _resolve_scope(
        session, user, scope_collection_id, payload.collection
    )
    if collection_id is None:
        raise HTTPException(
            status_code=400,
            detail="Feedback must name a collection.",
        )

    try:
        await asyncio.to_thread(
            query_log.record_feedback_blocking,
            collection_id=collection_id,
            query=payload.query,
            external_id=payload.external_id,
            similarity=payload.similarity,
            verdict=payload.verdict,
            user_id=user.id,
            threshold=payload.threshold,
            rank=payload.rank,
            query_id=payload.query_id,
        )
    except Exception as e:
        # Unlike the audit log, this failure must be visible: the click did
        # nothing, and a reader told otherwise would never find out.
        logger.exception("feedback write failed for collection %s", collection_id)
        raise HTTPException(
            status_code=500, detail="Could not record that verdict."
        ) from e

    total = await asyncio.to_thread(query_log.feedback_count, collection_id)
    return FeedbackOut(
        external_id=payload.external_id,
        verdict=payload.verdict,
        labels_for_collection=total,
    )


# ---------- Public demo (no credentials, fixed synthetic corpus) -------------
#
# These two routes are the only unauthenticated read surface in the app, and
# they exist so the capability can be shown to someone who has no account.
# Three properties keep that defensible, and all three are enforced here
# rather than left to the operator:
#
#   1. Scope is a single collection named by DEMO_COLLECTION_SLUG, resolved
#      server-side. There is no request field that can change it, so a caller
#      cannot reach another collection or any owner's private documents.
#   2. No LLM call. Retrieval only — one local embedding plus one index
#      lookup — so nothing in the corpus can leave the box via this route.
#   3. Off by default. With the variable unset every demo route 404s, so a
#      deployment that has not deliberately opted in has no public surface.
#
# The corpus itself must be synthetic. It is world-readable by design, so
# pointing DEMO_COLLECTION_SLUG at real customer content would publish it.


def _demo_slug() -> str | None:
    slug = (os.getenv("DEMO_COLLECTION_SLUG") or "").strip()
    return slug or None


def _client_ip(request: Request) -> str:
    """Client address for rate limiting, trusting one reverse-proxy hop.

    nginx on this box sets X-Forwarded-For, and the app binds to loopback
    only, so the left-most entry is the real client. Falls back to the socket
    peer when the header is absent.
    """
    forwarded = request.headers.get("x-forwarded-for")
    if forwarded:
        first = forwarded.split(",")[0].strip()
        if first:
            return first[:64]
    return request.client.host if request.client else "unknown"


async def _demo_collection(session: AsyncSession) -> Collection:
    slug = _demo_slug()
    if slug is None:
        raise HTTPException(status_code=404, detail="Demo is not enabled.")
    row = (
        await session.execute(select(Collection).where(Collection.slug == slug))
    ).scalar_one_or_none()
    if row is None:
        raise HTTPException(status_code=404, detail="Demo is not enabled.")
    return row


@router.get("/demo/info", response_model=DemoInfoResponse)
async def demo_info(
    session: AsyncSession = Depends(get_async_session),
) -> DemoInfoResponse:
    """Describe the demo corpus, so a public page can render honest numbers.

    Returns `enabled: false` rather than an error when no demo is configured,
    so the frontend can hide the widget instead of showing a broken panel.
    """
    slug = _demo_slug()
    if slug is None:
        return DemoInfoResponse(enabled=False)
    collection = (
        await session.execute(select(Collection).where(Collection.slug == slug))
    ).scalar_one_or_none()
    if collection is None:
        return DemoInfoResponse(enabled=False)

    record_count = (
        await session.execute(
            select(func.count(Document.id)).where(
                Document.collection_id == collection.id,
                Document.status == "ready",
            )
        )
    ).scalar_one()
    chunk_count = (
        await session.execute(
            text(
                "SELECT count(*) FROM chunks WHERE collection_id = :cid"
            ).bindparams(cid=collection.id)
        )
    ).scalar_one()

    return DemoInfoResponse(
        enabled=True,
        name=collection.name,
        description=collection.description,
        record_count=int(record_count or 0),
        chunk_count=int(chunk_count or 0),
        threshold=(
            collection.min_similarity
            if collection.min_similarity is not None
            else MIN_SIMILARITY
        ),
        embedding_model=EMBED_MODEL_NAME,
        embedding_dimensions=EMBED_DIMENSION,
    )


@router.post("/demo/search", response_model=DemoSearchResponse)
async def demo_search(
    payload: DemoSearchRequest,
    request: Request,
    session: AsyncSession = Depends(get_async_session),
) -> DemoSearchResponse:
    """Rank the demo corpus against a description. No credentials, no LLM."""
    query = (payload.query or "").strip()
    if not query:
        raise HTTPException(status_code=400, detail="Query is required.")

    collection = await _demo_collection(session)
    limit_demo(_client_ip(request))

    min_similarity = (
        collection.min_similarity
        if collection.min_similarity is not None
        else None
    )

    started_at = time.perf_counter()
    try:
        result = await asyncio.to_thread(
            search_chunks,
            query,
            None,  # never user-scoped — the collection is the only scope
            collection.id,
            payload.limit,
            min_similarity,
        )
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e)) from e
    duration_ms = int((time.perf_counter() - started_at) * 1000)

    # Logged too: the demo is where people phrase questions we have not thought
    # of, which is exactly what the gap register is for. No user, no key, and
    # the corpus is synthetic, so the row carries nothing sensitive.
    await query_log.record(
        endpoint="demo_search",
        query=query,
        collection_id=collection.id,
        candidates=result["candidates"],
        passing=len(result["matches"]),
        best_similarity=result["best_similarity"],
        threshold=result["threshold"],
        abstained=bool(result["below_threshold"]),
        matches=result["matches"],
        generated=False,
        duration_ms=duration_ms,
    )

    return DemoSearchResponse(
        matches=[SearchMatch.model_validate(m) for m in result["matches"]],
        best_similarity=result["best_similarity"],
        threshold=result["threshold"],
        below_threshold=result["below_threshold"],
        candidates=result["candidates"],
        duration_ms=duration_ms,
    )


# ---------- Answer endpoint (server-to-server) -------------------------------


@router.post("/answer", response_model=AnswerResponse)
async def answer(
    payload: AnswerRequest,
    request: Request,
    user: User = Depends(get_current_verified_user_or_api_key),
    scope_collection_id: str | None = Depends(api_key_collection_id),
    session: AsyncSession = Depends(get_async_session),
) -> AnswerResponse:
    """Answer one question from a collection, or abstain — stateless, one JSON reply.

    This is the surface another application calls. It differs from `/api/chat`
    in the ways that matter to a caller which is code rather than a person:

      * no conversation to create or carry,
      * one JSON response rather than an SSE stream to parse,
      * `abstained` is an explicit field with the score and threshold behind
        it, so the caller can branch (deflect vs escalate) on a number.

    Scope: a collection-bound API key is restricted to its own collection and
    `collection` in the body is ignored. A browser session or unbound key may
    name a collection it owns, else it falls back to its own documents.
    """
    question = (payload.question or "").strip()
    if not question:
        raise HTTPException(status_code=400, detail="Question is required.")

    limit_chat(user.id.hex)
    await check_request_quota(user, session)
    increment_request_count(user)
    await session.commit()

    collection_id = scope_collection_id
    if collection_id is None and payload.collection:
        # Accept either the opaque id or the human-facing slug.
        row = (
            await session.execute(
                select(Collection).where(
                    Collection.owner_user_id == user.id,
                    (Collection.id == payload.collection)
                    | (Collection.slug == payload.collection),
                )
            )
        ).scalar_one_or_none()
        if row is None:
            raise HTTPException(status_code=404, detail="Collection not found")
        collection_id = row.id

    doc_ids: list[str] | None = None
    if collection_id is None:
        doc_ids = list(
            (
                await session.execute(
                    select(Document.id).where(
                        Document.user_id == user.id,
                        Document.status == "ready",
                    )
                )
            ).scalars().all()
        )
        if not doc_ids:
            raise HTTPException(
                status_code=400,
                detail="No documents available. Upload a PDF first.",
            )

    min_similarity = (
        payload.min_similarity
        if payload.min_similarity is not None
        else await _collection_min_similarity(session, collection_id)
    )

    started_at = time.perf_counter()
    parts: list[str] = []
    sources: list[dict] = []
    abstain: dict | None = None
    error: str | None = None

    async for ev in stream_chat_events(
        user_id=user.id.hex,
        question=question,
        doc_ids_for_global=doc_ids,
        collection_id=collection_id,
        min_similarity=min_similarity,
    ):
        if ev.get("abstained"):
            abstain = ev
        elif "sources" in ev:
            sources = ev["sources"] or []
        elif ev.get("token"):
            parts.append(ev["token"])
        elif ev.get("error"):
            error = str(ev["error"])

    duration_ms = int((time.perf_counter() - started_at) * 1000)

    await query_log.record(
        endpoint="answer",
        query=question,
        collection_id=collection_id,
        user_id=user.id,
        api_key_id=getattr(request.state, "api_key_id", None),
        candidates=abstain.get("retrieved") if abstain else len(sources),
        passing=0 if abstain else len(sources),
        best_similarity=(
            abstain.get("best_similarity")
            if abstain
            else max(
                (s.get("similarity") for s in sources
                 if s.get("similarity") is not None),
                default=None,
            )
        ),
        threshold=abstain.get("threshold") if abstain else min_similarity,
        abstained=abstain is not None,
        matches=sources,
        generated=abstain is None and bool(parts),
        duration_ms=duration_ms,
    )

    if abstain is not None:
        return AnswerResponse(
            answer=None,
            abstained=True,
            reason=str(abstain.get("reason") or "below_threshold"),
            best_similarity=abstain.get("best_similarity"),
            threshold=abstain.get("threshold"),
            sources=[],
            collection_id=collection_id,
            duration_ms=duration_ms,
        )

    content = "".join(parts)
    if not content:
        # Generation failed (bad credentials, provider outage). This is an
        # upstream fault, not an abstention — the caller must be able to tell
        # the difference, so it is a 502 rather than a quiet empty answer.
        raise HTTPException(
            status_code=502,
            detail=error or "The answer engine returned no content.",
        )

    return AnswerResponse(
        answer=content,
        abstained=False,
        reason=None,
        best_similarity=max(
            (s.get("similarity") for s in sources if s.get("similarity") is not None),
            default=None,
        ),
        threshold=None,
        sources=[SourceRef.model_validate(s) for s in sources],
        collection_id=collection_id,
        duration_ms=duration_ms,
    )
