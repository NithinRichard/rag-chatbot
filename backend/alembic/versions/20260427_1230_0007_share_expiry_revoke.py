"""Add share expiry and revoke timestamps.

Revision ID: 0007_share_expiry_revoke
Revises: 0006_stripe_billing
Create Date: 2026-04-27
"""
from __future__ import annotations

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "0007_share_expiry_revoke"
down_revision: Union[str, None] = "0006_stripe_billing"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column(
        "shared_answers",
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=True),
    )
    op.add_column(
        "shared_answers",
        sa.Column("revoked_at", sa.DateTime(timezone=True), nullable=True),
    )


def downgrade() -> None:
    op.drop_column("shared_answers", "revoked_at")
    op.drop_column("shared_answers", "expires_at")
