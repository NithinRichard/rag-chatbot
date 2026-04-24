"""Add usage tracking and quota fields to users table.

Revision ID: 0004_usage_and_quotas
Revises: 0003_api_keys
Create Date: 2026-04-25
"""
from __future__ import annotations

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "0004_usage_and_quotas"
down_revision: Union[str, None] = "0003_api_keys"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column(
        "users",
        sa.Column("request_count", sa.Integer(), nullable=False, server_default="0"),
    )
    op.add_column(
        "users",
        sa.Column("monthly_requests", sa.Integer(), nullable=False, server_default="0"),
    )
    op.add_column(
        "users",
        sa.Column("storage_bytes", sa.BigInteger(), nullable=False, server_default="0"),
    )
    op.add_column(
        "users",
        sa.Column("document_count", sa.Integer(), nullable=False, server_default="0"),
    )
    op.add_column(
        "users",
        sa.Column(
            "subscription_tier", sa.String(length=20), nullable=False, server_default="'free'"
        ),
    )
    op.add_column(
        "users",
        sa.Column("quota_reset_at", sa.DateTime(timezone=True), nullable=True),
    )


def downgrade() -> None:
    op.drop_column("users", "quota_reset_at")
    op.drop_column("users", "subscription_tier")
    op.drop_column("users", "document_count")
    op.drop_column("users", "storage_bytes")
    op.drop_column("users", "monthly_requests")
    op.drop_column("users", "request_count")