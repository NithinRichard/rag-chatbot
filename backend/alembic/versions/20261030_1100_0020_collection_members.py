"""collection_members — read access to a corpus for someone who does not own it

Revision ID: 0020_collection_members
Revises: 0019_document_group_key
Create Date: 2026-10-30

Why
---
Collections were strictly owner-scoped: `GET /api/collections` filtered on
`owner_user_id == user.id` and there was no other table expressing access. The
practical consequence, measured on 30 Oct 2026, is that a second account
signing in sees an **empty corpus picker** — every one of the 8,485 indexed
documents belongs to one owner. So the only way to put the search page in front
of five engineers was a shared login, which would attribute all of their
queries to one user id in `retrieval_queries` and destroy the per-person gap
register that was the reason to collect them.

This table is the smallest thing that fixes that: a read grant, per
(collection, person), made by the owner.

Design notes
------------
* **`user_id` is nullable, `invited_email` is not.** An invitation is addressed
  to an email, which may not have an account yet. The row is created anyway and
  `user_id` is filled in when that email next lists its collections. Without
  this an owner could only grant access to people who had already registered —
  the wrong order of operations for onboarding a team.

* **`invited_email` is the uniqueness key, not `user_id`.** Two pending
  invitations to the same address on the same collection are a mistake, and the
  constraint has to hold while `user_id` is still NULL.

* **Grants are read-only, and `permission` exists to keep it that way
  honestly.** Only `'read'` is accepted today. The column is here so that a
  future write grant is a new value rather than a new table — and so the
  read-only-ness of present grants is recorded in the row rather than implied
  by the absence of an alternative.

* **`ON DELETE CASCADE` on both sides.** Deleting a collection or a user must
  not leave a grant pointing at nothing; a dangling membership row is a
  silently-broken access check, which is the worst failure mode available here.

What this deliberately does NOT change
--------------------------------------
Writes stay owner-only — renaming a collection, moving documents in or out,
minting keys, reading the gap register. A member can search the corpus and see
provenance. That asymmetry is the point: the pilot needs readers, not
co-owners.
"""
from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects.postgresql import UUID as PG_UUID

revision = "0020_collection_members"
down_revision = "0019_document_group_key"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "collection_members",
        sa.Column("id", sa.String(length=32), primary_key=True),
        sa.Column(
            "collection_id",
            sa.String(length=32),
            sa.ForeignKey("collections.id", ondelete="CASCADE"),
            nullable=False,
        ),
        # NULL until the invited address has an account. See module docstring.
        sa.Column(
            "user_id",
            PG_UUID(as_uuid=True),
            sa.ForeignKey("users.id", ondelete="CASCADE"),
            nullable=True,
        ),
        sa.Column("invited_email", sa.String(length=320), nullable=False),
        sa.Column(
            "permission",
            sa.String(length=16),
            nullable=False,
            server_default="read",
        ),
        sa.Column(
            "invited_by",
            PG_UUID(as_uuid=True),
            sa.ForeignKey("users.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.func.now(),
            nullable=False,
        ),
        sa.Column("claimed_at", sa.DateTime(timezone=True), nullable=True),
        sa.UniqueConstraint(
            "collection_id", "invited_email", name="uq_collection_member_email"
        ),
    )
    # The access check reads by person: "which collections may this user read".
    op.create_index(
        "ix_collection_members_user_id",
        "collection_members",
        ["user_id"],
        unique=False,
    )
    # The claim pass reads by address, and only ever for unclaimed rows.
    op.create_index(
        "ix_collection_members_pending_email",
        "collection_members",
        ["invited_email"],
        unique=False,
        postgresql_where=sa.text("user_id IS NULL"),
    )


def downgrade() -> None:
    op.drop_index(
        "ix_collection_members_pending_email", table_name="collection_members"
    )
    op.drop_index("ix_collection_members_user_id", table_name="collection_members")
    op.drop_table("collection_members")
