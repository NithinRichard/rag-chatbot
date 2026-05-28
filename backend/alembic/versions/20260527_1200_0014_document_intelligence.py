"""Add document intelligence columns.

Revision ID: 0014_document_intelligence
Revises: 0013_fts_index
Create Date: 2026-05-27 12:00:00.000000
"""

from __future__ import annotations

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "0014_document_intelligence"
down_revision: Union[str, None] = "0013_fts_index"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column(
        "documents",
        sa.Column(
            "intelligence_status",
            sa.String(length=20),
            nullable=False,
            server_default="pending",
        ),
    )
    op.add_column(
        "documents",
        sa.Column("intelligence", sa.JSON(), nullable=True),
    )
    op.add_column(
        "documents",
        sa.Column("intelligence_error", sa.Text(), nullable=True),
    )
    op.execute(
        "UPDATE documents SET intelligence_status = 'not_started' "
        "WHERE status = 'ready'"
    )


def downgrade() -> None:
    op.drop_column("documents", "intelligence_error")
    op.drop_column("documents", "intelligence")
    op.drop_column("documents", "intelligence_status")
