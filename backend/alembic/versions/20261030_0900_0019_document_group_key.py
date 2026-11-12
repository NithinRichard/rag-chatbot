"""documents.group_key — the upstream record several documents belong to

Revision ID: 0019_document_group_key
Revises: 0018_retrieval_queries
Create Date: 2026-10-30

Why
---
`external_id` identifies one indexed record. It says nothing about records that
are *parts of the same thing upstream*, and for the work-log corpus that is the
common case: one task accumulates a work-log line per engineer per day, and
each line is indexed separately on purpose (aggregating a 196-entry umbrella
task into one document retrieves as a blur).

The cost shows up at the top of the result list. Measured over the 146 distinct
queries in `retrieval_queries` on 30 Oct 2026:

    26.8% of returned slots (276 of 1029) repeat a task already shown
    63.7% of queries lose at least one slot that way

and those slots are not free — de-duplicating a sample of 14 queries lifted the
number of *distinct customers* in the top 5 from 3.43 to 3.93 (+15%). On a
corpus whose whole value proposition is "someone else already hit this, on a
different site", three consecutive days of one engineer's notes crowding out
four other hospitals is the specific failure that makes the page not worth
opening.

So: a nullable grouping key, written by the sync job that knows the upstream
structure (`task:<uuid>` for the work-log corpus), and consulted only when a
caller opts in. NULL means "this record groups with nothing" — browser uploads,
ticket records, every pre-existing row — and such records are never collapsed
together.

The index is not what makes de-duplication work — retrieval reads `group_key`
back by primary key, alongside `external_id`, for candidates it already has.
It exists for the obvious next question, "show me the other entries on this
task", which is a lookup *by* the key.
"""
from alembic import op
import sqlalchemy as sa

revision = "0019_document_group_key"
down_revision = "0018_retrieval_queries"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "documents",
        sa.Column("group_key", sa.String(length=128), nullable=True),
    )
    op.create_index(
        "ix_documents_group_key", "documents", ["group_key"], unique=False
    )


def downgrade() -> None:
    op.drop_index("ix_documents_group_key", table_name="documents")
    op.drop_column("documents", "group_key")
