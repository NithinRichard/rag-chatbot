"""Replace the ivfflat index on chunks.embedding with HNSW.

Revision ID: 0015_chunks_hnsw_index
Revises: 0014_document_intelligence
Create Date: 2026-10-26 09:00:00.000000

Why
---
0011_pgvector_chunks created ``ix_chunks_embedding`` as an ivfflat index at
migration time, i.e. while ``chunks`` was still empty. An ivfflat index
partitions the vector space into ``lists`` cells whose centroids are learned
from the data **present when the index is built**; built on an empty table it
has no trained centroids, so a query with the default ``ivfflat.probes = 1``
scans one empty cell and returns zero rows.

The failure mode is silent and total: the table has rows, ``SELECT count(*)``
is non-zero, no error is raised anywhere, and every similarity query returns
nothing. On a fresh deployment this means the chatbot answers "no relevant
documents found" for every question ever asked. Observed on this deployment:

    WITH ivfflat index (default)     -> 0 rows
    SET LOCAL enable_indexscan=off   -> 1 row,  cosine=0.5911
    SET LOCAL ivfflat.probes = 100   -> 1 row,  cosine=0.5911

HNSW is the correct structure for this workload. It builds a navigable graph
incrementally, so it is valid on an empty table and stays correct as rows are
inserted one document at a time; it also gives better recall at a comparable
query cost. The trade-off is a slower build and a larger index, which is
irrelevant at this corpus size.

Requires pgvector >= 0.5.0 (HNSW support). This box runs 0.6.0.
"""
from __future__ import annotations

from typing import Sequence, Union

from alembic import op

# revision identifiers, used by Alembic.
revision: str = "0015_chunks_hnsw_index"
down_revision: Union[str, None] = "0014_document_intelligence"
branch_labels: Union[Sequence[str], None] = None
depends_on: Union[Sequence[str], None] = None


def upgrade() -> None:
    op.execute("DROP INDEX IF EXISTS ix_chunks_embedding")
    op.execute(
        "CREATE INDEX ix_chunks_embedding ON chunks "
        "USING hnsw (embedding vector_cosine_ops) "
        "WITH (m = 16, ef_construction = 64)"
    )


def downgrade() -> None:
    # Restores the original ivfflat index. Note that this reintroduces the
    # empty-table problem described above unless the table already holds rows
    # at the time the downgrade runs.
    op.execute("DROP INDEX IF EXISTS ix_chunks_embedding")
    op.execute(
        "CREATE INDEX ix_chunks_embedding ON chunks "
        "USING ivfflat (embedding vector_cosine_ops) WITH (lists = 100)"
    )
