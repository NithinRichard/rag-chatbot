"""Add pgvector extension and chunks table for vector storage.

Revision ID: 0011_pgvector_chunks
Revises: 0010_user_created_at
Create Date: 2026-05-06 06:00:00.000000
"""
from __future__ import annotations

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import UUID as PG_UUID

try:
    from pgvector.sqlalchemy import Vector
except ImportError:
    # Fallback for migrations - we'll handle this in the upgrade function
    Vector = None

# revision identifiers, used by Alembic.
revision: str = "0011_pgvector_chunks"
down_revision: Union[str, None] = "0010_user_created_at"
branch_labels: Union[Sequence[str], None] = None
depends_on: Union[Sequence[str], None] = None


def upgrade() -> None:
    # Create pgvector extension
    op.execute("CREATE EXTENSION IF NOT EXISTS vector")

    # Create chunks table for vector storage
    # Use raw SQL for the vector column to avoid import issues in migrations
    op.create_table(
        "chunks",
        sa.Column("id", PG_UUID(as_uuid=True), nullable=False),
        sa.Column("document_id", sa.String(length=32), nullable=False),
        sa.Column("user_id", PG_UUID(as_uuid=True), nullable=False),
        sa.Column("text", sa.Text(), nullable=False),
        sa.Column("page_num", sa.Integer(), nullable=False),
        sa.Column("chunk_index", sa.Integer(), nullable=False),
        sa.Column("embedding", sa.VARCHAR(384), nullable=False),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.func.now(),
        ),
        sa.ForeignKeyConstraint(["document_id"], ["documents.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
    )

    # Alter the embedding column to use the vector type
    # We do this after table creation to avoid import issues
    op.execute("ALTER TABLE chunks ALTER COLUMN embedding TYPE VECTOR(384) USING embedding::vector")

    # Create indexes for efficient querying
    op.create_index("ix_chunks_user_id", "chunks", ["user_id"])
    op.create_index("ix_chunks_document_id", "chunks", ["document_id"])
    op.create_index(
        "ix_chunks_embedding",
        "chunks",
        ["embedding"],
        postgresql_using="ivfflat",
        postgresql_with={"lists": 100},
        postgresql_ops={"embedding": "vector_cosine_ops"},
    )


def downgrade() -> None:
    # Drop indexes
    op.drop_index("ix_chunks_embedding", table_name="chunks")
    op.drop_index("ix_chunks_document_id", table_name="chunks")
    op.drop_index("ix_chunks_user_id", table_name="chunks")

    # Alter the embedding column back to VARCHAR before dropping table
    op.execute("ALTER TABLE chunks ALTER COLUMN embedding TYPE VARCHAR(384) USING embedding::varchar")

    # Drop chunks table
    op.drop_table("chunks")

    # Drop pgvector extension
    op.execute("DROP EXTENSION IF EXISTS vector")