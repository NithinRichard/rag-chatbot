from __future__ import annotations

import uuid
from datetime import datetime
from typing import Literal

from fastapi_users import schemas
from pydantic import BaseModel, Field, model_validator


class UserRead(schemas.BaseUser[uuid.UUID]):
    pass


class UserCreate(schemas.BaseUserCreate):
    pass


class UserUpdate(schemas.BaseUserUpdate):
    pass


class DocumentOut(BaseModel):
    id: str
    filename: str
    collection_id: str | None = None
    chunks: int
    status: str
    error_message: str | None = None
    page_count: int | None = None
    char_count: int | None = None
    indexed_chunks: int
    total_chunks: int | None = None
    intelligence_status: str = "pending"
    created_at: datetime

    model_config = {"from_attributes": True}


class DocumentEntities(BaseModel):
    """Named entities extracted from a document."""

    dates: list[str] = Field(default_factory=list)
    people: list[str] = Field(default_factory=list)
    organizations: list[str] = Field(default_factory=list)
    amounts: list[str] = Field(default_factory=list)
    locations: list[str] = Field(default_factory=list)
    obligations: list[str] = Field(default_factory=list)


class RiskFlag(BaseModel):
    """A flagged risk phrase found in the document."""

    phrase: str
    category: Literal[
        "liability",
        "termination",
        "penalty",
        "confidentiality",
        "indemnity",
        "compliance",
        "financial",
        "other",
    ] = "other"
    context: str = ""
    page: int | None = None
    severity: Literal["low", "medium", "high"] = "medium"


class DocumentIntelligencePayload(BaseModel):
    """Structured intelligence content emitted by the LLM."""

    summary: str = ""
    entities: DocumentEntities = Field(default_factory=DocumentEntities)
    risks: list[RiskFlag] = Field(default_factory=list)
    suggested_questions: list[str] = Field(default_factory=list)
    document_type: str | None = None


class DocumentIntelligenceOut(BaseModel):
    """Wire format for the /documents/{id}/intelligence endpoint."""

    doc_id: str
    filename: str
    status: Literal[
        "pending",
        "processing",
        "ready",
        "failed",
        "not_started",
        "skipped",
    ]
    error_message: str | None = None
    payload: DocumentIntelligencePayload | None = None


class DocumentUpdate(BaseModel):
    filename: str = Field(..., min_length=1, max_length=255)


class UploadResponse(BaseModel):
    doc_id: str
    filename: str
    chunks: int
    status: str


ChatMode = Literal["new", "regenerate", "edit"]


class ChatRequest(BaseModel):
    question: str | None = Field(default=None, max_length=4000)
    conversation_id: str = Field(..., min_length=1, max_length=64)
    mode: ChatMode = "new"

    @model_validator(mode="after")
    def _question_required_for_non_regen(self) -> "ChatRequest":
        if self.mode in ("new", "edit"):
            q = (self.question or "").strip()
            if not q:
                raise ValueError("question is required for this mode.")
        return self


class SourceRef(BaseModel):
    page: int | None = None
    source: str | None = None
    doc_id: str | None = None
    # Cosine similarity of the cited chunk against the question. Present for
    # live answers; absent on citations stored before this field existed.
    similarity: float | None = None


# ---------- Answer endpoint (server-to-server) ----------

class AnswerRequest(BaseModel):
    question: str = Field(..., min_length=1, max_length=4000)
    # Collection id or slug. Ignored when the API key is already bound to a
    # collection — a bound key cannot widen its own scope.
    collection: str | None = Field(default=None, max_length=80)
    # Per-request threshold override, for tuning and evaluation runs.
    min_similarity: float | None = Field(default=None, ge=0.0, le=1.0)


class AnswerResponse(BaseModel):
    """One answer, or an abstention with the number behind it."""

    answer: str | None = None
    abstained: bool = False
    reason: str | None = None
    best_similarity: float | None = None
    threshold: float | None = None
    sources: list[SourceRef] = Field(default_factory=list)
    collection_id: str | None = None
    duration_ms: int | None = None


# ---------- Search endpoint (retrieval only, no generation) ----------

class SearchRequest(BaseModel):
    """Ask which indexed records resemble a piece of text."""

    query: str = Field(..., min_length=1, max_length=8000)
    # Collection id or slug. Ignored when the API key is bound to a collection.
    collection: str | None = Field(default=None, max_length=80)
    limit: int = Field(default=5, ge=1, le=25)
    min_similarity: float | None = Field(default=None, ge=0.0, le=1.0)
    # Return at most one hit per upstream parent (`documents.group_key`).
    # Opt-in, and False by default on purpose: a caller doing duplicate
    # detection wants every near-identical record back — collapsing them
    # would delete its answer. A caller listing prior work wants the opposite.
    dedupe_by_group: bool = False
    # Cap how many hits one customer site (`documents.site_key`) may supply.
    # None == no cap, which keeps every existing caller's results identical.
    # This is not a coarser `dedupe_by_group`: records from one site are
    # genuinely distinct, so merging them would be wrong — but one site holds
    # ~32% of the ticket corpus, and "has anyone else hit this" is not
    # answered by naming the same hospital five times.
    max_per_site: int | None = Field(default=None, ge=1, le=25)


class SearchMatch(BaseModel):
    doc_id: str | None = None
    # The calling system's own key, when the record was indexed with one.
    # This is what a caller resolves against its own database.
    external_id: str | None = None
    # The upstream parent this record is one piece of, when the sync job
    # recorded one ("task:<uuid>"). NULL for records with no parent.
    group_key: str | None = None
    # How many retrieved records this hit stands for, itself included. Set
    # only when `dedupe_by_group` was requested; > 1 means siblings were
    # suppressed and the caller can offer them rather than drop them silently.
    group_size: int | None = None
    # The customer site this record came from, when the sync recorded one.
    site_key: str | None = None
    # How many retrieved records from this site this hit stands for, itself
    # included. Set only when `max_per_site` was requested.
    site_size: int | None = None
    source: str | None = None
    page: int | None = None
    similarity: float
    snippet: str | None = None


class SearchResponse(BaseModel):
    """Ranked matches, or an empty list with the score that fell short.

    There is deliberately no `answer` field: this endpoint makes no LLM call,
    so nothing indexed is sent to a third party, and the reply is a ranking
    rather than prose.
    """

    matches: list[SearchMatch] = Field(default_factory=list)
    best_similarity: float | None = None
    threshold: float | None = None
    below_threshold: bool = False
    candidates: int = 0
    # Records withheld because a better-scoring sibling from the same upstream
    # parent was already returned. Always 0 unless `dedupe_by_group` was set.
    collapsed: int = 0
    # Records withheld because their site had already supplied its allowance.
    # Always 0 unless `max_per_site` was set. Separate from `collapsed`: a
    # folded repeat adds nothing a reader wanted, a capped site does.
    site_collapsed: int = 0
    collection_id: str | None = None
    duration_ms: int | None = None
    # The audit-log id for this search. Returned so a caller can attach a
    # verdict to the exact search that produced a hit (`POST /api/feedback`).
    # Nullable because the log write is fire-and-forget and must never be a
    # precondition for answering.
    query_id: str | None = None


# ---------- Retrieval feedback (labels for floor calibration) ----------

class FeedbackRequest(BaseModel):
    """Record whether one returned hit was actually useful.

    The floor exists to separate useful hits from useless ones, and measured on
    30 Oct 2026 it does not: on the ticket corpus both sit in 0.703–0.810.
    Fixing that needs labels, because "useful to the person who asked" is not a
    property of the corpus — it is a judgement. This is where one is recorded.
    """

    # Collection id or slug — must be one the caller may read.
    collection: str = Field(..., min_length=1, max_length=80)
    # The question as asked. Hashed the same way the query log hashes it, so
    # the same question asked twice accumulates evidence on one pair.
    query: str = Field(..., min_length=1, max_length=8000)
    # The judged record's key in the system of record.
    external_id: str = Field(..., min_length=1, max_length=120)
    # The score the record had when it was judged. Stored on the row rather
    # than looked up later: re-indexing moves scores, and a label that drifted
    # onto a different number would corrupt the calibration silently.
    similarity: float = Field(..., ge=0.0, le=1.0)
    verdict: str = Field(..., pattern="^(useful|not_useful)$")
    threshold: float | None = Field(default=None, ge=0.0, le=1.0)
    rank: int | None = Field(default=None, ge=1, le=100)
    query_id: str | None = Field(default=None, max_length=32)


class FeedbackOut(BaseModel):
    external_id: str
    verdict: str
    # Labels recorded against this collection so far, by anyone. Surfaced so
    # the page can say how far the calibration set is from being usable
    # instead of implying one vote settled anything.
    labels_for_collection: int = 0


# ---------- Public demo (fixed synthetic corpus, no credentials) ----------

class DemoSearchRequest(BaseModel):
    """A query against the public demo corpus."""

    query: str = Field(..., min_length=1, max_length=2000)
    limit: int = Field(default=5, ge=1, le=10)


class DemoSearchResponse(BaseModel):
    """Ranked demo matches, or the score that fell short of the threshold.

    Deliberately omits `collection_id`: the demo reads one fixed corpus, and
    an unauthenticated caller has no business learning internal identifiers.
    """

    matches: list[SearchMatch] = Field(default_factory=list)
    best_similarity: float | None = None
    threshold: float | None = None
    below_threshold: bool = False
    candidates: int = 0
    duration_ms: int | None = None


class DemoInfoResponse(BaseModel):
    """Whether a demo corpus is configured, and what is in it."""

    enabled: bool = False
    name: str | None = None
    description: str | None = None
    record_count: int = 0
    chunk_count: int = 0
    threshold: float | None = None
    embedding_model: str | None = None
    embedding_dimensions: int | None = None


class MessageOut(BaseModel):
    id: str
    role: Literal["user", "ai"]
    content: str
    is_error: bool = False
    sources: list[SourceRef] | None = None
    token_count: int | None = None
    duration_ms: int | None = None
    created_at: datetime

    model_config = {"from_attributes": True}


class ConversationOut(BaseModel):
    id: str
    title: str
    doc_id: str | None = None
    doc_filename: str | None = None
    search_all: bool
    message_count: int
    created_at: datetime
    updated_at: datetime

    model_config = {"from_attributes": True}


class ConversationDetail(ConversationOut):
    messages: list[MessageOut] = Field(default_factory=list)


class ConversationCreate(BaseModel):
    doc_id: str | None = None
    search_all: bool = False

    @model_validator(mode="after")
    def _exactly_one_scope(self) -> "ConversationCreate":
        has_doc = bool(self.doc_id)
        if has_doc == self.search_all:
            raise ValueError(
                "Provide exactly one of doc_id or search_all=true."
            )
        return self


class ConversationUpdate(BaseModel):
    title: str = Field(..., min_length=1, max_length=200)


class StatsOut(BaseModel):
    documents: int
    chunks: int
    bytes: int
    tier: str
    requests_used: int
    request_limit: int
    document_limit: int
    storage_limit_bytes: int
    max_upload_bytes: int
    quota_reset_at: datetime | None = None


class ShareCreate(BaseModel):
    question: str = Field(..., min_length=1, max_length=4000)
    answer: str = Field(..., min_length=1)
    sources: list[SourceRef] = Field(default_factory=list)
    ttl_hours: int | None = Field(default=None, ge=1, le=24 * 30)


class ShareOut(BaseModel):
    id: str


class SharedAnswerPublic(BaseModel):
    id: str
    question: str
    answer: str
    sources: list[SourceRef]
    created_at: datetime

    model_config = {"from_attributes": True}


class ShareListItem(BaseModel):
    id: str
    question: str
    created_at: datetime
    expires_at: datetime | None = None
    revoked_at: datetime | None = None

    model_config = {"from_attributes": True}


# ---------- Executive brief (shareable) ----------


class BriefGenerateRequest(BaseModel):
    conversation_id: str = Field(..., min_length=1, max_length=64)


class ExecutiveBriefSections(BaseModel):
    """Structured brief content from the LLM (validated where possible)."""

    title: str = Field(default="Executive brief", max_length=300)
    summary: str = ""
    key_decisions: list[str] = Field(default_factory=list)
    risks_and_blockers: list[str] = Field(default_factory=list)
    deadlines_and_action_items: list[str] = Field(default_factory=list)
    open_questions: list[str] = Field(default_factory=list)
    key_takeaways: list[str] = Field(default_factory=list)


class BriefOut(BaseModel):
    id: str
    title: str
    conversation_id: str | None = None
    payload: dict
    created_at: datetime

    model_config = {"from_attributes": True}


class BriefPublic(BaseModel):
    """Public share view — same payload shape as stored."""
    id: str
    title: str
    payload: dict
    sources: list[SourceRef] = Field(default_factory=list)
    created_at: datetime


# ---------- API Keys ----------

class ApiKeyCreate(BaseModel):
    name: str = Field(..., min_length=1, max_length=100)
    # Bind the key to a collection. A bound key can retrieve only that
    # collection — not the owner's private documents.
    collection_id: str | None = Field(default=None, max_length=32)


class ApiKeyCreateResponse(BaseModel):
    id: uuid.UUID
    key: str
    name: str
    collection_id: str | None = None
    created_at: datetime


class ApiKeyListItem(BaseModel):
    id: uuid.UUID
    name: str
    key_prefix: str
    collection_id: str | None = None
    last_used_at: datetime | None = None
    is_active: bool
    created_at: datetime

    model_config = {"from_attributes": True}


# ---------- Collections ----------

class CollectionCreate(BaseModel):
    name: str = Field(..., min_length=1, max_length=200)
    slug: str = Field(..., min_length=2, max_length=80, pattern=r"^[a-z0-9][a-z0-9-]*$")
    description: str | None = Field(default=None, max_length=2000)
    # Per-collection abstain threshold. None == deployment default.
    min_similarity: float | None = Field(default=None, ge=0.0, le=1.0)


class CollectionUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=200)
    description: str | None = Field(default=None, max_length=2000)
    min_similarity: float | None = Field(default=None, ge=0.0, le=1.0)


class CollectionOut(BaseModel):
    id: str
    slug: str
    name: str
    description: str | None = None
    min_similarity: float | None = None
    created_at: datetime
    document_count: int = 0
    chunk_count: int = 0
    # 'owner' or 'member'. A member may search the corpus and nothing else, so
    # the picker can say which corpora are shared with the signed-in person and
    # the UI can hide the owner-only controls rather than offer a 404.
    role: str = "owner"
    # Read grants on this collection, pending ones included. Owner-only;
    # None when the caller is a member, because who else can read a corpus is
    # the owner's business.
    member_count: int | None = None

    model_config = {"from_attributes": True}


class CollectionMemberCreate(BaseModel):
    """Grant read access on a collection to an email address."""

    email: str = Field(..., min_length=3, max_length=320)
    permission: str = Field(default="read", pattern="^(read)$")


class CollectionMemberOut(BaseModel):
    id: str
    email: str
    permission: str
    created_at: datetime
    # Whether the invitation has been connected to an account yet.
    claimed: bool = False
    # What the invitee can actually do right now, one of:
    #   active      verified account — they can search
    #   unverified  account exists but cannot pass the search endpoint's
    #               verification check, so the grant is not yet usable
    #   no_account  nobody has registered that address
    # Surfaced rather than inferred: on a deployment with no outbound mail the
    # owner is the only person who can unblock the last two, and a grant that
    # silently cannot be used looks exactly like a working one.
    account_status: str = "no_account"

    model_config = {"from_attributes": True}


class CollectionAssign(BaseModel):
    """Move a document into this collection, or out of any collection."""

    document_id: str = Field(..., min_length=1, max_length=32)


class GapOut(BaseModel):
    """One question the corpus could not answer.

    `best_ever` is the diagnostic: near the threshold means the material is
    probably there and retrieves badly; far below means it was never written.
    """

    question: str
    asks: int
    best_ever: float | None = None
    threshold: float | None = None
    last_asked: datetime

    model_config = {"from_attributes": True}


# ---------- Admin ----------

class AdminStatsOut(BaseModel):
    daily_active_users: int
    total_users: int
    total_documents: int
    total_requests_today: int
    total_storage_bytes: int


class UserListItem(BaseModel):
    id: uuid.UUID
    email: str
    is_active: bool
    is_superuser: bool
    created_at: datetime
    request_count: int
    monthly_requests: int
    document_count: int
    storage_bytes: int
    subscription_tier: str
    subscription_status: str
    subscription_end: datetime | None = None

    model_config = {"from_attributes": True}


class PaginatedUsersOut(BaseModel):
    users: list[UserListItem]
    total: int
    page: int
    pages: int


class DocumentOutSimple(BaseModel):
    id: str
    filename: str
    chunks: int
    status: str
    error_message: str | None = None
    page_count: int | None = None
    char_count: int | None = None
    created_at: datetime

    model_config = {"from_attributes": True}


class ActivityItem(BaseModel):
    id: int
    action_type: str
    details: dict | None = None
    created_at: datetime

    model_config = {"from_attributes": True}


class UserDetailOut(UserListItem):
    documents: list[DocumentOutSimple] = Field(default_factory=list)
    recent_activity: list[ActivityItem] = Field(default_factory=list)


class AdminFailedDocumentOut(BaseModel):
    id: str
    user_id: uuid.UUID
    user_email: str | None = None
    filename: str
    status: str
    error_message: str | None = None
    page_count: int | None = None
    char_count: int | None = None
    total_chunks: int | None = None
    created_at: datetime


class AdminUserUpdate(BaseModel):
    is_active: bool | None = None
    is_superuser: bool | None = None
    subscription_tier: Literal["free", "pro"] | None = None
    subscription_status: str | None = Field(default=None, max_length=30)


# ---------- Billing ----------

class BillingStatus(BaseModel):
    tier: str
    subscription_status: str
    subscription_end: datetime | None = None
    cancel_at_period_end: bool = False


class CheckoutUrl(BaseModel):
    url: str


class PortalUrl(BaseModel):
    url: str


class BillingConfirmRequest(BaseModel):
    """Confirm Pro upgrade using a Razorpay payment id from the checkout redirect."""

    razorpay_payment_id: str = Field(..., min_length=3, max_length=128)


class BillingPaymentOut(BaseModel):
    id: str
    provider: str
    payment_link_id: str | None = None
    payment_id: str | None = None
    status: str
    amount: int
    currency: str
    period_start: datetime | None = None
    period_end: datetime | None = None
    created_at: datetime
    updated_at: datetime

    model_config = {"from_attributes": True}


class AccountDeleteRequest(BaseModel):
    confirmation: str = Field(..., min_length=1, max_length=64)
