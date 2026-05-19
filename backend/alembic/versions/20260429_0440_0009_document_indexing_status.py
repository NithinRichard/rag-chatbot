"""Add document indexing status fields.

Revision ID: 0009_document_indexing_status
Revises: 0008_billing_payments
Create Date: 2026-04-29
"""
from __future__ import annotations

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "0009_document_indexing_status"
down_revision: Union[str, None] = "0008_billing_payments"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column(
        "documents",
        sa.Column("status", sa.String(length=20), nullable=False, server_default="ready"),
    )
    op.add_column("documents", sa.Column("error_message", sa.Text(), nullable=True))
    op.add_column("documents", sa.Column("page_count", sa.Integer(), nullable=True))
    op.add_column("documents", sa.Column("char_count", sa.Integer(), nullable=True))
    op.add_column(
        "documents",
        sa.Column("indexed_chunks", sa.Integer(), nullable=False, server_default="0"),
    )
    op.add_column("documents", sa.Column("total_chunks", sa.Integer(), nullable=True))
    op.execute("UPDATE documents SET indexed_chunks = chunks, total_chunks = chunks")


def downgrade() -> None:
    op.drop_column("documents", "total_chunks")
    op.drop_column("documents", "indexed_chunks")
    op.drop_column("documents", "char_count")
    op.drop_column("documents", "page_count")
    op.drop_column("documents", "error_message")
    op.drop_column("documents", "status")
