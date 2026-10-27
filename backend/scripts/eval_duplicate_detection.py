#!/usr/bin/env python
"""Head-to-head: HodoNest's pg_trgm similar-work vs embedding retrieval.

HodoNest already ships duplicate / prior-art detection. It is
`GET /api/v1/tasks/:id/similar-work`, and it ranks with PostgreSQL trigram
`similarity()` over `ticket.subject` only — deliberately, because ticket
descriptions are full HTML emails and an ILIKE over them costs ~1 s per call
(`tickets.schemas.ts`). So the question is not "could RAG do this" but
"does embedding retrieval beat the implementation already in production".

Protocol
--------
Ground truth is unlabelled but real: tickets whose normalised subject appears
more than once are duplicates of each other. For each such ticket we ask each
system to find any *other* member of its group, and score recall@k.

Three measurements, because one would be a strawman:

  1. trigram / subject query  — their system at its best: the query is the
     bare subject, matched against subjects. Exact duplicates are a gift to
     string matching, so this is the number to beat.
  2. trigram / full query     — their system on the input actually available
     when a ticket is being created: subject + description. Shows what happens
     to a string metric when the query stops being a near-copy of the target.
  3. embeddings / full query  — this project, same realistic input.

Reported per system: recall@1, recall@5, median latency. Latency matters: the
feature has to render inside a form, not in a batch job.

Usage:
    .venv/bin/python scripts/eval_duplicate_detection.py \
        --collection hodonest-tickets-eval \
        --input /opt/dev/r-d/eval/hodonest_tickets.jsonl \
        [--source-db hodonest] [--sample 120] [--k 5]
"""
from __future__ import annotations

import argparse
import json
import os
import re
import statistics
import subprocess
import sys
import time
from collections import defaultdict
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
os.environ.setdefault(
    "FASTEMBED_CACHE_PATH",
    str(Path(__file__).resolve().parent.parent / ".cache" / "fastembed"),
)

from sqlalchemy import text as sql  # noqa: E402

from app.db import SyncSessionLocal  # noqa: E402
from app.services import search_chunks  # noqa: E402

TAG_RE = re.compile(r"<[^>]+>")


def norm_subject(s: str) -> str:
    return " ".join((s or "").lower().split())


def strip_html(raw: str, cap: int) -> str:
    txt = TAG_RE.sub(" ", raw or "")
    txt = " ".join(txt.split())
    return txt[:cap]


def trigram_topk(db: str, query: str, exclude_number: int, k: int) -> list[int]:
    """Reproduce HodoNest's similar-work ranking: similarity() over subject.

    Run through psql because the source database is the live product's, and a
    read-only `SELECT` issued as the postgres role is the least-privileged way
    to reach it from here — this script never opens a writable connection to
    it.
    """
    stmt = """
        SELECT t.ticket_number
          FROM ticket t
         WHERE t.status <> 'deleted'
           AND t.ticket_number <> :excl
           AND similarity(t.subject, :q) >= 0.1
         ORDER BY similarity(t.subject, :q) DESC
         LIMIT :k
    """
    # psql cannot take named binds; inline with proper quoting via a parameter
    # file is overkill, so use a dollar-quoted literal that cannot appear in
    # ticket text.
    tag = "$rdq$"
    if tag in query:
        query = query.replace(tag, " ")
    sql_text = (
        stmt.replace(":excl", str(int(exclude_number)))
        .replace(":k", str(int(k)))
        .replace(":q", f"{tag}{query}{tag}")
    )
    out = subprocess.run(
        ["sudo", "-u", "postgres", "psql", "-d", db, "-tAX", "-c", sql_text],
        capture_output=True,
        text=True,
        timeout=60,
    )
    if out.returncode != 0:
        raise RuntimeError(out.stderr.strip()[:300])
    return [int(x) for x in out.stdout.split() if x.strip().isdigit()]


def embed_topk(collection_id: str, query: str, k: int) -> list[str]:
    """Ranked document ids from embedding retrieval, best first."""
    res = search_chunks(
        query=query,
        collection_id=collection_id,
        limit=k + 1,
        # Floor off for the ranking comparison: recall is a question about
        # order, and the threshold is a separate, tunable decision applied on
        # top of the order. Thresholds are measured in eval_retrieval.py.
        min_similarity=0.0,
    )
    return [m["doc_id"] for m in res["matches"]]


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--collection", required=True)
    ap.add_argument("--input", required=True)
    ap.add_argument("--source-db", default="hodonest")
    ap.add_argument("--sample", type=int, default=120)
    ap.add_argument("--k", type=int, default=5)
    ap.add_argument("--query-cap", type=int, default=1200)
    ap.add_argument(
        "--protocol",
        choices=["full", "description"],
        default="full",
        help=(
            "full: query is subject + description — contains the duplicate's "
            "exact title, which a string metric can match directly. "
            "description: query is the description ONLY, so the title is "
            "withheld. That is the realistic case — someone describing a "
            "problem in their own words — and it is the one that separates a "
            "character metric from a semantic one."
        ),
    )
    args = ap.parse_args()

    with SyncSessionLocal() as s:
        row = s.execute(
            sql("SELECT id FROM collections WHERE id = :v OR slug = :v"),
            {"v": args.collection},
        ).first()
        if row is None:
            sys.exit(f"no collection {args.collection!r}")
        collection_id = row[0]
        indexed_docs = s.execute(
            sql("SELECT count(*) FROM documents WHERE collection_id = :c"),
            {"c": collection_id},
        ).scalar_one()

    records = []
    with open(args.input, encoding="utf-8") as fh:
        for line in fh:
            line = line.strip()
            if line:
                records.append(json.loads(line))

    import hashlib

    def did(ext: str) -> str:
        return hashlib.sha256(ext.encode()).hexdigest()[:32]

    doc_to_num = {did(r["external_id"]): int(r["ticket_number"]) for r in records}

    groups: dict[str, list[dict]] = defaultdict(list)
    for r in records:
        groups[norm_subject(r["subject"])].append(r)
    dup_groups = {k: v for k, v in groups.items() if len(v) > 1}

    cases = []
    for members in dup_groups.values():
        q = members[0]
        targets = {int(m["ticket_number"]) for m in members[1:]}
        if args.protocol == "description":
            # Withholding the title only means something if there is a body to
            # describe the problem with. A case with an empty description would
            # score zero for every system and say nothing about any of them.
            if len(strip_html(q.get("description") or "", 10_000)) < 80:
                continue
        cases.append((q, targets))
    cases = cases[: args.sample] if args.sample else cases

    print(f"indexed docs in collection : {indexed_docs}")
    print(f"records in input           : {len(records)}")
    print(f"duplicate groups           : {len(dup_groups)}")
    print(f"evaluation cases           : {len(cases)}  (k={args.k})")
    print(f"protocol                   : {args.protocol}")
    print()

    qlabel = "full query" if args.protocol == "full" else "description only"
    systems = {
        "trigram / subject query": [],
        f"trigram / {qlabel}": [],
        f"embeddings / {qlabel}": [],
    }
    lat = {k: [] for k in systems}

    for i, (q, targets) in enumerate(cases, 1):
        subject_q = q["subject"]
        body = strip_html(q.get("description") or "", args.query_cap)
        full_q = (
            body if args.protocol == "description" else f"{subject_q}\n\n{body}"
        ).strip()
        excl = int(q["ticket_number"])

        for label, query in (
            ("trigram / subject query", subject_q),
            (f"trigram / {qlabel}", full_q),
        ):
            t0 = time.perf_counter()
            try:
                got = trigram_topk(args.source_db, query, excl, args.k)
            except Exception as e:
                print(f"  trigram error on #{excl}: {e}")
                got = []
            lat[label].append((time.perf_counter() - t0) * 1000)
            systems[label].append(
                (
                    1 if got and got[0] in targets else 0,
                    1 if set(got) & targets else 0,
                )
            )

        t0 = time.perf_counter()
        ids = embed_topk(collection_id, full_q, args.k)
        lat[f"embeddings / {qlabel}"].append((time.perf_counter() - t0) * 1000)
        nums = [doc_to_num.get(d) for d in ids]
        nums = [n for n in nums if n is not None and n != excl][: args.k]
        systems[f"embeddings / {qlabel}"].append(
            (
                1 if nums and nums[0] in targets else 0,
                1 if set(nums) & targets else 0,
            )
        )

        if i % 25 == 0:
            print(f"  ...{i}/{len(cases)}")

    print()
    hdr = f"{'system':<26} {'recall@1':>9} {f'recall@{args.k}':>9} {'median ms':>10}"
    print(hdr)
    print("-" * len(hdr))
    for label, res in systems.items():
        n = len(res) or 1
        r1 = sum(a for a, _ in res) / n
        rk = sum(b for _, b in res) / n
        ms = statistics.median(lat[label]) if lat[label] else 0.0
        print(f"{label:<26} {r1:>8.1%} {rk:>9.1%} {ms:>10.0f}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
