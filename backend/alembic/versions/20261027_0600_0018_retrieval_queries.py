"""retrieval_queries — the audit trail and the knowledge-gap register

Revision ID: 0018_retrieval_queries
Revises: 0017_document_external_id
Create Date: 2026-10-27

Why
---
Two needs turn out to be one table.

**Audit.** Until now nothing recorded that a retrieval happened. For a corpus
built out of another system's content that is not acceptable: when someone asks
"who could have seen this text", the honest answer was "no idea". The row
records who asked, under which key, in which collection, what scores came back
and which records were returned — enough to reconstruct an exposure without
storing a second copy of the content itself.

**Knowledge gaps.** Every refusal already carries the number that caused it
(`best_similarity` against `threshold`). Persisting refusals turns them into a
ranked list of questions the corpus cannot answer — which is a far better guide
to what to document next than asking people what they think is missing. Same
columns, no extra machinery.

Deliberate omissions
--------------------
* **No answer text and no chunk text.** Only `top_external_ids`, which are
  keys into the system of record. The log must not become a third copy of the
  source material, and a log that quotes retrieved content re-leaks whatever
  the retrieval exposed.
* **`query_text` is kept**, because a gap register with the question removed is
  useless. It is capped, and it is the user's own words — not corpus content.
* `query_hash` is stored so repeat questions group without a function index on
  a 2 KB column.

Logging must never be able to fail a user's request: every write is best-effort
in `app/query_log.py`, and a failure is swallowed after a warning.
"""
from alembic import op
import sqlalchemy as sa

revision = "0018_retrieval_queries"
down_revision = "0017_document_external_id"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "retrieval_queries",
        sa.Column("id", sa.String(length=32), primary_key=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.text("now()"),
        ),
        # 'search' | 'answer' | 'chat' | 'demo_search'
        sa.Column("endpoint", sa.String(length=32), nullable=False),
        sa.Column("user_id", sa.dialects.postgresql.UUID(as_uuid=True), nullable=True),
        sa.Column("api_key_id", sa.String(length=64), nullable=True),
        sa.Column("collection_id", sa.String(length=32), nullable=True),
        sa.Column("query_text", sa.Text(), nullable=False),
        sa.Column("query_hash", sa.String(length=64), nullable=False),
        sa.Column("candidates", sa.Integer(), nullable=True),
        sa.Column("passing", sa.Integer(), nullable=True),
        sa.Column("best_similarity", sa.Float(), nullable=True),
        sa.Column("threshold", sa.Float(), nullable=True),
        sa.Column("abstained", sa.Boolean(), nullable=False, server_default=sa.false()),
        # Keys into the system of record, never retrieved text.
        sa.Column("top_external_ids", sa.Text(), nullable=True),
        sa.Column("generated", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column("duration_ms", sa.Integer(), nullable=True),
    )
    op.create_index(
        "ix_retrieval_queries_created_at", "retrieval_queries", ["created_at"]
    )
    op.create_index(
        "ix_retrieval_queries_collection", "retrieval_queries", ["collection_id"]
    )
    # The gap register reads exactly this slice: abstentions, newest first.
    op.execute(
        """
        CREATE INDEX ix_retrieval_queries_gaps
            ON retrieval_queries (collection_id, query_hash, created_at DESC)
         WHERE abstained
        """
    )


def downgrade() -> None:
    op.execute("DROP INDEX IF EXISTS ix_retrieval_queries_gaps")
    op.drop_index("ix_retrieval_queries_collection", table_name="retrieval_queries")
    op.drop_index("ix_retrieval_queries_created_at", table_name="retrieval_queries")
    op.drop_table("retrieval_queries")
