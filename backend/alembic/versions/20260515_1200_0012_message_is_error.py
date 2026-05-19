"""Add is_error flag on chat messages for RAG/LLM error replies.

Revision ID: 0012_message_is_error
Revises: 0011_pgvector_chunks
Create Date: 2026-05-15 12:00:00.000000
"""

from __future__ import annotations

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "0012_message_is_error"
down_revision: Union[str, None] = "0011_pgvector_chunks"
branch_labels: Union[Sequence[str], None] = None
depends_on: Union[Sequence[str], None] = None


def upgrade() -> None:
    op.add_column(
        "messages",
        sa.Column(
            "is_error",
            sa.Boolean(),
            nullable=False,
            server_default=sa.text("false"),
        ),
    )
    op.alter_column("messages", "is_error", server_default=None)


def downgrade() -> None:
    op.drop_column("messages", "is_error")
