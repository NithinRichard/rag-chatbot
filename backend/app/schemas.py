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


class ApiKeyCreateResponse(BaseModel):
    id: uuid.UUID
    key: str
    name: str
    created_at: datetime


class ApiKeyListItem(BaseModel):
    id: uuid.UUID
    name: str
    key_prefix: str
    last_used_at: datetime | None = None
    is_active: bool
    created_at: datetime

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
