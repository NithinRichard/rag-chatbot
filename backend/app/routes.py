from __future__ import annotations

import logging
import tempfile
import time
import uuid
from pathlib import Path

from fastapi import APIRouter, Depends, File, HTTPException, Query, Response, UploadFile
from fastapi.responses import FileResponse, StreamingResponse
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from .auth import current_active_user, get_current_user_or_api_key
from .db import AsyncSessionLocal, get_async_session
from .models_db import Brief, ChatMessage, Conversation, Document, SharedAnswer, User
from .quotas import (
    check_request_quota,
    check_upload_quota,
    decrement_document_count,
    increment_document_count,
    increment_request_count,
    increment_storage,
)
from .schemas import (
    BriefGenerateRequest,
    BriefOut,
    BriefPublic,
    ChatRequest,
    ConversationCreate,
    ConversationDetail,
    ConversationOut,
    ConversationUpdate,
    DocumentOut,
    DocumentUpdate,
    MessageOut,
    ShareCreate,
    ShareOut,
    SharedAnswerPublic,
    SourceRef,
    StatsOut,
    UploadResponse,
)
from .services import (
    SSE_TERMINATOR,
    EmptyPDFError,
    delete_index,
    generate_conversation_title,
    generate_executive_brief,
    pdf_path,
    process_pdf,
    sse_encode,
    stream_chat_events,
)

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/api", tags=["rag"])

MAX_PDF_BYTES = 25 * 1024 * 1024  # 25 MB


@router.get("/documents", response_model=list[DocumentOut])
async def list_documents(
    user: User = Depends(get_current_user_or_api_key),
    session: AsyncSession = Depends(get_async_session),
) -> list[DocumentOut]:
    stmt = (
        select(Document)
        .where(Document.user_id == user.id)
        .order_by(Document.created_at.desc())
    )
    result = await session.execute(stmt)
    return [DocumentOut.model_validate(d) for d in result.scalars().all()]


@router.post("/upload", response_model=UploadResponse)
async def upload(
    file: UploadFile = File(...),
    user: User = Depends(get_current_user_or_api_key),
    session: AsyncSession = Depends(get_async_session),
) -> UploadResponse:
    if not file.filename or not file.filename.lower().endswith(".pdf"):
        raise HTTPException(status_code=400, detail="Only .pdf files are accepted.")

    content = await file.read()
    if not content:
        raise HTTPException(status_code=400, detail="Uploaded file is empty.")
    if len(content) > MAX_PDF_BYTES:
        raise HTTPException(status_code=413, detail="PDF exceeds 25 MB limit.")

    await check_upload_quota(user)

    tmp = tempfile.NamedTemporaryFile(suffix=".pdf", delete=False)
    try:
        tmp.write(content)
        tmp.flush()
        tmp.close()
        tmp_path = Path(tmp.name)

        try:
            doc_id, chunks = process_pdf(tmp_path, file.filename, user.id.hex)
        except EmptyPDFError as e:
            raise HTTPException(status_code=422, detail=str(e)) from e
        except RuntimeError as e:
            raise HTTPException(status_code=500, detail=str(e)) from e

        document = Document(
            id=doc_id,
            user_id=user.id,
            filename=file.filename,
            chunks=chunks,
        )
        session.add(document)

        increment_storage(user, len(content))
        increment_document_count(user)

        await session.commit()

        return UploadResponse(doc_id=doc_id, filename=file.filename, chunks=chunks)
    except HTTPException:
        Path(tmp.name).unlink(missing_ok=True)
        raise
    except Exception as e:
        Path(tmp.name).unlink(missing_ok=True)
        logger.exception("Upload failed")
        raise HTTPException(status_code=500, detail="Failed to process PDF.") from e


@router.get("/documents/{doc_id}/file")
async def get_document_file(
    doc_id: str,
    user: User = Depends(get_current_user_or_api_key),
    session: AsyncSession = Depends(get_async_session),
) -> FileResponse:
    stmt = select(Document).where(
        Document.id == doc_id, Document.user_id == user.id
    )
    result = await session.execute(stmt)
    document = result.scalar_one_or_none()
    if document is None:
        raise HTTPException(status_code=404, detail="Document not found.")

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


@router.patch("/documents/{doc_id}", response_model=DocumentOut)
async def update_document(
    doc_id: str,
    payload: DocumentUpdate,
    user: User = Depends(get_current_user_or_api_key),
    session: AsyncSession = Depends(get_async_session),
) -> DocumentOut:
    filename = payload.filename.strip()
    if not filename:
        raise HTTPException(status_code=400, detail="Filename cannot be empty.")

    stmt = select(Document).where(
        Document.id == doc_id, Document.user_id == user.id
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
    user: User = Depends(get_current_user_or_api_key),
    session: AsyncSession = Depends(get_async_session),
) -> Response:
    stmt = select(Document).where(
        Document.id == doc_id, Document.user_id == user.id
    )
    result = await session.execute(stmt)
    document = result.scalar_one_or_none()
    if document is None:
        raise HTTPException(status_code=404, detail="Document not found.")

    await session.delete(document)
    await session.commit()
    delete_index(user.id.hex, doc_id)
    return Response(status_code=204)


@router.get("/stats", response_model=StatsOut)
async def stats(
    user: User = Depends(get_current_user_or_api_key),
    session: AsyncSession = Depends(get_async_session),
) -> StatsOut:
    totals = (
        await session.execute(
            select(
                func.count(Document.id),
                func.coalesce(func.sum(Document.chunks), 0),
            ).where(Document.user_id == user.id)
        )
    ).one()
    doc_count, chunk_total = int(totals[0]), int(totals[1])

    doc_ids = (
        await session.execute(
            select(Document.id).where(Document.user_id == user.id)
        )
    ).scalars().all()

    total_bytes = 0
    for did in doc_ids:
        p = pdf_path(user.id.hex, did)
        try:
            total_bytes += p.stat().st_size
        except OSError:
            continue

    return StatsOut(documents=doc_count, chunks=chunk_total, bytes=total_bytes)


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
    user: User = Depends(get_current_user_or_api_key),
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
    user: User = Depends(get_current_user_or_api_key),
    session: AsyncSession = Depends(get_async_session),
) -> ConversationOut:
    if payload.doc_id:
        owned = (
            await session.execute(
                select(Document.id).where(
                    Document.id == payload.doc_id,
                    Document.user_id == user.id,
                )
            )
        ).scalar_one_or_none()
        if owned is None:
            raise HTTPException(status_code=404, detail="Document not found.")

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
    user: User = Depends(get_current_user_or_api_key),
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
    user: User = Depends(get_current_user_or_api_key),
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
    user: User = Depends(current_active_user),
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
    user: User = Depends(current_active_user),
    session: AsyncSession = Depends(get_async_session),
) -> ShareOut:
    share_id = uuid.uuid4().hex
    record = SharedAnswer(
        id=share_id,
        user_id=user.id,
        question=payload.question.strip(),
        answer=payload.answer,
        sources=[s.model_dump() for s in payload.sources],
    )
    session.add(record)
    await session.commit()
    return ShareOut(id=share_id)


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
    user: User = Depends(current_active_user),
    session: AsyncSession = Depends(get_async_session),
) -> BriefOut:
    """Generate a structured executive brief from chat + RAG on the conv scope."""
    conv = await _conversation_with_messages(
        payload.conversation_id, user, session
    )
    single_doc_id: str | None = None
    doc_ids_for_global: list[str] | None = None
    if conv.doc_id:
        owned = (
            await session.execute(
                select(Document.id).where(
                    Document.id == conv.doc_id, Document.user_id == user.id
                )
            )
        ).scalar_one_or_none()
        if owned is None:
            raise HTTPException(
                status_code=410,
                detail="The document for this conversation is gone.",
            )
        single_doc_id = owned
    else:
        doc_ids_for_global = list(
            (
                await session.execute(
                    select(Document.id).where(Document.user_id == user.id)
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
    user: User = Depends(current_active_user),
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


# ---------- Chat ----------


@router.post("/chat")
async def chat(
    payload: ChatRequest,
    user: User = Depends(current_active_user),
    session: AsyncSession = Depends(get_async_session),
) -> StreamingResponse:
    await check_request_quota(user, session)
    increment_request_count(user)
    await session.commit()
    conv = await _owned_conversation(payload.conversation_id, user, session)

    # Resolve scope from conversation
    single_doc_id: str | None = None
    doc_ids_for_global: list[str] | None = None
    if conv.doc_id:
        owned = (
            await session.execute(
                select(Document.id).where(
                    Document.id == conv.doc_id, Document.user_id == user.id
                )
            )
        ).scalar_one_or_none()
        if owned is None:
            raise HTTPException(
                status_code=410,
                detail="The document for this conversation is gone.",
            )
        single_doc_id = owned
    else:
        stmt = select(Document.id).where(Document.user_id == user.id)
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
        started_at = time.perf_counter()

        try:
            async for ev in stream_chat_events(
                user_id=user_id_hex,
                question=question,
                doc_id=single_doc_id,
                doc_ids_for_global=doc_ids_for_global,
            ):
                if "sources" in ev:
                    sources_payload = ev["sources"]
                elif "token" in ev:
                    content_parts.append(ev["token"])
                    token_count += 1
                yield sse_encode(ev)
        finally:
            duration_ms = int((time.perf_counter() - started_at) * 1000)
            content = "".join(content_parts)
            # Only persist an assistant row if the stream actually produced
            # content or a sources payload. Empty events = nothing worth storing.
            if content or sources_payload:
                try:
                    async with AsyncSessionLocal() as s2:
                        ai_msg = ChatMessage(
                            id=uuid.uuid4().hex,
                            conversation_id=conv_id,
                            role="ai",
                            content=content,
                            sources=sources_payload or None,
                            token_count=token_count,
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
