#!/usr/bin/env python
"""Index plain-text records into a collection — tickets, SOPs, KB articles.

The upload path accepts PDFs only, which excludes almost everything an
organisation actually knows: ticket text, markdown runbooks, knowledge-base
articles. This is the generic side door.

Input is JSONL, one record per line:

    {"external_id": "hodonest-ticket-4316", "title": "Bill alignment issue",
     "text": "subject + body of the record ..."}

`external_id` makes the run idempotent: it is hashed to a stable document id,
so re-ingesting the same record replaces its chunks instead of adding a second
copy that would then compete with the first in retrieval.

Usage:
    .venv/bin/python scripts/ingest_records.py \
        --collection support-kb --input /path/records.jsonl [--limit N] [--dry-run]

Nothing here calls an LLM. Embedding is local, so no record text leaves the
machine during ingest.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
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

TAG_RE = re.compile(r"<[^>]+>")
WS_RE = re.compile(r"[ \t\r\f\v]+")


def clean(raw: str, max_chars: int) -> str:
    """Strip markup and collapse whitespace.

    Ticket descriptions are often whole HTML emails. Tags are noise that would
    be embedded as if it were meaning, and they inflate the chunk count.
    """
    txt = TAG_RE.sub(" ", raw or "")
    txt = (
        txt.replace("&nbsp;", " ")
        .replace("&amp;", "&")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", '"')
        .replace("&#39;", "'")
    )
    txt = WS_RE.sub(" ", txt)
    txt = re.sub(r"\n{3,}", "\n\n", txt)
    txt = txt.strip()
    return txt[:max_chars] if max_chars and len(txt) > max_chars else txt


def doc_id_for(external_id: str) -> str:
    """Stable 32-hex document id derived from the caller's own key."""
    return hashlib.sha256(external_id.encode("utf-8")).hexdigest()[:32]


def resolve_collection(slug_or_id: str) -> tuple[str, str]:
    with SyncSessionLocal() as s:
        row = s.execute(
            sql(
                "SELECT id, owner_user_id::text FROM collections "
                "WHERE id = :v OR slug = :v"
            ),
            {"v": slug_or_id},
        ).first()
    if row is None:
        sys.exit(f"No collection with id or slug {slug_or_id!r}")
    return row[0], row[1].replace("-", "")


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--collection", required=True, help="collection id or slug")
    ap.add_argument("--input", required=True, help="JSONL file of records")
    ap.add_argument("--limit", type=int, default=0)
    ap.add_argument("--max-chars", type=int, default=6000)
    ap.add_argument("--min-chars", type=int, default=25)
    ap.add_argument("--dry-run", action="store_true")
    args = ap.parse_args()

    collection_id, owner_id = resolve_collection(args.collection)

    records = []
    with open(args.input, encoding="utf-8") as fh:
        for line in fh:
            line = line.strip()
            if not line:
                continue
            r = json.loads(line)
            body = clean(r.get("text") or "", args.max_chars)
            if len(body) < args.min_chars:
                continue
            records.append(
                {
                    "external_id": str(r["external_id"]),
                    "title": (r.get("title") or r["external_id"])[:512],
                    "text": body,
                }
            )
            if args.limit and len(records) >= args.limit:
                break

    print(f"collection={collection_id} records={len(records)}")
    if args.dry_run:
        for r in records[:3]:
            print(f"  {r['external_id']}: {r['title'][:70]} ({len(r['text'])} chars)")
        return 0

    t0 = time.perf_counter()
    chunks = failed = 0
    for i, r in enumerate(records, 1):
        try:
            res = index_text_record(
                user_id=owner_id,
                text_body=r["text"],
                title=r["title"],
                collection_id=collection_id,
                doc_id=doc_id_for(r["external_id"]),
                external_id=r["external_id"],
            )
            chunks += res.chunks
        except Exception as e:  # keep going; one bad record must not stop a sync
            failed += 1
            print(f"  FAILED {r['external_id']}: {type(e).__name__}: {e}")
        if i % 200 == 0:
            print(f"  {i}/{len(records)} chunks={chunks} {time.perf_counter()-t0:.0f}s")

    with SyncSessionLocal() as s:
        # `collections.document_count` is derived at read time, not stored, so
        # there is nothing to re-stamp here — only a sanity read-back.
        total = s.execute(
            sql("SELECT count(*) FROM documents WHERE collection_id = :c"),
            {"c": collection_id},
        ).scalar_one()
    print(f"collection now holds {total} documents")

    dt = time.perf_counter() - t0
    print(
        f"done: indexed={len(records)-failed} failed={failed} chunks={chunks} "
        f"in {dt:.1f}s ({(len(records)-failed)/dt if dt else 0:.1f} rec/s)"
    )
    return 1 if failed and failed == len(records) else 0


if __name__ == "__main__":
    raise SystemExit(main())
