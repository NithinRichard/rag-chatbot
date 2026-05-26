"""Add FTS index on chunks table.

Revision ID: 0013_fts_index
Revises: 0012_message_is_error
Create Date: 2026-05-26 11:00:00.000000
"""

from __future__ import annotations

from typing import Sequence, Union

from alembic import op

revision: str = "0013_fts_index"
down_revision: Union[str, None] = "0012_message_is_error"
branch_labels: Union[Sequence[str], None] = None
depends_on: Union[Sequence[str], None] = None


def upgrade() -> None:
    op.execute("CREATE INDEX ix_chunks_text_fts ON chunks USING gin(to_tsvector('english', text))")


def downgrade() -> None:
    op.execute("DROP INDEX ix_chunks_text_fts")
