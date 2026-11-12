#!/usr/bin/env python
"""Index HodoNest's engineer work-log text — the corpus nobody can search.

Why this corpus and not tickets
-------------------------------
A census of the dev database (27 Oct 2026) found the written record of *how a
problem was solved* is almost entirely absent from tickets and almost entirely
present on tasks:

    time entries linked to a task                      17,541
    time entries linked to a ticket                         3
    closed tickets with a substantive work-log line         0
    task-linked work-log lines >= 60 chars               6,705
    of those, distinct texts                             6,615   (1.3% dupes)

So "have we done this before, who did it, and what did they write down?" is
answerable from `time_entry.description` and from nowhere else. It is currently
unsearchable because it is a free-text column on a timesheet row that exists
for billing.

The retrievable unit is ONE work-log line, not one task
-------------------------------------------------------
Aggregating every entry on a task produces documents of 196 entries / 834 hours
for long-lived umbrella tasks ("Outlet-Branch Management"), which retrieves as
a blur. One line per document keeps the answer specific: a date, an engineer,
a task, and the sentence they wrote.

What is deliberately NOT indexed
--------------------------------
`time_entry.billable`, `time_entry.rate`, `approval_status` and anything
derived from them. Those columns are customer money sitting in the same rows as
the work text (global memory / SOP-012). They are not in the SELECT at all, so
they cannot reach a chunk, a snippet or a search result.

Pull, not push, and read-only: HodoNest stays unaware of this service. The
index stores ids + text and returns ids + scores; every field a user is shown
should be read back through HodoNest's own permission checks.

Incremental by `time_entry.updated_at`, watermarked under `.sync-state/`.
Nothing here calls an LLM — embedding is local, so no text leaves the box.

Usage:
    .venv/bin/python scripts/sync_hodonest_worklog.py --collection hodo-worklog
    .venv/bin/python scripts/sync_hodonest_worklog.py --collection hodo-worklog --dry-run
    .venv/bin/python scripts/sync_hodonest_worklog.py --collection hodo-worklog --full
    .venv/bin/python scripts/sync_hodonest_worklog.py --collection hodo-worklog \
        --backfill-keys              # set group_key + site_key on rows indexed earlier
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

# NOTE: billable / rate / approval_status are intentionally absent. Do not add
# them — see the module docstring.
QUERY = """
SELECT coalesce(json_agg(r), '[]'::json)::text FROM (
  SELECT te.id::text                                         AS id,
         te.task_id::text                                    AS task_id,
         to_char(te.date, 'YYYY-MM-DD')                      AS day,
         round(te.hours, 2)::text                            AS hours,
         btrim(te.description)                               AS worklog,
         coalesce(t.title, '')                               AS task_title,
         coalesce(p.name, '')                                AS project,
         btrim(coalesce(u.first_name,'') || ' ' || coalesce(u.last_name,'')) AS engineer,
         to_char(te.updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS') AS updated_at
    FROM time_entry te
    JOIN task t      ON t.id = te.task_id
    JOIN project p   ON p.id = t.project_id
    LEFT JOIN "user" u ON u.id = te.user_id
   WHERE te.task_id IS NOT NULL
     AND length(btrim(coalesce(te.description, ''))) >= %(minlen)s
     AND te.updated_at > %(since)s::timestamptz
   ORDER BY te.updated_at
   LIMIT %(limit)s
) r
"""


def clean(raw: str, cap: int) -> str:
    txt = TAG_RE.sub(" ", raw or "")
    for k, v in ENTITIES.items():
        txt = txt.replace(k, v)
    txt = re.sub(r"[ \t\r\f\v]+", " ", txt)
    txt = re.sub(r"\n{3,}", "\n\n", txt).strip()
    return txt[:cap]


def fetch_rows(db: str, since: str, limit: int, minlen: int, dsn: str | None) -> list[dict]:
    stmt = QUERY % {"since": f"'{since}'", "limit": int(limit), "minlen": int(minlen)}
    if dsn:
        import psycopg

        with psycopg.connect(dsn) as conn:
            with conn.cursor() as cur:
                cur.execute("SET TRANSACTION READ ONLY")
                cur.execute(stmt)
                row = cur.fetchone()
        return json.loads(row[0]) if row else []

    out = subprocess.run(
        ["sudo", "-u", "postgres", "psql", "-d", db, "-tAX", "-c", stmt],
        capture_output=True,
        text=True,
        timeout=300,
    )
    if out.returncode != 0:
        sys.exit(f"source query failed: {out.stderr.strip()[:400]}")
    return json.loads(out.stdout.strip() or "[]")


def build_title(r: dict) -> str:
    """Human-readable provenance, returned as `source` on every search hit.

    This is what makes a result actionable without a second lookup: which
    project, which task, who wrote it, when.
    """
    # Task titles arrive HTML-escaped from HodoNest ("SMS, WhatsApp &amp; Email"),
    # so they get the same unescaping as the body. Cosmetic only — the title is
    # not embedded — but it is the line a reader sees on every hit.
    bits = [clean(b, 512) for b in (r["project"], r["task_title"], r["engineer"], r["day"]) if b]
    return " · ".join(b for b in bits if b)[:512]


def build_body(r: dict, cap: int) -> str:
    """Task title + the work-log line.

    The task title is short and highly informative ("Asset Management -
    Maintenance Module"), and work-log lines are often elliptical ("worked on
    making validations for the APIs") — without the title such a line carries
    almost no retrievable topic. Project name is deliberately excluded from the
    embedded text: it is near-constant across thousands of rows, so it would
    pull unrelated lines together.
    """
    head = r["task_title"].strip()
    body = clean(re.sub(r"^\s*Re\s*:\s*", "", r["worklog"] or "", flags=re.I), cap)
    if not head:
        return body
    # A visible tail of entries just echo the task title ("Re: <title>"). Those
    # rows are real activity and stay in the index, but embedding the same
    # sentence twice would double-count its terms in the vector.
    norm = lambda s: re.sub(r"[^a-z0-9]+", "", s.lower())
    if norm(body) and norm(body) in norm(head):
        return head
    return clean(f"{head}\n\n{body}", cap)


def group_key_of(r: dict) -> str | None:
    """The task these work-log lines are fragments of.

    One task collects a line per engineer per day, and each line is a separate
    document on purpose — aggregating a 196-entry umbrella task retrieves as a
    blur. The cost of that choice lands at the top of a result list, where
    three consecutive days of one task crowd out other customers. Recording
    the parent lets search return one hit per task when the caller asks for
    it, without changing how the corpus is indexed.
    """
    tid = (r.get("task_id") or "").strip()
    return f"task:{tid}" if tid else None


def site_key_of(r: dict) -> str | None:
    """The customer site a work-log line belongs to.

    `project.name` — the same field the provenance line shows first. Stored in
    its own column so retrieval can cap how many slots one site takes, which
    `group_key` cannot do: lines from one site are genuinely separate work, so
    grouping them would be wrong.

    Deliberately not embedded, for the reason `build_body` already gives about
    the project name — it is near-constant across thousands of rows, so putting
    it in the vector pulls unrelated lines together.
    """
    site = clean((r.get("project") or "").strip(), 160)
    return site or None


def backfill_keys(rows: list[dict], collection_id: str) -> int:
    """Set `group_key` and `site_key` on rows indexed before those columns.

    Pure UPDATE keyed on `external_id` — it does not touch chunks and does not
    embed anything, so it is seconds rather than the ~20 minutes a `--full`
    re-index of the same corpus costs. Scoped to one collection so it cannot
    write over another corpus that happens to share an external id.

    Both keys move together because they come from the same source row. A row
    is updated when *either* differs, and a NULL from the source is written as
    NULL rather than skipped — "this record has no site" has to be
    expressible, or a corrected source could never clear a stale value.
    """
    triples = [
        (f"worklog:{r['id']}", group_key_of(r), site_key_of(r)) for r in rows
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
                       SET group_key = v.group_key,
                           site_key  = v.site_key
                      FROM (SELECT unnest(CAST(:ext AS text[]))   AS external_id,
                                   unnest(CAST(:grp AS text[]))   AS group_key,
                                   unnest(CAST(:sk  AS text[]))   AS site_key) AS v
                     WHERE d.external_id = v.external_id
                       AND d.collection_id = :cid
                       AND (d.group_key IS DISTINCT FROM v.group_key
                            OR d.site_key IS DISTINCT FROM v.site_key)
                """),
                {
                    "ext": [e for e, _, _ in batch],
                    "grp": [g for _, g, _ in batch],
                    "sk": [k for _, _, k in batch],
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
    ap.add_argument("--batch", type=int, default=20000)
    ap.add_argument("--min-len", type=int, default=60,
                    help="minimum work-log length; below this the line is "
                         "bookkeeping ('solved', 'checked') not knowledge")
    ap.add_argument("--max-chars", type=int, default=6000)
    ap.add_argument("--full", action="store_true", help="ignore the watermark")
    ap.add_argument("--dry-run", action="store_true")
    ap.add_argument("--backfill-keys", "--backfill-group-keys",
                    dest="backfill_keys", action="store_true",
                    help="only set documents.group_key and documents.site_key "
                         "on already-indexed rows; no embedding, no watermark "
                         "change")
    args = ap.parse_args()

    with SyncSessionLocal() as s:
        row = s.execute(
            sql("SELECT id, slug, owner_user_id::text FROM collections "
                "WHERE id = :v OR slug = :v"),
            {"v": args.collection},
        ).first()
    if row is None:
        sys.exit(
            f"No collection {args.collection!r}. Create it first so its owner "
            f"and abstain threshold are explicit, not defaulted."
        )
    collection_id, slug, owner = row
    owner_id = owner.replace("-", "")

    STATE_DIR.mkdir(parents=True, exist_ok=True)
    state_file = STATE_DIR / f"hodonest-worklog-{slug}.json"
    since = "1970-01-01T00:00:00"
    if state_file.exists() and not args.full and not args.backfill_keys:
        try:
            since = json.loads(state_file.read_text())["watermark"]
        except (ValueError, KeyError):
            pass

    rows = fetch_rows(args.source_db, since, args.batch, args.min_len, args.source_dsn)
    print(f"collection={slug} since={since} candidates={len(rows)}")
    if not rows:
        print("nothing to do")
        return 0
    if args.dry_run:
        for r in rows[:5]:
            print(f"  worklog:{r['id'][:8]}…  {build_title(r)[:90]}")
            print(f"      group_key={group_key_of(r)}")
            print(f"      {build_body(r, 160)[:160]!r}")
        return 0

    if args.backfill_keys:
        # Deliberately leaves the watermark alone: this run indexed nothing,
        # so advancing it would skip rows the next real sync must process.
        n = backfill_keys(rows, collection_id)
        print(f"backfill: {n} document(s) given group_key + site_key "
              f"(of {len(rows)} source rows seen)")
        return 0

    t0 = time.perf_counter()
    indexed = failed = skipped = chunks = 0
    watermark = since
    for i, r in enumerate(rows, 1):
        external_id = f"worklog:{r['id']}"
        body = build_body(r, args.max_chars)
        if len(body) < 25:
            skipped += 1
            watermark = r["updated_at"]
            continue
        try:
            res = index_text_record(
                user_id=owner_id,
                text_body=body,
                title=build_title(r),
                collection_id=collection_id,
                doc_id=hashlib.sha256(external_id.encode()).hexdigest()[:32],
                external_id=external_id,
                group_key=group_key_of(r),
                site_key=site_key_of(r),
            )
            chunks += res.chunks
            indexed += 1
            # Advance only past a row that landed, so a crash re-processes the
            # failed row next run rather than silently skipping it.
            watermark = r["updated_at"]
        except Exception as e:
            failed += 1
            print(f"  FAILED {external_id}: {type(e).__name__}: {e}")
        if i % 250 == 0:
            print(f"  {i}/{len(rows)} indexed={indexed} failed={failed} "
                  f"{time.perf_counter()-t0:.0f}s")

    state_file.write_text(json.dumps({"watermark": watermark}, indent=2))
    dt = time.perf_counter() - t0
    print(
        f"done: indexed={indexed} failed={failed} skipped={skipped} "
        f"chunks={chunks} in {dt:.1f}s ({indexed/dt if dt else 0:.1f} rec/s); "
        f"watermark now {watermark}"
    )
    return 1 if failed and failed == len(rows) else 0


if __name__ == "__main__":
    raise SystemExit(main())
