"""Alembic environment for AI Document Search.

Runs migrations with the same async PostgreSQL driver the app uses, resolving
the database URL from the `DATABASE_URL` env var.
"""

from __future__ import annotations

import asyncio
import os
from logging.config import fileConfig

from alembic import context
from sqlalchemy import pool
from sqlalchemy.engine import Connection
from sqlalchemy.ext.asyncio import create_async_engine

from app.db import Base
from app import models_db  # noqa: F401  (register mappers)

config = context.config

if config.config_file_name is not None:
    # disable_existing_loggers defaults to True, which silently switches off
    # every logger created before this point. Migrations also run in-process
    # from the FastAPI lifespan (app.migrations.run_migrations), so the default
    # kills uvicorn's error/access loggers and the app's own logger for the
    # entire life of the server: the service starts fine and then never logs
    # another line. Keep existing loggers alive.
    fileConfig(config.config_file_name, disable_existing_loggers=False)


def _get_url() -> str:
    # Must come from the environment — do not hardcode credentials (secret scanners).
    url = os.getenv("DATABASE_URL", "").strip()
    if not url:
        raise RuntimeError(
            "DATABASE_URL is not set. Export it or run via docker compose "
            "(which injects it for the backend/worker containers)."
        )
    # Alembic autogenerate/online uses whatever driver we hand it; asyncpg is
    # fine for the async runner path below.
    return url


target_metadata = Base.metadata


def run_migrations_offline() -> None:
    """Emit SQL to stdout without connecting to a database."""
    context.configure(
        url=_get_url(),
        target_metadata=target_metadata,
        literal_binds=True,
        dialect_opts={"paramstyle": "named"},
    )
    with context.begin_transaction():
        context.run_migrations()


def _do_run_migrations(connection: Connection) -> None:
    context.configure(connection=connection, target_metadata=target_metadata)
    with context.begin_transaction():
        context.run_migrations()


async def _run_async_migrations() -> None:
    connectable = create_async_engine(_get_url(), poolclass=pool.NullPool)
    async with connectable.connect() as connection:
        await connection.run_sync(_do_run_migrations)
    await connectable.dispose()


def run_migrations_online() -> None:
    asyncio.run(_run_async_migrations())


if context.is_offline_mode():
    run_migrations_offline()
else:
    run_migrations_online()
