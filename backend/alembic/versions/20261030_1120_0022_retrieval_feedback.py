"""retrieval_feedback — was this hit actually useful

Revision ID: 0022_retrieval_feedback
Revises: 0021_document_site_key
Create Date: 2026-10-30

Why
---
The abstain floor on the ticket corpus is 0.70, and it was chosen by eye. The
measurement that says so, 30 Oct 2026, over 120 sampled tickets: results that a
reader would call useful and results that are plainly useless occupy the **same
score band**, 0.703–0.810, median 0.726. Two examples a point apart:

    0.7375  "Unable to receive data from EM 200 analyser"
            -> "EM200 not communicating in interface"          (the right answer)
    0.7255  "Unable to Collect Pending Payment of Rs 175"
            -> "Unable to apply 100% discount for <name>"      (useless)

So the floor is not discriminating, and no amount of re-reading the corpus will
fix that, because the thing being predicted — *is this hit useful to the person
who asked* — is not in the corpus. It is a judgement, and judgements have to be
collected.

This table collects them. One row per (question, record, person): the verdict,
and the similarity the record scored at the time it was judged. With those two
columns a floor sweep becomes arithmetic rather than opinion — for each
candidate threshold, how many useful records would it have dropped and how many
useless ones would it have admitted. `eval/floor_calibration.py` is that sweep.

Design notes
------------
* **The score is stored on the row, not looked up later.** Re-embedding the
  corpus, changing the chunker, or re-indexing a record all move its score.
  A label that pointed only at a document id would silently re-attach itself to
  a different number and quietly corrupt the calibration. Recording the score
  at judgement time makes each label a closed observation.

* **Keyed by `query_hash`, not by `retrieval_queries.id`.** The same question
  asked twice is the same question; grouping labels by the normalised hash lets
  repeats accumulate evidence on one pair instead of splitting it. `query_id`
  is kept as a nullable pointer for audit — which specific search produced the
  row — but no logic depends on it, because the log write is fire-and-forget
  and may legitimately not be there.

* **One vote per person per pair.** The unique constraint is
  (collection, query_hash, external_id, user_id), and a re-vote overwrites.
  Two engineers disagreeing about the same hit is signal worth keeping; one
  engineer clicking twice is not.

* **No retrieved content.** Only the question text and the record's own
  external key, exactly as `retrieval_queries` does — a feedback table that
  quoted the snippet it judged would be a third copy of the corpus with weaker
  access control than the first.

* **`verdict` is a two-value string, not a boolean.** "Not useful" and "not yet
  judged" must not collapse into the same NULL/false, and a third value
  ('unsure') is a plausible addition that should not require a type change.
"""
from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects.postgresql import UUID as PG_UUID

revision = "0022_retrieval_feedback"
down_revision = "0021_document_site_key"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "retrieval_feedback",
        sa.Column("id", sa.String(length=32), primary_key=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.func.now(),
            nullable=False,
        ),
        # Audit pointer only. Nullable because the query log is written
        # fire-and-forget and must never be a precondition for anything.
        sa.Column("query_id", sa.String(length=32), nullable=True),
        sa.Column("collection_id", sa.String(length=32), nullable=True),
        sa.Column("user_id", PG_UUID(as_uuid=True), nullable=True),
        sa.Column("query_hash", sa.String(length=64), nullable=False),
        sa.Column("query_text", sa.Text(), nullable=False),
        # The judged record's key in the system of record ("ticket:<uuid>").
        sa.Column("external_id", sa.String(length=120), nullable=False),
        # The score this record had when it was judged. See module docstring.
        sa.Column("similarity", sa.Float(), nullable=False),
        # The floor in force at judgement time, so a sweep can say whether the
        # label was collected above or below the line the reader was shown.
        sa.Column("threshold", sa.Float(), nullable=True),
        sa.Column("rank", sa.Integer(), nullable=True),
        # 'useful' | 'not_useful'
        sa.Column("verdict", sa.String(length=16), nullable=False),
        sa.CheckConstraint(
            "verdict IN ('useful','not_useful')", name="ck_feedback_verdict"
        ),
        sa.UniqueConstraint(
            "collection_id",
            "query_hash",
            "external_id",
            "user_id",
            name="uq_feedback_one_vote",
        ),
    )
    # The calibration sweep reads every label for one collection.
    op.create_index(
        "ix_retrieval_feedback_collection",
        "retrieval_feedback",
        ["collection_id", "created_at"],
        unique=False,
    )


def downgrade() -> None:
    op.drop_index(
        "ix_retrieval_feedback_collection", table_name="retrieval_feedback"
    )
    op.drop_table("retrieval_feedback")
