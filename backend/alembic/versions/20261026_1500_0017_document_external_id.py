"""documents.external_id — the calling system's own key for a record

Revision ID: 0017_document_external_id
Revises: 0016_collections
Create Date: 2026-10-26

Why
---
A document indexed by a sync job belongs to a record that already has an
identity in the system of record: a ticket id, a KB article slug, an SOP
number. Without somewhere to keep it, retrieval can only answer with its own
opaque `documents.id`, which the caller has never seen and cannot resolve.

That matters for more than convenience. The correct division of labour for an
embedded search feature is: **the index supplies the ranking, the system of
record supplies the content and applies its own permissions.** The caller
sends a query, gets back its own ids in relevance order, and hydrates them
through its existing authorisation path — so a ranking can never widen what a
user is allowed to see. That is only possible if the ids come back out.

Unique per collection, not globally: two collections may legitimately index
the same upstream record, and a partial index keeps the pre-existing
collection-less documents (NULL collection_id) out of the constraint.
"""
from alembic import op
import sqlalchemy as sa

revision = "0017_document_external_id"
down_revision = "0016_collections"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "documents",
        sa.Column("external_id", sa.String(length=255), nullable=True),
    )
    op.create_index(
        "ix_documents_external_id", "documents", ["external_id"], unique=False
    )
    op.execute(
        """
        CREATE UNIQUE INDEX uq_documents_collection_external
            ON documents (collection_id, external_id)
         WHERE collection_id IS NOT NULL AND external_id IS NOT NULL
        """
    )


def downgrade() -> None:
    op.execute("DROP INDEX IF EXISTS uq_documents_collection_external")
    op.drop_index("ix_documents_external_id", table_name="documents")
    op.drop_column("documents", "external_id")
