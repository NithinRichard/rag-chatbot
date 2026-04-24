"""Add admin_stats and user_activities tables.

Revision ID: 0005_admin_tables
Revises: 0004_usage_and_quotas
Create Date: 2026-04-25
"""
from __future__ import annotations

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op
from fastapi_users_db_sqlalchemy.generics import GUID

revision: str = "0005_admin_tables"
down_revision: Union[str, None] = "0004_usage_and_quotas"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        "admin_stats",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("date", sa.Date(), unique=True, nullable=False),
        sa.Column("daily_active_users", sa.Integer(), default=0),
        sa.Column("total_requests", sa.Integer(), default=0),
        sa.Column("total_documents", sa.Integer(), default=0),
        sa.Column("total_storage_bytes", sa.BigInteger(), default=0),
    )

    op.create_table(
        "user_activities",
        sa.Column("id", sa.Integer(), primary_key=True, autoincrement=True),
        sa.Column("user_id", GUID(), nullable=False),
        sa.Column("action_type", sa.String(length=50), nullable=False),
        sa.Column("details", sa.JSON(), nullable=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.func.now(),
        ),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="CASCADE"),
    )
    op.create_index("ix_user_activities_user_id", "user_activities", ["user_id"])


def downgrade() -> None:
    op.drop_index("ix_user_activities_user_id", table_name="user_activities")
    op.drop_table("user_activities")
    op.drop_table("admin_stats")