"""Collections — a corpus owned by a collection rather than by one person.

A collection is the unit an API key binds to. That binding is what turns this
from a chat app into something another application can call: the caller gets a
fixed, named corpus with a hard boundary, and cannot reach anything outside it
even if the key's owner has other documents.

All routes here are browser-session only (`current_active_user`): managing
collections and minting keys is an owner action, not something a bound
service key may do for itself.

Reading and writing are separate privileges (see `access.py`). The listing
includes collections shared *with* the caller; every mutation — rename,
document moves, the gap register, the member roster's write routes — stays
owner-only, so granting five engineers read access cannot accidentally grant
five people the ability to re-point a corpus.
"""

from __future__ import annotations

import logging
import uuid

import anyio
from fastapi import APIRouter, Depends, HTTPException, Response
from sqlalchemy import func, select, text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from . import access, query_log
from .auth import current_active_user
from .db import get_async_session
from .models_db import Collection, CollectionMember, Document, User
from .schemas import (
    CollectionAssign,
    CollectionCreate,
    CollectionMemberCreate,
    CollectionMemberOut,
    CollectionOut,
    CollectionUpdate,
    GapOut,
)

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/api", tags=["collections"])


async def _counts(session: AsyncSession, collection_id: str) -> tuple[int, int]:
    docs = (
        await session.execute(
            select(func.count())
            .select_from(Document)
            .where(Document.collection_id == collection_id)
        )
    ).scalar_one()
    chunks = (
        await session.execute(
            text("SELECT count(*) FROM chunks WHERE collection_id = :cid"),
            {"cid": collection_id},
        )
    ).scalar_one()
    return int(docs or 0), int(chunks or 0)


async def _member_count(session: AsyncSession, collection_id: str) -> int:
    return int(
        (
            await session.execute(
                select(func.count())
                .select_from(CollectionMember)
                .where(CollectionMember.collection_id == collection_id)
            )
        ).scalar_one()
        or 0
    )


async def _out(
    session: AsyncSession, row: Collection, role: str = "owner"
) -> CollectionOut:
    docs, chunks = await _counts(session, row.id)
    return CollectionOut(
        id=row.id,
        slug=row.slug,
        name=row.name,
        description=row.description,
        min_similarity=row.min_similarity,
        created_at=row.created_at,
        document_count=docs,
        chunk_count=chunks,
        role=role,
        # Who else can read a corpus is the owner's business, so a member is
        # told nothing about the roster — not even its size.
        member_count=(await _member_count(session, row.id))
        if role == "owner"
        else None,
    )


async def _owned(
    session: AsyncSession, collection_id: str, user: User
) -> Collection:
    return await access.require_owned(session, collection_id, user)


@router.get("/collections", response_model=list[CollectionOut])
async def list_collections(
    user: User = Depends(current_active_user),
    session: AsyncSession = Depends(get_async_session),
) -> list[CollectionOut]:
    """Every corpus this account may read — owned, and shared with it.

    The claim pass runs here because this is the first call the search page
    makes, so an invitee's first page load binds any invitation addressed to
    their email. It is one UPDATE against a partial index over unclaimed rows,
    so the common case — nothing pending — costs an index probe.
    """
    await access.claim_pending_invitations(session, user)
    rows = await access.readable_collections(session, user)
    return [await _out(session, r, role) for r, role in rows]


@router.post("/collections", response_model=CollectionOut, status_code=201)
async def create_collection(
    payload: CollectionCreate,
    user: User = Depends(current_active_user),
    session: AsyncSession = Depends(get_async_session),
) -> CollectionOut:
    row = Collection(
        id=uuid.uuid4().hex,
        owner_user_id=user.id,
        slug=payload.slug.strip().lower(),
        name=payload.name.strip(),
        description=(payload.description or "").strip() or None,
        min_similarity=payload.min_similarity,
    )
    session.add(row)
    try:
        await session.commit()
    except IntegrityError:
        await session.rollback()
        # Slugs are globally unique because they are the public handle.
        raise HTTPException(
            status_code=409, detail="That slug is already taken."
        ) from None
    await session.refresh(row)
    return await _out(session, row)


@router.get("/collections/{collection_id}", response_model=CollectionOut)
async def get_collection(
    collection_id: str,
    user: User = Depends(current_active_user),
    session: AsyncSession = Depends(get_async_session),
) -> CollectionOut:
    # Readable, not owned: a member needs this to render the corpus header
    # (record count, abstain floor) on a corpus shared with them.
    row = await access.require_readable(session, collection_id, user)
    role = "owner" if row.owner_user_id == user.id else "member"
    return await _out(session, row, role)


@router.patch("/collections/{collection_id}", response_model=CollectionOut)
async def update_collection(
    collection_id: str,
    payload: CollectionUpdate,
    user: User = Depends(current_active_user),
    session: AsyncSession = Depends(get_async_session),
) -> CollectionOut:
    row = await _owned(session, collection_id, user)
    fields = payload.model_dump(exclude_unset=True)
    if "name" in fields and fields["name"]:
        row.name = fields["name"].strip()
    if "description" in fields:
        row.description = (fields["description"] or "").strip() or None
    if "min_similarity" in fields:
        row.min_similarity = fields["min_similarity"]
    await session.commit()
    await session.refresh(row)
    return await _out(session, row)


@router.delete("/collections/{collection_id}", status_code=204, response_class=Response)
async def delete_collection(
    collection_id: str,
    user: User = Depends(current_active_user),
    session: AsyncSession = Depends(get_async_session),
) -> Response:
    row = await _owned(session, collection_id, user)
    # Documents and chunks survive; they fall back to owner-scoped (the FKs are
    # ON DELETE SET NULL). Deleting a collection must not destroy indexed
    # content — that would make an accidental delete unrecoverable.
    await session.delete(row)
    await session.commit()
    return Response(status_code=204)


@router.post("/collections/{collection_id}/documents", response_model=CollectionOut)
async def add_document_to_collection(
    collection_id: str,
    payload: CollectionAssign,
    user: User = Depends(current_active_user),
    session: AsyncSession = Depends(get_async_session),
) -> CollectionOut:
    row = await _owned(session, collection_id, user)
    doc = (
        await session.execute(
            select(Document).where(
                Document.id == payload.document_id,
                Document.user_id == user.id,
            )
        )
    ).scalar_one_or_none()
    if doc is None:
        raise HTTPException(status_code=404, detail="Document not found")

    doc.collection_id = row.id
    # `chunks.collection_id` is denormalised from the document, so moving a
    # document has to re-stamp its chunks or retrieval would still scope them
    # to the old collection.
    await session.execute(
        text(
            "UPDATE chunks SET collection_id = :cid WHERE document_id = :doc_id"
        ),
        {"cid": row.id, "doc_id": doc.id},
    )
    await session.commit()
    logger.info(
        "document %s added to collection %s by user %s", doc.id, row.slug, user.id
    )
    return await _out(session, row)


async def _member_out(
    session: AsyncSession, row: CollectionMember
) -> CollectionMemberOut:
    """One roster entry, with what the invitee can actually do right now.

    The account lookup is per row rather than one join, because the roster is a
    handful of people per corpus and the alternative — carrying a join through
    every write route's response — buys nothing at this size and makes the
    status harder to keep honest.
    """
    invitee = (
        await session.execute(
            select(User).where(func.lower(User.email) == row.invited_email)
        )
    ).scalar_one_or_none()
    if invitee is None:
        status = "no_account"
    elif not invitee.is_verified:
        status = "unverified"
    else:
        status = "active"
    return CollectionMemberOut(
        id=row.id,
        email=row.invited_email,
        permission=row.permission,
        created_at=row.created_at,
        claimed=row.user_id is not None,
        account_status=status,
    )


@router.get(
    "/collections/{collection_id}/members",
    response_model=list[CollectionMemberOut],
)
async def list_members(
    collection_id: str,
    user: User = Depends(current_active_user),
    session: AsyncSession = Depends(get_async_session),
) -> list[CollectionMemberOut]:
    """Who may read this collection. Owner-only."""
    row = await _owned(session, collection_id, user)
    members = (
        await session.execute(
            select(CollectionMember)
            .where(CollectionMember.collection_id == row.id)
            .order_by(CollectionMember.created_at.asc())
        )
    ).scalars().all()
    return [await _member_out(session, m) for m in members]


@router.post(
    "/collections/{collection_id}/members",
    response_model=CollectionMemberOut,
    status_code=201,
)
async def add_member(
    collection_id: str,
    payload: CollectionMemberCreate,
    user: User = Depends(current_active_user),
    session: AsyncSession = Depends(get_async_session),
) -> CollectionMemberOut:
    """Grant read access on this collection to an email address. Owner-only.

    The address need not have an account yet — the grant is stored against it
    and binds the next time that address lists its collections. The response's
    `account_status` says whether the grant is usable today, because on a
    deployment with no outbound mail nobody is going to be told otherwise.

    Re-inviting an address is idempotent, and is also the repair path: if they
    registered after the first invitation, this binds it.
    """
    row = await _owned(session, collection_id, user)
    member, status = await access.grant_read(
        session, row, payload.email, user, payload.permission
    )
    logger.info(
        "collection %s: read granted to %s by %s (account: %s)",
        row.slug,
        member.invited_email,
        user.id,
        status,
    )
    out = await _member_out(session, member)
    return out


@router.delete(
    "/collections/{collection_id}/members/{member_id}",
    status_code=204,
    response_class=Response,
)
async def remove_member(
    collection_id: str,
    member_id: str,
    user: User = Depends(current_active_user),
    session: AsyncSession = Depends(get_async_session),
) -> Response:
    """Revoke a read grant. Owner-only.

    Revocation takes effect on the next request: access is evaluated per call
    against this table, never cached in the session, so there is no window in
    which a revoked member keeps reading until their token expires.
    """
    row = await _owned(session, collection_id, user)
    member = (
        await session.execute(
            select(CollectionMember).where(
                CollectionMember.id == member_id,
                CollectionMember.collection_id == row.id,
            )
        )
    ).scalar_one_or_none()
    if member is None:
        raise HTTPException(status_code=404, detail="Member not found")
    email = member.invited_email
    await session.delete(member)
    await session.commit()
    logger.info(
        "collection %s: read revoked from %s by %s", row.slug, email, user.id
    )
    return Response(status_code=204)


@router.get("/collections/{collection_id}/gaps", response_model=list[GapOut])
async def collection_gaps(
    collection_id: str,
    days: int = 90,
    limit: int = 50,
    user: User = Depends(current_active_user),
    session: AsyncSession = Depends(get_async_session),
) -> list[GapOut]:
    """Questions this collection could not answer, most-asked first.

    The knowledge-gap register. Every abstention already computes the number
    that caused it; this reads them back grouped by question, so what the
    corpus is missing comes from what people actually asked rather than from
    what someone guesses is undocumented.

    Read `best_ever` alongside the count: close to the threshold means the
    document probably exists and retrieves badly (fix the corpus or the
    threshold); far below means it does not exist at all (write it).

    Owner-only, and a bound service key cannot reach it — the register is a
    record of what callers asked, which is the owner's to read, not theirs.
    """
    row = await _owned(session, collection_id, user)
    rows = await anyio.to_thread.run_sync(
        lambda: query_log.gaps(
            collection_id=row.id,
            days=max(1, min(int(days), 3650)),
            limit=max(1, min(int(limit), 500)),
        )
    )
    return [GapOut.model_validate(r) for r in rows]


@router.delete(
    "/collections/{collection_id}/documents/{document_id}",
    response_model=CollectionOut,
)
async def remove_document_from_collection(
    collection_id: str,
    document_id: str,
    user: User = Depends(current_active_user),
    session: AsyncSession = Depends(get_async_session),
) -> CollectionOut:
    row = await _owned(session, collection_id, user)
    doc = (
        await session.execute(
            select(Document).where(
                Document.id == document_id,
                Document.user_id == user.id,
                Document.collection_id == row.id,
            )
        )
    ).scalar_one_or_none()
    if doc is None:
        raise HTTPException(
            status_code=404, detail="Document not in this collection"
        )

    doc.collection_id = None
    await session.execute(
        text("UPDATE chunks SET collection_id = NULL WHERE document_id = :doc_id"),
        {"doc_id": doc.id},
    )
    await session.commit()
    return await _out(session, row)
