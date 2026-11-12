#!/usr/bin/env python
"""Keep a collection in step with HodoNest's tickets.

Pull, not push: HodoNest stays unaware of this service, and the index holds no
write endpoint that has to be defended. The job reads the product's database
with a **read-only SELECT** and indexes what it finds.

Incremental by `ticket.updated_at`: each run records a watermark and the next
one only re-embeds what changed. A full first run of ~1,750 tickets takes a
few minutes; a subsequent run with nothing changed takes under a second.

External ids are `ticket:<uuid>` — HodoNest's own primary key — so a search
result is resolvable against HodoNest and every field a user sees is read back
through HodoNest's own permission checks. The index returns ids and scores; it
is never the source of the content.

Usage:
    .venv/bin/python scripts/sync_hodonest.py --collection support-tickets
    .venv/bin/python scripts/sync_hodonest.py --collection support-tickets --full
    .venv/bin/python scripts/sync_hodonest.py --collection support-tickets --dry-run
    .venv/bin/python scripts/sync_hodonest.py --collection support-tickets \
        --backfill-metadata    # rewrite stored provenance line + site_key, embed nothing

Reaching the source database:
    * same host (this box) -> the default, `sudo -u postgres psql -d hodonest`,
      which is a least-privilege read path needing no new credentials;
    * different host -> set SOURCE_DSN and the job connects directly.

Note on scope: only `subject` and `description` are indexed. Ticket
conversations are deliberately excluded — on this corpus 1,200 of 1,331 agent
replies are flagged `is_internal`, so indexing them would copy staff-only text
into a second store. If conversations are ever wanted, index only rows with
`is_internal = false AND customer_visible = true`, and get that signed off
first.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import subprocess
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
os.environ.setdefault(
    "FASTEMBED_CACHE_PATH",
    str(Path(__file__).resolve().parent.parent / ".cache" / "fastembed"),
)

from sqlalchemy import text as sql  # noqa: E402

from app.db import SyncSessionLocal  # noqa: E402
from app.services import index_text_record  # noqa: E402

STATE_DIR = Path(__file__).resolve().parent.parent / ".sync-state"
TAG_RE = re.compile(r"<[^>]+>")
ENTITIES = {
    "&nbsp;": " ", "&amp;": "&", "&lt;": "<", "&gt;": ">",
    "&quot;": '"', "&#39;": "'",
}

QUERY = """
SELECT coalesce(json_agg(r), '[]'::json)::text FROM (
  SELECT t.id::text AS id,
         t.ticket_number::text AS num,
         t.subject AS subject,
         coalesce(t.description, '') AS description,
         coalesce(p.name, '') AS site,
         trim(coalesce(u.first_name, '') || ' ' || coalesce(u.last_name, ''))
             AS assignee,
         to_char(t.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD') AS raised_on,
         to_char(t.updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS') AS updated_at
    FROM ticket t
    LEFT JOIN project p ON p.id = t.project_id
    LEFT JOIN "user" u ON u.id = t.assignee_id
   WHERE t.status <> 'deleted'
     AND length(coalesce(t.subject, '')) >= 10
     AND t.updated_at > %(since)s::timestamptz
   ORDER BY t.updated_at
   LIMIT %(limit)s
) r
"""

# Who has worked here is not what we index. `customer.name` on a ticket is the
# reporting *contact* (a person: "Ashiq", "Keerthana"), while `project.name` is
# the hospital or lab the ticket belongs to. The site is the column that makes
# a cross-customer result readable, so the provenance line carries the project.


def clean(raw: str, cap: int) -> str:
    txt = TAG_RE.sub(" ", raw or "")
    for k, v in ENTITIES.items():
        txt = txt.replace(k, v)
    txt = re.sub(r"\s+", " ", txt).strip()
    return txt[:cap]


def build_title(r: dict) -> str:
    """The provenance line a reader sees above each hit.

    Shape is `site · #num subject · assignee · raised-on`, deliberately the
    same four `·`-separated fields the work-log corpus emits, because the
    search page splits that line back into columns. Emitting a bare subject
    instead would render every ticket as one undifferentiated string with no
    customer — the single most useful field — so this is a data fix for what
    would otherwise be a UI problem.

    The separator is stripped from each field rather than trusted: one subject
    containing a `·` would push the line to five parts and the page would fall
    back to showing the raw string for that row alone.
    """
    def part(v: str, cap: int) -> str:
        return clean((v or "").replace("·", "-"), cap)

    site = part(r.get("site", ""), 80) or "(no project recorded)"
    subject = part(f"#{r['num']} {r['subject']}", 300)
    who = part(r.get("assignee", ""), 60) or "unassigned"
    day = part(r.get("raised_on", ""), 10)
    return " · ".join([site, subject, who, day])[:512]


# `project.name` values that are intake buckets, not customer sites.
#
# "Freshdesk Support" is the project the pre-HodoNest ticket history was
# migrated into. It is 571 of 1,746 eligible tickets — 32.7% of the corpus —
# and it is a bucket, not a hospital. Measured against the source on
# 30 Oct 2026, counting distinct reporting contacts per project:
#
#     this bucket            571 tickets    99 distinct contacts
#     largest real site      559 tickets     3 distinct contacts
#     next largest site      102 tickets     1 distinct contact
#
# Ninety-nine contacts against one or three is what a mixed bucket looks like
# next to a real site. Treating it as a site would let the per-site cap
# collapse up to 99 different customers into a single slot — precisely the
# failure the cap exists to prevent, and worse than the crowding it fixes.
#
# So it maps to NULL: never capped against another NULL, never grouped. The
# real site is not recoverable either — `custom_fields_json` is empty on all
# 571 rows, and the only hint is the occasional contact name that happens to
# embed a place, which is far too unreliable to key ranking on.
#
# The upstream fix is to back-fill real projects onto these tickets in
# HodoNest. Until then this is the honest handling.
NON_SITE_PROJECTS = {"freshdesk support"}


def build_site(r: dict) -> str | None:
    """The customer site, stored as data rather than left inside the title.

    `documents.site_key` is what lets retrieval cap how many slots one site may
    take. It is the same `project.name` the provenance line already shows, but
    a column the ingest fills deliberately rather than a display string a
    reader has to parse — one subject containing the separator would otherwise
    silently re-assign a ticket to a different site.

    None when the source records no project, or records an intake bucket rather
    than a site (see `NON_SITE_PROJECTS`). Such records are never capped
    against each other: "unknown" is not a site, and collapsing them would
    hide unrelated customers behind one row.
    """
    site = clean((r.get("site") or "").strip(), 160)
    if not site or site.lower() in NON_SITE_PROJECTS:
        return None
    return site


def fetch_rows(db: str, since: str, limit: int, dsn: str | None) -> list[dict]:
    stmt = QUERY % {"since": f"'{since}'", "limit": int(limit)}
    if dsn:
        import psycopg

        with psycopg.connect(dsn) as conn:  # read-only by usage, not by grant
            with conn.cursor() as cur:
                cur.execute("SET TRANSACTION READ ONLY")
                cur.execute(stmt)
                row = cur.fetchone()
        return json.loads(row[0]) if row else []

    out = subprocess.run(
        ["sudo", "-u", "postgres", "psql", "-d", db, "-tAX", "-c", stmt],
        capture_output=True,
        text=True,
        timeout=180,
    )
    if out.returncode != 0:
        sys.exit(f"source query failed: {out.stderr.strip()[:400]}")
    return json.loads(out.stdout.strip() or "[]")


def backfill_metadata(rows: list[dict], collection_id: str) -> int:
    """Rewrite the stored metadata — provenance line and site — in place.

    Neither field is embedded. `index_text_record` puts `title` in
    `documents.filename` and `site_key` in its own column, and embeds only the
    body. So correcting either is a pure UPDATE keyed on `external_id`:
    seconds, against the ~9 minutes a `--full` re-index of the same 1,746
    tickets costs, with the vectors bit-identical either way.

    Both fields move together because they come from the same source row and
    splitting them would mean two passes over the same 1,746 tickets to fix
    one inconsistency. Scoped to one collection so it cannot overwrite another
    corpus that happens to share an external id.
    """
    triples = [
        (f"ticket:{r['id']}", build_title(r), build_site(r)) for r in rows
    ]
    if not triples:
        return 0
    updated = 0
    with SyncSessionLocal() as s:
        for i in range(0, len(triples), 1000):
            batch = triples[i:i + 1000]
            res = s.execute(
                sql("""
                    UPDATE documents AS d
                       SET filename = v.filename,
                           site_key = v.site_key
                      FROM (SELECT unnest(CAST(:ext AS text[]))   AS external_id,
                                   unnest(CAST(:fn  AS text[]))   AS filename,
                                   unnest(CAST(:sk  AS text[]))   AS site_key) AS v
                     WHERE d.external_id = v.external_id
                       AND d.collection_id = :cid
                       AND (d.filename IS DISTINCT FROM v.filename
                            OR d.site_key IS DISTINCT FROM v.site_key)
                """),
                {
                    "ext": [e for e, _, _ in batch],
                    "fn": [f for _, f, _ in batch],
                    "sk": [s_ for _, _, s_ in batch],
                    "cid": collection_id,
                },
            )
            updated += res.rowcount or 0
        s.commit()
    return updated


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--collection", required=True, help="collection id or slug")
    ap.add_argument("--source-db", default=os.getenv("HODONEST_DB", "hodonest"))
    ap.add_argument("--source-dsn", default=os.getenv("SOURCE_DSN") or None)
    ap.add_argument("--batch", type=int, default=2000)
    ap.add_argument("--max-chars", type=int, default=6000)
    ap.add_argument("--full", action="store_true", help="ignore the watermark")
    ap.add_argument(
        "--backfill-metadata",
        "--backfill-titles",  # original name, kept so documented runs still work
        dest="backfill_metadata",
        action="store_true",
        help="only rewrite stored metadata (provenance line + site_key) on "
             "already-indexed rows; embeds nothing",
    )
    ap.add_argument("--dry-run", action="store_true")
    args = ap.parse_args()

    with SyncSessionLocal() as s:
        row = s.execute(
            sql("SELECT id, slug FROM collections WHERE id = :v OR slug = :v"),
            {"v": args.collection},
        ).first()
        if row is None:
            sys.exit(
                f"No collection {args.collection!r}. Create it first "
                f"(POST /api/collections) so its owner and threshold are explicit."
            )
        collection_id, slug = row
        owner = s.execute(
            sql("SELECT owner_user_id::text FROM collections WHERE id = :c"),
            {"c": collection_id},
        ).scalar_one()
    owner_id = owner.replace("-", "")

    STATE_DIR.mkdir(parents=True, exist_ok=True)
    state_file = STATE_DIR / f"hodonest-{slug}.json"
    since = "1970-01-01T00:00:00"
    if state_file.exists() and not (args.full or args.backfill_metadata):
        try:
            since = json.loads(state_file.read_text())["watermark"]
        except (ValueError, KeyError):
            pass

    rows = fetch_rows(args.source_db, since, args.batch, args.source_dsn)
    print(f"collection={slug} since={since} candidates={len(rows)}")
    if not rows:
        print("nothing to do")
        return 0
    if args.dry_run:
        for r in rows[:5]:
            print(f"  ticket:{r['id'][:8]}…  {build_title(r)[:110]}")
        return 0

    if args.backfill_metadata:
        # Metadata only: leaves chunks, vectors and the watermark alone, so it
        # is safe to re-run. It *can* change what retrieval returns, but only
        # via `max_per_site` — a corrected site_key changes which site a hit
        # counts against, never its score or whether it clears the floor.
        n = backfill_metadata(rows, collection_id)
        print(f"backfill: {n} document(s) given new metadata "
              f"(provenance line + site_key, of {len(rows)} candidates); "
              f"no embedding, no watermark change")
        return 0

    t0 = time.perf_counter()
    indexed = failed = chunks = 0
    watermark = since
    for i, r in enumerate(rows, 1):
        external_id = f"ticket:{r['id']}"
        title = build_title(r)
        body = clean(f"{r['subject']}\n\n{r['description']}", args.max_chars)
        if len(body) < 25:
            watermark = r["updated_at"]
            continue
        try:
            res = index_text_record(
                user_id=owner_id,
                text_body=body,
                title=title,
                collection_id=collection_id,
                doc_id=hashlib.sha256(external_id.encode()).hexdigest()[:32],
                external_id=external_id,
                site_key=build_site(r),
            )
            chunks += res.chunks
            indexed += 1
            # Advance only past a row that actually landed, so a crash
            # re-processes the failed row next run instead of skipping it.
            watermark = r["updated_at"]
        except Exception as e:
            failed += 1
            print(f"  FAILED {external_id}: {type(e).__name__}: {e}")
        if i % 200 == 0:
            print(f"  {i}/{len(rows)} indexed={indexed} {time.perf_counter()-t0:.0f}s")

    state_file.write_text(json.dumps({"watermark": watermark}, indent=2))
    dt = time.perf_counter() - t0
    print(
        f"done: indexed={indexed} failed={failed} chunks={chunks} in {dt:.1f}s; "
        f"watermark now {watermark}"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
