from __future__ import annotations

import os
from typing import AsyncGenerator

from sqlalchemy import create_engine
from sqlalchemy.ext.asyncio import (
    AsyncSession,
    async_sessionmaker,
    create_async_engine,
)
from sqlalchemy.orm import DeclarativeBase, sessionmaker

# Never embed user:password@ in source — GitHub secret scanning flags it.
# Compose injects DATABASE_URL for containers; host runs use backend/.env.
DATABASE_URL = os.getenv("DATABASE_URL", "").strip()
if not DATABASE_URL:
    raise RuntimeError(
        "DATABASE_URL is not set. Copy backend/.env.example to backend/.env "
        "(or rely on docker compose, which injects it)."
    )

# Derive async URL (asyncpg) and sync URL (psycopg2) from whatever driver
# is specified in DATABASE_URL — works regardless of which driver was set.
def _make_async_url(url: str) -> str:
    url = url.replace("postgresql+psycopg2://", "postgresql+asyncpg://")
    url = url.replace("postgresql://", "postgresql+asyncpg://")
    return url

def _make_sync_url(url: str) -> str:
    url = url.replace("postgresql+asyncpg://", "postgresql+psycopg2://")
    url = url.replace("postgresql://", "postgresql+psycopg2://")
    return url

ASYNC_DATABASE_URL = _make_async_url(DATABASE_URL)
SYNC_DATABASE_URL = _make_sync_url(DATABASE_URL)

# Async engine — used by FastAPI (backend service)
async_engine = create_async_engine(ASYNC_DATABASE_URL, echo=False, pool_pre_ping=True)
# Backwards-compatible alias used by migrations bootstrap
engine = async_engine
AsyncSessionLocal = async_sessionmaker(
    async_engine,
    expire_on_commit=False,
    class_=AsyncSession,
)

# Sync engine — used by RQ worker (process_pdf runs in a thread)
sync_engine = create_engine(SYNC_DATABASE_URL, echo=False, pool_pre_ping=True)
SyncSessionLocal = sessionmaker(
    sync_engine,
    expire_on_commit=False,
)


class Base(DeclarativeBase):
    pass


async def get_async_session() -> AsyncGenerator[AsyncSession, None]:
    async with AsyncSessionLocal() as session:
        yield session