"""documents.site_key — which customer site a record came from

Revision ID: 0021_document_site_key
Revises: 0020_collection_members
Create Date: 2026-10-30

Why
---
`group_key` (0019) collapses records that are *the same thing upstream* — three
work-log lines on one task. It cannot help with a different and larger kind of
crowding: many genuinely distinct records from the **same customer**.

The ticket corpus is skewed. One site supplies a third of the 1,744 tickets, so
a query about a common defect routinely returns four of five slots from that
site — all real, separate tickets, none of them a duplicate, and `group_key`
correctly refuses to touch them. But the question the page exists to answer is
"has anyone else hit this", and an answer that names one hospital five times
has not answered it.

So: a second nullable key, orthogonal to `group_key`, naming the *site* rather
than the parent record. Written by the sync jobs, which already select the
column (`project.name`) to build the provenance line — this stores it as data
instead of leaving it parseable only out of a display string.

Why not parse it out of the title
---------------------------------
The provenance line is `site · subject · person · date` and the site is already
its first segment, so `split_part(filename, ' · ', 1)` would work today. It
would also silently mis-group every record whose subject contains the
separator, and it would make a display format into a load-bearing schema. A
column that the ingest fills deliberately is the honest version.

NULL means "no site recorded" — browser uploads, the fabricated demo corpus,
and the 577 tickets in the migrated Freshdesk bucket whose real site is not
recoverable from the source data. Such records are never grouped with each
other: "unknown" is not a site, and collapsing them together would hide
unrelated customers behind one row.

Opt-in at read time
-------------------
Like `dedupe_by_group`, capping per site is a per-request flag that defaults
off. A caller doing duplicate detection wants every near-identical record
regardless of where it came from; a caller asking "who else hit this" wants the
opposite. Neither default is right for both, so neither is the default.
"""
from alembic import op
import sqlalchemy as sa

revision = "0021_document_site_key"
down_revision = "0020_collection_members"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "documents",
        sa.Column("site_key", sa.String(length=160), nullable=True),
    )
    # Retrieval reads `site_key` back by primary key with `external_id` and
    # `group_key`, so this index is not what makes the cap work. It is for the
    # follow-up question — "the other tickets from this site" — which is a
    # lookup *by* the key, and for the corpus-skew queries that motivated it.
    op.create_index(
        "ix_documents_site_key", "documents", ["site_key"], unique=False
    )


def downgrade() -> None:
    op.drop_index("ix_documents_site_key", table_name="documents")
    op.drop_column("documents", "site_key")
