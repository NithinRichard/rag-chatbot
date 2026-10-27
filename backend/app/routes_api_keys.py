from __future__ import annotations

import hashlib
import secrets
import uuid

from fastapi import APIRouter, Depends, HTTPException, Response
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from .auth import current_active_user
from .db import get_async_session
from .models_db import ApiKey, Collection, User
from .schemas import ApiKeyCreate, ApiKeyCreateResponse, ApiKeyListItem

router = APIRouter(prefix="/api", tags=["api_keys"])


@router.post("/api-keys", response_model=ApiKeyCreateResponse, status_code=201)
async def create_api_key(
    payload: ApiKeyCreate,
    user: User = Depends(current_active_user),
    session: AsyncSession = Depends(get_async_session),
) -> ApiKeyCreateResponse:
    name = payload.name.strip()
    if not name:
        raise HTTPException(status_code=400, detail="API key name cannot be empty")

    collection_id = (payload.collection_id or "").strip() or None
    if collection_id is not None:
        # Only the owner of a collection may mint a key against it.
        owned = (
            await session.execute(
                select(Collection).where(
                    Collection.id == collection_id,
                    Collection.owner_user_id == user.id,
                )
            )
        ).scalar_one_or_none()
        if owned is None:
            raise HTTPException(status_code=404, detail="Collection not found")

    raw_key = "ragk_live_" + secrets.token_hex(16)
    key_hash = hashlib.sha256(raw_key.encode()).hexdigest()
    prefix = raw_key[:12]

    api_key = ApiKey(
        id=uuid.uuid4(),
        user_id=user.id,
        key_prefix=prefix,
        key_hash=key_hash,
        name=name,
        collection_id=collection_id,
    )
    session.add(api_key)
    await session.commit()
    await session.refresh(api_key)

    return ApiKeyCreateResponse(
        id=api_key.id,
        key=raw_key,
        name=api_key.name,
        collection_id=api_key.collection_id,
        created_at=api_key.created_at,
    )


@router.get("/api-keys", response_model=list[ApiKeyListItem])
async def list_api_keys(
    user: User = Depends(current_active_user),
    session: AsyncSession = Depends(get_async_session),
) -> list[ApiKeyListItem]:
    stmt = (
        select(ApiKey)
        .where(ApiKey.user_id == user.id)
        .order_by(ApiKey.created_at.desc())
    )
    rows = (await session.execute(stmt)).scalars().all()
    return [ApiKeyListItem.model_validate(k) for k in rows]


@router.delete("/api-keys/{key_id}", status_code=204, response_class=Response)
async def revoke_api_key(
    key_id: uuid.UUID,
    user: User = Depends(current_active_user),
    session: AsyncSession = Depends(get_async_session),
) -> Response:
    stmt = select(ApiKey).where(
        ApiKey.id == key_id,
        ApiKey.user_id == user.id,
    )
    row = (await session.execute(stmt)).scalar_one_or_none()
    if row is None:
        raise HTTPException(status_code=404, detail="API key not found")

    row.is_active = False
    await session.commit()
    return Response(status_code=204)