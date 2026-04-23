"""Alembic bootstrap.

- On a fresh database (no tables at all): run ``upgrade head`` to create schema.
- On a legacy database (tables created by a previous ``Base.metadata.create_all``
  but no ``alembic_version`` row): ``stamp head`` so future migrations apply
  cleanly without trying to re-create existing tables.
- Otherwise: run ``upgrade head`` as usual.
"""

from __future__ import annotations

import asyncio
import logging
from pathlib import Path

from alembic import command
from alembic.config import Config
from sqlalchemy import inspect, text

from .db import engine

logger = logging.getLogger(__name__)


def _alembic_config() -> Config:
    ini_path = Path(__file__).resolve().parent.parent / "alembic.ini"
    cfg = Config(str(ini_path))
    cfg.set_main_option(
        "script_location",
        str(ini_path.parent / "alembic"),
    )
    return cfg


async def _has_table(conn, name: str) -> bool:
    return await conn.run_sync(
        lambda sync_conn: inspect(sync_conn).has_table(name)
    )


async def run_migrations() -> None:
    """Apply pending migrations (or stamp a pre-migration legacy DB)."""
    cfg = _alembic_config()

    async with engine.connect() as conn:
        has_alembic = await _has_table(conn, "alembic_version")
        has_users = await _has_table(conn, "users")

    # Alembic is synchronous and its env.py spins up its own asyncio loop via
    # ``asyncio.run``. Running it on the lifespan loop would raise
    # ``RuntimeError: asyncio.run() cannot be called from a running event loop``
    # (and silently strand a coroutine). Dispatch to a worker thread.
    if has_users and not has_alembic:
        logger.info(
            "Legacy schema detected (users exists, alembic_version missing). "
            "Stamping DB at head to adopt Alembic migrations."
        )
        await asyncio.to_thread(command.stamp, cfg, "head")
        return

    logger.info("Running Alembic upgrade head")
    await asyncio.to_thread(command.upgrade, cfg, "head")

    # Best-effort sanity check
    async with engine.connect() as conn:
        version = (
            await conn.execute(text("SELECT version_num FROM alembic_version"))
        ).scalar_one_or_none()
    logger.info("Alembic bootstrap complete (version=%s)", version)
