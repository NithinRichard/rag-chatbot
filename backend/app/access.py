"""Who may read which collection.

Before this module there was one rule, written inline in two places:
`Collection.owner_user_id == user.id`. That rule is why a second account
signing in saw an empty corpus picker — every indexed document on this
deployment belongs to one owner — and therefore why putting the search page in
front of a team meant sharing a login, which would have attributed every
query in `retrieval_queries` to one person and destroyed the per-engineer gap
register that was the reason to collect them.

The rule is now: **owner, or a member**. Two levels, and the asymmetry is
deliberate.

    read   owner | member     search the corpus, see each hit's provenance
    write  owner only         rename, move documents, mint keys, read gaps

A pilot needs readers, not co-owners. Keeping the write set owner-only means
granting access to five engineers cannot accidentally grant five people the
ability to re-point a collection or read the register of what everyone asked.

Everything here takes the session it is handed. None of it opens its own
connection, because an access check that can disagree with the transaction
it is authorising is worse than no check at all.
"""

from __future__ import annotations

import logging
import uuid
from datetime import datetime, timezone

from fastapi import HTTPException
from sqlalchemy import func, or_, select, text
from sqlalchemy.ext.asyncio import AsyncSession

from .models_db import Collection, CollectionMember, User

logger = logging.getLogger(__name__)

# The only permission accepted today. See the model docstring: the column
# exists so a future write grant is a new value rather than a new table.
READ = "read"
PERMISSIONS = (READ,)


def normalise_email(email: str | None) -> str:
    return (email or "").strip().lower()


async def claim_pending_invitations(session: AsyncSession, user: User) -> int:
    """Bind this user to invitations addressed to their email.

    An owner may invite someone who has not registered yet — that is the
    normal order of events when onboarding a team, and refusing it would mean
    the owner has to wait for each person to sign up and then remember to come
    back. Such a row is stored with `user_id` NULL against the address, and
    this is where it gets connected to the account.

    Called from the collections listing because that is the first thing the
    search page asks for, so an invitee's first page load claims their grants.
    It is one UPDATE against a partial index over unclaimed rows only, so the
    overwhelmingly common case — nothing pending — costs an index probe.

    Returns the number of invitations claimed, for the log line.
    """
    email = normalise_email(user.email)
    if not email:
        return 0
    result = await session.execute(
        text(
            """
            UPDATE collection_members
               SET user_id = :uid, claimed_at = NOW()
             WHERE user_id IS NULL
               AND lower(invited_email) = :email
            """
        ),
        {"uid": user.id, "email": email},
    )
    claimed = int(result.rowcount or 0)
    if claimed:
        await session.commit()
        logger.info(
            "claimed %d pending collection invitation(s) for user %s",
            claimed,
            user.id,
        )
    return claimed


def _readable_clause(user: User):
    """SQL predicate for "this user may read this collection"."""
    return or_(
        Collection.owner_user_id == user.id,
        Collection.id.in_(
            select(CollectionMember.collection_id).where(
                CollectionMember.user_id == user.id
            )
        ),
    )


async def readable_collections(
    session: AsyncSession, user: User
) -> list[tuple[Collection, str]]:
    """Every collection this user may read, each tagged 'owner' or 'member'.

    One query, not two-plus-a-merge: a union in Python would have to
    de-duplicate the case where an owner is also listed as a member of their
    own collection, and getting that wrong shows up as a duplicated row in the
    corpus picker rather than as an error.
    """
    rows = (
        await session.execute(
            select(Collection)
            .where(_readable_clause(user))
            .order_by(Collection.created_at.desc())
        )
    ).scalars().all()
    return [
        (row, "owner" if row.owner_user_id == user.id else "member")
        for row in rows
    ]


async def resolve_readable(
    session: AsyncSession, user: User, requested: str
) -> Collection | None:
    """The collection named by id or slug, if this user may read it.

    Returns None rather than raising, so the caller decides whether a
    non-readable collection is a 404 or a fallback. It must stay
    indistinguishable from "does not exist": a distinct "exists but not yours"
    would turn the slug namespace into an enumeration oracle.
    """
    return (
        await session.execute(
            select(Collection).where(
                _readable_clause(user),
                or_(Collection.id == requested, Collection.slug == requested),
            )
        )
    ).scalar_one_or_none()


async def require_owned(
    session: AsyncSession, collection_id: str, user: User
) -> Collection:
    """The collection, if this user owns it. 404 otherwise.

    Used by every write path. A member hitting one of those gets the same 404
    as a stranger, for the reason above — the response must not confirm that a
    collection they cannot write exists.
    """
    row = (
        await session.execute(
            select(Collection).where(
                Collection.id == collection_id,
                Collection.owner_user_id == user.id,
            )
        )
    ).scalar_one_or_none()
    if row is None:
        raise HTTPException(status_code=404, detail="Collection not found")
    return row


async def require_readable(
    session: AsyncSession, collection_id: str, user: User
) -> Collection:
    """The collection, if this user may read it. 404 otherwise."""
    row = await resolve_readable(session, user, collection_id)
    if row is None:
        raise HTTPException(status_code=404, detail="Collection not found")
    return row


async def grant_read(
    session: AsyncSession,
    collection: Collection,
    email: str,
    invited_by: User,
    permission: str = READ,
) -> tuple[CollectionMember, str]:
    """Grant read access on `collection` to `email`.

    Returns the row and the invitee's account status, one of:

        active       a verified account exists — they can search now
        unverified   an account exists but `is_verified` is false, so the
                     search endpoint will still refuse it
        no_account   nobody has registered that address yet; the grant is
                     stored and binds when they do

    That status is returned rather than swallowed because on a deployment with
    no outbound mail configured the owner is the only person who can act on it,
    and a grant that silently cannot be used is indistinguishable from a
    working one.
    """
    if permission not in PERMISSIONS:
        raise HTTPException(
            status_code=400,
            detail=f"permission must be one of {', '.join(PERMISSIONS)}",
        )
    addr = normalise_email(email)
    if not addr or "@" not in addr:
        raise HTTPException(status_code=400, detail="A valid email is required.")
    if addr == normalise_email(invited_by.email):
        raise HTTPException(
            status_code=400,
            detail="You already own this collection; no grant is needed.",
        )

    invitee = (
        await session.execute(select(User).where(func.lower(User.email) == addr))
    ).scalar_one_or_none()

    existing = (
        await session.execute(
            select(CollectionMember).where(
                CollectionMember.collection_id == collection.id,
                CollectionMember.invited_email == addr,
            )
        )
    ).scalar_one_or_none()

    row = existing
    if row is None:
        row = CollectionMember(
            id=uuid.uuid4().hex,
            collection_id=collection.id,
            user_id=invitee.id if invitee else None,
            invited_email=addr,
            permission=permission,
            invited_by=invited_by.id,
        )
        if invitee:
            row.claimed_at = datetime.now(timezone.utc)
        session.add(row)
    else:
        # Re-inviting is idempotent, and is also the repair path: if the person
        # registered after the first invitation, this binds it.
        row.permission = permission
        if row.user_id is None and invitee is not None:
            row.user_id = invitee.id
            row.claimed_at = datetime.now(timezone.utc)

    await session.commit()
    await session.refresh(row)

    if invitee is None:
        status = "no_account"
    elif not invitee.is_verified:
        status = "unverified"
    else:
        status = "active"
    return row, status
