"""Add Stripe billing fields to users table.

Revision ID: 0006_stripe_billing
Revises: 0005_admin_tables
Create Date: 2026-04-25
"""
from __future__ import annotations

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "0006_stripe_billing"
down_revision: Union[str, None] = "0005_admin_tables"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column(
        "users",
        sa.Column("stripe_customer_id", sa.String(length=64), nullable=True),
    )
    op.add_column(
        "users",
        sa.Column(
            "subscription_status",
            sa.String(length=20),
            nullable=False,
            server_default="'inactive'",
        ),
    )
    op.add_column(
        "users",
        sa.Column("subscription_end", sa.DateTime(timezone=True), nullable=True),
    )


def downgrade() -> None:
    op.drop_column("users", "subscription_end")
    op.drop_column("users", "subscription_status")
    op.drop_column("users", "stripe_customer_id")