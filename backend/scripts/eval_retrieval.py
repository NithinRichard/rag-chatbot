#!/usr/bin/env python
"""Measure the abstain gate: score distribution and threshold sweep.

MIN_SIMILARITY decides whether the endpoint answers or refuses, so picking it
by intuition is picking the product's behaviour by intuition. This script runs
retrieval only — no LLM call, no API key needed, no tokens spent — over a
question set labelled with whether the corpus should be able to answer each
question, and reports what each candidate threshold would actually do.

Question set format (JSON list):

    [
      {"q": "What is the refund window?",       "answerable": true},
      {"q": "How do I bake sourdough bread?",   "answerable": false}
    ]

`answerable: false` questions are the ones that matter. A gate is only worth
having if it refuses those while still answering the rest.

Usage
-----
    # inside backend/, with .env loaded
    .venv/bin/python scripts/eval_retrieval.py --questions eval/questions.json \
        [--collection <id-or-slug>] [--user-email you@example.com] \
        [--thresholds 0.40,0.45,0.50,0.55,0.60,0.65]

Exactly one scope is required: --collection or --user-email.
"""

from __future__ import annotations

import argparse
import json
import os
import sys
import time
import uuid
from pathlib import Path

BACKEND = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(BACKEND))

from dotenv import load_dotenv  # noqa: E402

load_dotenv(BACKEND / ".env")
os.environ.setdefault(
    "FASTEMBED_CACHE_PATH", str(BACKEND / ".cache" / "fastembed")
)

from sqlalchemy import text  # noqa: E402

from app.db import SyncSessionLocal  # noqa: E402
from app.services import (  # noqa: E402
    GLOBAL_TOP_K,
    MIN_PASSING_CHUNKS,
    MIN_SIMILARITY,
    _embeddings,
    _retrieve_hybrid_chunks,
)

DEFAULT_THRESHOLDS = [0.35, 0.40, 0.45, 0.50, 0.55, 0.60, 0.65, 0.70]


def resolve_scope(args) -> tuple[uuid.UUID | None, str | None, str]:
    with SyncSessionLocal() as s:
        if args.collection:
            row = s.execute(
                text(
                    "SELECT id, slug FROM collections "
                    "WHERE id = :v OR slug = :v LIMIT 1"
                ),
                {"v": args.collection},
            ).fetchone()
            if row is None:
                sys.exit(f"No such collection: {args.collection}")
            return None, row.id, f"collection:{row.slug}"

        row = s.execute(
            text("SELECT id, email FROM users WHERE lower(email) = :e LIMIT 1"),
            {"e": args.user_email.lower()},
        ).fetchone()
        if row is None:
            sys.exit(f"No such user: {args.user_email}")
        return row.id, None, f"user:{row.email}"


def corpus_size(user_id, collection_id) -> tuple[int, int]:
    with SyncSessionLocal() as s:
        if collection_id:
            where, params = "collection_id = :cid", {"cid": collection_id}
        else:
            where, params = "user_id = :uid", {"uid": user_id}
        chunks = s.execute(
            text(f"SELECT count(*) FROM chunks WHERE {where}"), params
        ).scalar_one()
        docs = s.execute(
            text(f"SELECT count(DISTINCT document_id) FROM chunks WHERE {where}"),
            params,
        ).scalar_one()
    return int(docs), int(chunks)


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--questions", required=True, type=Path)
    ap.add_argument("--collection")
    ap.add_argument("--user-email")
    ap.add_argument("--thresholds")
    ap.add_argument("--top-k", type=int, default=GLOBAL_TOP_K)
    args = ap.parse_args()

    if bool(args.collection) == bool(args.user_email):
        sys.exit("Pass exactly one of --collection / --user-email")

    questions = json.loads(args.questions.read_text())
    if not isinstance(questions, list) or not questions:
        sys.exit("Question set must be a non-empty JSON list")

    thresholds = (
        [float(x) for x in args.thresholds.split(",")]
        if args.thresholds
        else DEFAULT_THRESHOLDS
    )

    user_id, collection_id, scope_label = resolve_scope(args)
    docs, chunks = corpus_size(user_id, collection_id)
    print(f"scope          {scope_label}")
    print(f"corpus         {docs} documents · {chunks} chunks")
    print(f"top_k          {args.top_k}")
    print(f"deployment     MIN_SIMILARITY={MIN_SIMILARITY} "
          f"MIN_PASSING_CHUNKS={MIN_PASSING_CHUNKS}")
    print()

    embed = _embeddings()
    rows: list[dict] = []
    t0 = time.perf_counter()

    with SyncSessionLocal() as session:
        for item in questions:
            q = item["q"] if isinstance(item, dict) else str(item)
            answerable = bool(item.get("answerable", True)) if isinstance(item, dict) else True
            qt0 = time.perf_counter()
            results = _retrieve_hybrid_chunks(
                session=session,
                user_id=user_id,
                query_embedding=embed.embed_query(q),
                query=q,
                limit=args.top_k,
                collection_id=collection_id,
            )
            ms = int((time.perf_counter() - qt0) * 1000)
            scores = sorted((float(r[3]) for r in results), reverse=True)
            rows.append(
                {
                    "q": q,
                    "answerable": answerable,
                    "scores": scores,
                    "best": scores[0] if scores else None,
                    "ms": ms,
                    "top_source": results[0][2] if results else None,
                }
            )

    total_ms = int((time.perf_counter() - t0) * 1000)

    # ---- per-question detail -------------------------------------------------
    print(f"{'best':>6}  {'want':>5}  {'ms':>5}  question")
    print("-" * 78)
    for r in sorted(rows, key=lambda x: (x["best"] is None, -(x["best"] or 0))):
        best = f"{r['best']:.4f}" if r["best"] is not None else "  —  "
        want = "yes" if r["answerable"] else "NO"
        print(f"{best:>6}  {want:>5}  {r['ms']:>5}  {r['q'][:58]}")
    print()

    pos = [r for r in rows if r["answerable"]]
    neg = [r for r in rows if not r["answerable"]]

    def span(group: list[dict]) -> str:
        vals = [r["best"] for r in group if r["best"] is not None]
        if not vals:
            return "no hits"
        return (
            f"min {min(vals):.4f}  median {sorted(vals)[len(vals) // 2]:.4f}  "
            f"max {max(vals):.4f}"
        )

    print(f"answerable   n={len(pos):<3} {span(pos)}")
    print(f"unanswerable n={len(neg):<3} {span(neg)}")
    print()

    # ---- threshold sweep -----------------------------------------------------
    # For each candidate floor: would the gate have answered the answerable
    # questions, and refused the unanswerable ones?
    print(f"{'thresh':>7}  {'answered/ok':>12}  {'refused/bad':>12}  "
          f"{'leaked':>7}  {'lost':>5}")
    print("-" * 60)
    best_row = None
    for t in thresholds:
        answered_ok = sum(
            1
            for r in pos
            if sum(1 for s in r["scores"] if s >= t) >= MIN_PASSING_CHUNKS
        )
        refused_bad = sum(
            1
            for r in neg
            if sum(1 for s in r["scores"] if s >= t) < MIN_PASSING_CHUNKS
        )
        leaked = len(neg) - refused_bad   # answered when it should have refused
        lost = len(pos) - answered_ok     # refused when it could have answered
        marker = "  <- MIN_SIMILARITY" if abs(t - MIN_SIMILARITY) < 1e-9 else ""
        print(
            f"{t:>7.2f}  {answered_ok:>5}/{len(pos):<6}  "
            f"{refused_bad:>5}/{len(neg):<6}  {leaked:>7}  {lost:>5}{marker}"
        )
        # Prefer no leaks, then fewest lost answers.
        key = (leaked, lost)
        if best_row is None or key < best_row[0]:
            best_row = (key, t)

    print()
    if best_row and (len(pos) or len(neg)):
        (leaked, lost), t = best_row
        print(
            f"best on this set: {t:.2f}  (leaked {leaked}, lost {lost}) — "
            "a question set this small tunes a starting point, not a guarantee."
        )
    print(f"total {total_ms} ms for {len(rows)} questions")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
