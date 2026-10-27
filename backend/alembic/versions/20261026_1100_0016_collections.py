"""Collections: a corpus that belongs to a collection, not to one person.

Why this exists
---------------
Before this migration every row in `documents` / `chunks` was keyed on
`user_id` only, and retrieval filtered on `c.user_id = :user_id`. That makes
the product structurally single-user: the only possible use is "I upload, I
ask". A collection is a named corpus that can be:

  * owned by a service account rather than a human,
  * queried server-to-server through an API key bound to it,
  * kept as a hard boundary — a key bound to collection X can never retrieve
    a chunk outside X, regardless of who owns the document.

`collection_id` is nullable everywhere so existing per-user documents keep
working untouched: NULL collection == legacy owner-scoped document.

`chunks.collection_id` is denormalised from `documents.collection_id` on
purpose — exactly like `chunks.user_id` already is — so the retrieval filter
stays a single indexed predicate with no join.

Revision ID: 0016_collections
Revises: 0015_chunks_hnsw_index
"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import UUID as PG_UUID

revision: str = "0016_collections"
down_revision: Union[str, None] = "0015_chunks_hnsw_index"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        "collections",
        sa.Column("id", sa.String(32), primary_key=True),
        sa.Column(
            "owner_user_id",
            PG_UUID(as_uuid=True),
            sa.ForeignKey("users.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("slug", sa.String(80), nullable=False),
        sa.Column("name", sa.String(200), nullable=False),
        sa.Column("description", sa.Text(), nullable=True),
        # Abstain threshold override. NULL == use the deployment default
        # (MIN_SIMILARITY). Per-collection because the right threshold depends
        # on the corpus, and it has to be tunable without a redeploy.
        sa.Column("min_similarity", sa.Float(), nullable=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.func.now(),
            nullable=False,
        ),
    )
    op.create_index("ix_collections_owner_user_id", "collections", ["owner_user_id"])
    # Slugs are the public handle used in API calls, so they must be globally
    # unique rather than unique-per-owner.
    op.create_index("ux_collections_slug", "collections", ["slug"], unique=True)

    op.add_column(
        "documents",
        sa.Column(
            "collection_id",
            sa.String(32),
            sa.ForeignKey("collections.id", ondelete="SET NULL"),
            nullable=True,
        ),
    )
    op.create_index("ix_documents_collection_id", "documents", ["collection_id"])

    op.add_column(
        "chunks",
        sa.Column(
            "collection_id",
            sa.String(32),
            sa.ForeignKey("collections.id", ondelete="SET NULL"),
            nullable=True,
        ),
    )
    op.create_index("ix_chunks_collection_id", "chunks", ["collection_id"])

    op.add_column(
        "api_keys",
        sa.Column(
            "collection_id",
            sa.String(32),
            sa.ForeignKey("collections.id", ondelete="SET NULL"),
            nullable=True,
        ),
    )
    op.create_index("ix_api_keys_collection_id", "api_keys", ["collection_id"])


def downgrade() -> None:
    op.drop_index("ix_api_keys_collection_id", table_name="api_keys")
    op.drop_column("api_keys", "collection_id")
    op.drop_index("ix_chunks_collection_id", table_name="chunks")
    op.drop_column("chunks", "collection_id")
    op.drop_index("ix_documents_collection_id", table_name="documents")
    op.drop_column("documents", "collection_id")
    op.drop_index("ux_collections_slug", table_name="collections")
    op.drop_index("ix_collections_owner_user_id", table_name="collections")
    op.drop_table("collections")
