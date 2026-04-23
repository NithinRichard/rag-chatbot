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
    created_at: datetime

    model_config = {"from_attributes": True}


class DocumentUpdate(BaseModel):
    filename: str = Field(..., min_length=1, max_length=255)


class UploadResponse(BaseModel):
    doc_id: str
    filename: str
    chunks: int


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


class ShareCreate(BaseModel):
    question: str = Field(..., min_length=1, max_length=4000)
    answer: str = Field(..., min_length=1)
    sources: list[SourceRef] = Field(default_factory=list)


class ShareOut(BaseModel):
    id: str


class SharedAnswerPublic(BaseModel):
    id: str
    question: str
    answer: str
    sources: list[SourceRef]
    created_at: datetime

    model_config = {"from_attributes": True}
