"""Add created_at to users.

Revision ID: 0010_user_created_at
Revises: 0009_document_indexing_status
Create Date: 2026-04-29 05:20:00.000000
"""

from __future__ import annotations

from alembic import op
import sqlalchemy as sa


revision = "0010_user_created_at"
down_revision = "0009_document_indexing_status"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "users",
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
    )


def downgrade() -> None:
    op.drop_column("users", "created_at")
