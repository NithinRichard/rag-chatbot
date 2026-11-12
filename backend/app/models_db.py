from __future__ import annotations

import uuid
from datetime import date, datetime
from typing import TYPE_CHECKING, AsyncGenerator

from fastapi import Depends
from fastapi_users_db_sqlalchemy import (
    SQLAlchemyBaseUserTableUUID,
    SQLAlchemyUserDatabase,
)
from sqlalchemy import (
    JSON,
    BigInteger,
    Boolean,
    Date,
    DateTime,
    Float,
    ForeignKey,
    Integer,
    String,
    Text,
    func,
)
from sqlalchemy.dialects.postgresql import UUID as PG_UUID
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import Mapped, mapped_column, relationship

from .db import Base, get_async_session

if TYPE_CHECKING:
    pass


class User(SQLAlchemyBaseUserTableUUID, Base):
    __tablename__ = "users"

    request_count: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    monthly_requests: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    storage_bytes: Mapped[int] = mapped_column(BigInteger, default=0, nullable=False)
    document_count: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    subscription_tier: Mapped[str] = mapped_column(String(20), default="free", nullable=False)
    quota_reset_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    stripe_customer_id: Mapped[str | None] = mapped_column(String(64), nullable=True)
    subscription_status: Mapped[str] = mapped_column(String(20), default="inactive", nullable=False)
    subscription_end: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        server_default=func.now(),
        nullable=False,
    )

    # `lazy="noload"` on all three, and the reason is worth stating because the
    # obvious-looking `selectin` was costing a second on every request.
    #
    # Every authenticated endpoint resolves a `User` through its auth
    # dependency. With `lazy="selectin"` that load also fetched the owner's
    # entire document list and built an ORM object per row — 8,487 of them on
    # this deployment. Measured 30 Oct 2026:
    #
    #     load User with selectin relationships   897–1068 ms
    #     load User with the relationships off        2–3 ms
    #
    # That was ~70% of a 1.4 s search, spent on collections no handler ever
    # reads: nothing in this codebase touches `user.documents`,
    # `user.api_keys` or `user.billing_payments`. Document and key listings
    # query their own tables with a WHERE and a LIMIT, which is correct.
    #
    # The relationships stay declared because `Document.owner` / `ApiKey.owner`
    # back-populate them. `noload` rather than the default `select` is
    # deliberate: a deferred load would raise `MissingGreenlet` the first time
    # anything touched it from async code, including the ORM's delete cascade.
    #
    # Deleting a user still removes its rows — `documents.user_id`,
    # `api_keys.user_id` and `billing_payments.user_id` are all
    # `ON DELETE CASCADE` in Postgres (verified against
    # `information_schema.referential_constraints`), so the database performs
    # the cascade in one statement rather than the ORM issuing 8,487 DELETEs.
    documents: Mapped[list["Document"]] = relationship(
        back_populates="owner",
        cascade="all, delete-orphan",
        lazy="noload",
    )
    api_keys: Mapped[list["ApiKey"]] = relationship(
        back_populates="owner",
        cascade="all, delete-orphan",
        lazy="noload",
    )
    billing_payments: Mapped[list["BillingPayment"]] = relationship(
        back_populates="owner",
        cascade="all, delete-orphan",
        lazy="noload",
    )


class Collection(Base):
    """A named corpus that is scoped to itself, not to a person.

    Documents in a collection are retrievable by any API key bound to that
    collection, regardless of which account uploaded them. A key bound to a
    collection can retrieve *nothing* outside it — that hard boundary is the
    whole point, and it is enforced in the retrieval SQL, not in the caller.
    """

    __tablename__ = "collections"

    id: Mapped[str] = mapped_column(String(32), primary_key=True)
    owner_user_id: Mapped[uuid.UUID] = mapped_column(
        PG_UUID(as_uuid=True),
        ForeignKey("users.id", ondelete="CASCADE"),
        index=True,
        nullable=False,
    )
    slug: Mapped[str] = mapped_column(String(80), nullable=False, unique=True)
    name: Mapped[str] = mapped_column(String(200), nullable=False)
    description: Mapped[str | None] = mapped_column(Text, nullable=True)
    # NULL == fall back to the deployment-wide MIN_SIMILARITY.
    min_similarity: Mapped[float | None] = mapped_column(Float, nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        server_default=func.now(),
        nullable=False,
    )


class CollectionMember(Base):
    """A read grant on one collection, for one person.

    Collections are owned, and ownership is what permits writing. This table is
    the only thing that permits *reading* a collection you do not own, and it
    grants nothing else: a member may search the corpus and see each hit's
    provenance, and may not rename it, move documents into or out of it, mint a
    key against it, or read its gap register.

    `user_id` is NULL until the invited address has an account — an invitation
    is addressed to an email, which may not have registered yet. It is filled
    in by `claim_pending_invitations()` the next time that address lists its
    collections, so an owner can grant access before the person signs up
    rather than having to wait for them.
    """

    __tablename__ = "collection_members"

    id: Mapped[str] = mapped_column(String(32), primary_key=True)
    collection_id: Mapped[str] = mapped_column(
        String(32),
        ForeignKey("collections.id", ondelete="CASCADE"),
        nullable=False,
    )
    user_id: Mapped[uuid.UUID | None] = mapped_column(
        PG_UUID(as_uuid=True),
        ForeignKey("users.id", ondelete="CASCADE"),
        index=True,
        nullable=True,
    )
    invited_email: Mapped[str] = mapped_column(String(320), nullable=False)
    # Only 'read' is accepted today. The column exists so that a future write
    # grant is a new value rather than a new table, and so that the
    # read-only-ness of present grants is recorded rather than implied.
    permission: Mapped[str] = mapped_column(
        String(16), nullable=False, default="read"
    )
    invited_by: Mapped[uuid.UUID | None] = mapped_column(
        PG_UUID(as_uuid=True),
        ForeignKey("users.id", ondelete="SET NULL"),
        nullable=True,
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        server_default=func.now(),
        nullable=False,
    )
    claimed_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )


class ApiKey(Base):
    __tablename__ = "api_keys"

    id: Mapped[uuid.UUID] = mapped_column(
        PG_UUID(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    user_id: Mapped[uuid.UUID] = mapped_column(
        PG_UUID(as_uuid=True),
        ForeignKey("users.id", ondelete="CASCADE"),
        index=True,
        nullable=False,
    )
    key_prefix: Mapped[str] = mapped_column(String(12), nullable=False)
    key_hash: Mapped[str] = mapped_column(String(128), nullable=False)
    name: Mapped[str] = mapped_column(String(100), nullable=False)
    # When set, every request authenticated with this key is scoped to this
    # collection — it can retrieve nothing else, including the owner's own
    # private documents. NULL == legacy behaviour (owner-scoped).
    collection_id: Mapped[str | None] = mapped_column(
        String(32),
        ForeignKey("collections.id", ondelete="SET NULL"),
        index=True,
        nullable=True,
    )
    last_used_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        server_default=func.now(),
        nullable=False,
    )

    owner: Mapped[User] = relationship(back_populates="api_keys")


class Document(Base):
    __tablename__ = "documents"

    id: Mapped[str] = mapped_column(String(32), primary_key=True)
    user_id: Mapped[uuid.UUID] = mapped_column(
        PG_UUID(as_uuid=True),
        ForeignKey("users.id", ondelete="CASCADE"),
        index=True,
        nullable=False,
    )
    # NULL == a private, owner-scoped document (the pre-collections default).
    collection_id: Mapped[str | None] = mapped_column(
        String(32),
        ForeignKey("collections.id", ondelete="SET NULL"),
        index=True,
        nullable=True,
    )
    filename: Mapped[str] = mapped_column(String(512), nullable=False)
    # The calling system's own key for this record ("ticket:<uuid>",
    # "sop:SOP-012"). NULL for browser uploads, which have no upstream row.
    # Retrieval returns it so a caller can hydrate the hit from its own
    # database and apply its own permissions — the index supplies the ranking,
    # the system of record decides what the user is allowed to see.
    external_id: Mapped[str | None] = mapped_column(
        String(255), index=True, nullable=True
    )
    # The upstream *parent* this record is one piece of ("task:<uuid>"), when
    # the sync job knows of one. Several documents legitimately share it: one
    # work-log line per engineer per day on the same task. Retrieval can be
    # asked to return at most one hit per group, so three consecutive days of
    # one task cannot occupy three of five slots. NULL — browser uploads, and
    # every record whose sync has no notion of a parent — groups with nothing
    # and is never collapsed against another row.
    group_key: Mapped[str | None] = mapped_column(
        String(128), index=True, nullable=True
    )
    # Which customer site this record came from (a hospital or lab name as the
    # system of record spells it). Orthogonal to
    # `group_key`: that collapses records which are the same thing upstream,
    # this one caps how many slots a single site may occupy. The distinction
    # matters because the skew is real and legitimate — one site supplies a
    # third of the ticket corpus, and its tickets are genuinely separate, so
    # `group_key` correctly refuses to touch them even as four of five slots
    # name the same hospital. NULL — browser uploads, the demo corpus, and
    # records whose source does not record a site — is never grouped with
    # another NULL: "unknown" is not a site.
    site_key: Mapped[str | None] = mapped_column(
        String(160), index=True, nullable=True
    )
    chunks: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    status: Mapped[str] = mapped_column(String(20), nullable=False, default="ready")
    error_message: Mapped[str | None] = mapped_column(Text, nullable=True)
    page_count: Mapped[int | None] = mapped_column(Integer, nullable=True)
    char_count: Mapped[int | None] = mapped_column(Integer, nullable=True)
    indexed_chunks: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    total_chunks: Mapped[int | None] = mapped_column(Integer, nullable=True)
    # Auto-generated document intelligence (summary, entities, risks, suggested
    # questions). Populated by the worker right after successful indexing.
    intelligence_status: Mapped[str] = mapped_column(
        String(20), nullable=False, default="pending"
    )
    intelligence: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    intelligence_error: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        server_default=func.now(),
        nullable=False,
    )

    owner: Mapped[User] = relationship(back_populates="documents")


class Conversation(Base):
    __tablename__ = "conversations"

    id: Mapped[str] = mapped_column(String(32), primary_key=True)
    user_id: Mapped[uuid.UUID] = mapped_column(
        PG_UUID(as_uuid=True),
        ForeignKey("users.id", ondelete="CASCADE"),
        index=True,
        nullable=False,
    )
    title: Mapped[str] = mapped_column(
        String(200), nullable=False, default="New chat"
    )
    # Scope: exactly one of (doc_id set, search_all=true) is true per conversation.
    doc_id: Mapped[str | None] = mapped_column(
        String(32),
        ForeignKey("documents.id", ondelete="CASCADE"),
        index=True,
        nullable=True,
    )
    search_all: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        server_default=func.now(),
        nullable=False,
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        server_default=func.now(),
        onupdate=func.now(),
        nullable=False,
    )

    messages: Mapped[list["ChatMessage"]] = relationship(
        back_populates="conversation",
        cascade="all, delete-orphan",
        lazy="selectin",
        order_by="ChatMessage.created_at",
    )


class ChatMessage(Base):
    __tablename__ = "messages"

    id: Mapped[str] = mapped_column(String(32), primary_key=True)
    conversation_id: Mapped[str] = mapped_column(
        String(32),
        ForeignKey("conversations.id", ondelete="CASCADE"),
        index=True,
        nullable=False,
    )
    role: Mapped[str] = mapped_column(String(8), nullable=False)  # "user" | "ai"
    content: Mapped[str] = mapped_column(Text, nullable=False)
    is_error: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    sources: Mapped[list | None] = mapped_column(JSON, nullable=True)
    token_count: Mapped[int | None] = mapped_column(Integer, nullable=True)
    duration_ms: Mapped[int | None] = mapped_column(Integer, nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        server_default=func.now(),
        nullable=False,
    )

    conversation: Mapped[Conversation] = relationship(back_populates="messages")


class SharedAnswer(Base):
    __tablename__ = "shared_answers"

    id: Mapped[str] = mapped_column(String(32), primary_key=True)
    user_id: Mapped[uuid.UUID] = mapped_column(
        PG_UUID(as_uuid=True),
        ForeignKey("users.id", ondelete="CASCADE"),
        index=True,
        nullable=False,
    )
    question: Mapped[str] = mapped_column(Text, nullable=False)
    answer: Mapped[str] = mapped_column(Text, nullable=False)
    sources: Mapped[list] = mapped_column(JSON, nullable=False, default=list)
    expires_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    revoked_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        server_default=func.now(),
        nullable=False,
    )


class Brief(Base):
    """One-click executive brief from a conversation + document vault."""

    __tablename__ = "briefs"

    id: Mapped[str] = mapped_column(String(32), primary_key=True)
    user_id: Mapped[uuid.UUID] = mapped_column(
        PG_UUID(as_uuid=True),
        ForeignKey("users.id", ondelete="CASCADE"),
        index=True,
        nullable=False,
    )
    conversation_id: Mapped[str | None] = mapped_column(
        String(32), nullable=True, index=True
    )
    title: Mapped[str] = mapped_column(String(300), nullable=False)
    payload: Mapped[dict] = mapped_column(JSON, nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        server_default=func.now(),
        nullable=False,
    )


class BillingPayment(Base):
    """Ledger of Razorpay payment links and captured payments."""

    __tablename__ = "billing_payments"

    id: Mapped[str] = mapped_column(String(32), primary_key=True)
    user_id: Mapped[uuid.UUID] = mapped_column(
        PG_UUID(as_uuid=True),
        ForeignKey("users.id", ondelete="CASCADE"),
        index=True,
        nullable=False,
    )
    provider: Mapped[str] = mapped_column(String(20), default="razorpay", nullable=False)
    payment_link_id: Mapped[str | None] = mapped_column(
        String(80), unique=True, nullable=True
    )
    payment_id: Mapped[str | None] = mapped_column(String(80), unique=True, nullable=True)
    status: Mapped[str] = mapped_column(String(30), nullable=False, default="created")
    amount: Mapped[int] = mapped_column(Integer, nullable=False)
    currency: Mapped[str] = mapped_column(String(8), nullable=False, default="INR")
    period_start: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    period_end: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    raw_event: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        server_default=func.now(),
        nullable=False,
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        server_default=func.now(),
        onupdate=func.now(),
        nullable=False,
    )

    owner: Mapped[User] = relationship(back_populates="billing_payments")


class AdminStats(Base):
    __tablename__ = "admin_stats"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    date: Mapped[date] = mapped_column(Date, unique=True, nullable=False)
    daily_active_users: Mapped[int] = mapped_column(Integer, default=0)
    total_requests: Mapped[int] = mapped_column(Integer, default=0)
    total_documents: Mapped[int] = mapped_column(Integer, default=0)
    total_storage_bytes: Mapped[int] = mapped_column(BigInteger, default=0)


class UserActivity(Base):
    __tablename__ = "user_activities"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    user_id: Mapped[uuid.UUID] = mapped_column(
        PG_UUID(as_uuid=True),
        ForeignKey("users.id", ondelete="CASCADE"),
        index=True,
        nullable=False,
    )
    action_type: Mapped[str] = mapped_column(String(50), nullable=False)
    details: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        server_default=func.now(),
        nullable=False,
    )


async def get_user_db(
    session: AsyncSession = Depends(get_async_session),
) -> AsyncGenerator[SQLAlchemyUserDatabase, None]:
    yield SQLAlchemyUserDatabase(session, User)
