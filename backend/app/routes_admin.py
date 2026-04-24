from __future__ import annotations

import uuid
from datetime import date
from typing import Optional

from fastapi import APIRouter, Depends, Query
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
from .schemas import AdminStatsOut, PaginatedUsersOut, UserDetailOut, UserListItem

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
            document_count=u.document_count,
            subscription_tier=u.subscription_tier,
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
        from fastapi import HTTPException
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
        document_count=target.document_count,
        subscription_tier=target.subscription_tier,
        documents=[{"id": d.id, "filename": d.filename, "chunks": d.chunks, "created_at": d.created_at} for d in docs],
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


@router.post("/users/{target_user_id}/make-superuser")
async def make_superuser(
    target_user_id: uuid.UUID,
    user: User = Depends(require_superuser),
    session: AsyncSession = Depends(get_async_session),
) -> dict:
    target = (await session.execute(select(User).where(User.id == target_user_id))).scalar_one_or_none()
    if target is None:
        from fastapi import HTTPException
        raise HTTPException(status_code=404, detail="User not found")
    target.is_superuser = True
    await session.commit()
    return {"ok": True}