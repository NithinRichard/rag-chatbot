from __future__ import annotations

import uuid
from datetime import date, datetime, timedelta, timezone
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from .auth import require_superuser
from .db import get_async_session
from .models_db import (
    AdminStats,
    ChatMessage,
    Conversation,
    Document,
    User,
    UserActivity,
)
from .schemas import (
    AdminFailedDocumentOut,
    AdminStatsOut,
    AdminUserUpdate,
    PaginatedUsersOut,
    UserDetailOut,
    UserListItem,
)

router = APIRouter(prefix="/api/admin", tags=["admin"])


@router.get("/stats", response_model=AdminStatsOut)
async def get_admin_stats(
    user: User = Depends(require_superuser),
    session: AsyncSession = Depends(get_async_session),
) -> AdminStatsOut:
    today = date.today()

    stats_row = await session.execute(
        select(AdminStats).where(AdminStats.date == today)
    )
    stats = stats_row.scalar_one_or_none()

    user_count = await session.execute(select(func.count(User.id)))
    total_users = int(user_count.scalar_one())

    doc_count = await session.execute(select(func.count(Document.id)))
    total_documents = int(doc_count.scalar_one())

    total_requests = (await session.execute(select(func.sum(User.request_count)))).scalar_one() or 0

    total_bytes_result = await session.execute(select(func.sum(User.storage_bytes)))
    total_storage = total_bytes_result.scalar_one() or 0

    active_today = await session.execute(
        select(func.count(UserActivity.user_id.distinct())).where(
            func.date(UserActivity.created_at) == today
        )
    )
    daily_active = int(active_today.scalar_one() or 0)

    return AdminStatsOut(
        daily_active_users=daily_active,
        total_users=total_users,
        total_documents=total_documents,
        total_requests_today=stats.total_requests if stats else 0,
        total_storage_bytes=total_storage,
    )


@router.get("/users", response_model=PaginatedUsersOut)
async def list_users(
    page: int = Query(1, ge=1),
    limit: int = Query(20, ge=1, le=100),
    search: Optional[str] = None,
    user: User = Depends(require_superuser),
    session: AsyncSession = Depends(get_async_session),
) -> PaginatedUsersOut:
    count_stmt = select(func.count(User.id))
    if search:
        count_stmt = count_stmt.where(User.email.ilike(f"%{search}%"))
    total = int((await session.execute(count_stmt)).scalar_one())

    stmt = select(User).order_by(User.created_at.desc())
    if search:
        stmt = stmt.where(User.email.ilike(f"%{search}%"))
    stmt = stmt.offset((page - 1) * limit).limit(limit)
    rows = (await session.execute(stmt)).scalars().all()

    users = [
        UserListItem(
            id=u.id,
            email=u.email,
            is_active=u.is_active,
            is_superuser=u.is_superuser,
            created_at=u.created_at,
            request_count=u.request_count,
            monthly_requests=u.monthly_requests,
            document_count=u.document_count,
            storage_bytes=u.storage_bytes,
            subscription_tier=u.subscription_tier,
            subscription_status=u.subscription_status,
            subscription_end=u.subscription_end,
        )
        for u in rows
    ]

    pages = (total + limit - 1) // limit if total > 0 else 1
    return PaginatedUsersOut(users=users, total=total, page=page, pages=pages)


@router.get("/users/{target_user_id}", response_model=UserDetailOut)
async def get_user_detail(
    target_user_id: uuid.UUID,
    user: User = Depends(require_superuser),
    session: AsyncSession = Depends(get_async_session),
) -> UserDetailOut:
    target = (await session.execute(select(User).where(User.id == target_user_id))).scalar_one_or_none()
    if target is None:
        raise HTTPException(status_code=404, detail="User not found")

    docs = (
        await session.execute(
            select(Document).where(Document.user_id == target_user_id).order_by(Document.created_at.desc())
        )
    ).scalars().all()

    recent_activity = (
        await session.execute(
            select(UserActivity)
            .where(UserActivity.user_id == target_user_id)
            .order_by(UserActivity.created_at.desc())
            .limit(20)
        )
    ).scalars().all()

    return UserDetailOut(
        id=target.id,
        email=target.email,
        is_active=target.is_active,
        is_superuser=target.is_superuser,
        created_at=target.created_at,
        request_count=target.request_count,
        monthly_requests=target.monthly_requests,
        document_count=target.document_count,
        storage_bytes=target.storage_bytes,
        subscription_tier=target.subscription_tier,
        subscription_status=target.subscription_status,
        subscription_end=target.subscription_end,
        documents=[
            {
                "id": d.id,
                "filename": d.filename,
                "chunks": d.chunks,
                "status": d.status,
                "error_message": d.error_message,
                "page_count": d.page_count,
                "char_count": d.char_count,
                "created_at": d.created_at,
            }
            for d in docs
        ],
        recent_activity=[
            {
                "id": a.id,
                "action_type": a.action_type,
                "details": a.details,
                "created_at": a.created_at,
            }
            for a in recent_activity
        ],
    )


@router.patch("/users/{target_user_id}", response_model=UserListItem)
async def update_user(
    target_user_id: uuid.UUID,
    payload: AdminUserUpdate,
    user: User = Depends(require_superuser),
    session: AsyncSession = Depends(get_async_session),
) -> UserListItem:
    target = (await session.execute(select(User).where(User.id == target_user_id))).scalar_one_or_none()
    if target is None:
        raise HTTPException(status_code=404, detail="User not found")

    if payload.is_active is not None:
        target.is_active = payload.is_active
    if payload.is_superuser is not None:
        if target.id == user.id and not payload.is_superuser:
            raise HTTPException(status_code=400, detail="You cannot remove your own admin access.")
        target.is_superuser = payload.is_superuser
    if payload.subscription_tier is not None:
        target.subscription_tier = payload.subscription_tier
        if payload.subscription_tier == "pro":
            target.subscription_status = payload.subscription_status or "active"
            target.subscription_end = datetime.now(timezone.utc) + timedelta(days=30)
        else:
            target.subscription_status = payload.subscription_status or "inactive"
            target.subscription_end = None
    elif payload.subscription_status is not None:
        target.subscription_status = payload.subscription_status

    await session.commit()
    await session.refresh(target)
    return UserListItem.model_validate(target)


@router.post("/users/{target_user_id}/make-superuser")
async def make_superuser(
    target_user_id: uuid.UUID,
    user: User = Depends(require_superuser),
    session: AsyncSession = Depends(get_async_session),
) -> dict:
    target = (await session.execute(select(User).where(User.id == target_user_id))).scalar_one_or_none()
    if target is None:
        raise HTTPException(status_code=404, detail="User not found")
    target.is_superuser = True
    await session.commit()
    return {"ok": True}


@router.get("/documents/failed", response_model=list[AdminFailedDocumentOut])
async def list_failed_documents(
    limit: int = Query(50, ge=1, le=200),
    user: User = Depends(require_superuser),
    session: AsyncSession = Depends(get_async_session),
) -> list[AdminFailedDocumentOut]:
    rows = (
        await session.execute(
            select(Document, User.email)
            .join(User, User.id == Document.user_id)
            .where(Document.status == "failed")
            .order_by(Document.created_at.desc())
            .limit(limit)
        )
    ).all()
    return [
        AdminFailedDocumentOut(
            id=doc.id,
            user_id=doc.user_id,
            user_email=email,
            filename=doc.filename,
            status=doc.status,
            error_message=doc.error_message,
            page_count=doc.page_count,
            char_count=doc.char_count,
            total_chunks=doc.total_chunks,
            created_at=doc.created_at,
        )
        for doc, email in rows
    ]
