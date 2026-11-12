from __future__ import annotations

import json
import logging
import os
import shutil
import threading
import uuid
import re
from pathlib import Path
from typing import AsyncIterator, NamedTuple

from fastembed import TextEmbedding
import pdfplumber
import pypdf
from langchain_core.documents import Document as LCDocument
from langchain_core.embeddings import Embeddings
from langchain_core.prompts import ChatPromptTemplate

from .db import AsyncSessionLocal, SyncSessionLocal
from .llm_provider import (
    active_model,
    active_provider,
    get_llm,
    require_llm_credentials,
)
from .models_db import Document
from sqlalchemy import text
from sqlalchemy.orm import Session
from sqlalchemy.dialects.postgresql import UUID as PG_UUID

logger = logging.getLogger(__name__)

DATA_DIR = Path(os.getenv("DATA_DIR", "backend/data")).resolve()
DATA_DIR.mkdir(parents=True, exist_ok=True)

CHAT_MODEL = os.getenv("GROQ_CHAT_MODEL", "llama-3.3-70b-versatile")
EMBED_MODEL_NAME = os.getenv("EMBED_MODEL_NAME", "BAAI/bge-small-en-v1.5")
EMBED_DIMENSION = int(os.getenv("EMBED_DIMENSION", "384"))
CHUNK_SIZE = int(os.getenv("CHUNK_SIZE", "800"))
CHUNK_OVERLAP = int(os.getenv("CHUNK_OVERLAP", "100"))
EMBED_BATCH_SIZE = int(os.getenv("EMBED_BATCH_SIZE", "128"))

# BGE v1.5 is an *asymmetric* retrieval model: its model card specifies an
# instruction prefix on the QUERY side only, and none on the passage side.
# Encoding both sides identically — which this code did until 27 Oct 2026 — is
# the symmetric/STS setting, and it measurably costs retrieval quality.
#
# Measured on the 6,705-record HODO work-log corpus, 41 labelled questions
# (eval/query_prefix_ab.py):
#
#     query encoding      recall@1   recall@5    MRR
#     plain (was)            19.5%      31.7%   0.252
#     prefixed (now)         26.8%      39.0%   0.309
#
# Because only the query side changes, the stored passage vectors stay valid —
# enabling this needs no re-index. Thresholds DO shift (the whole score range
# moves down slightly), so a collection's `min_similarity` must be re-checked
# after turning it on.
#
# Note: `fastembed.TextEmbedding.query_embed()` is a no-op for this model in
# fastembed 0.4.2 (returns a vector identical to `embed()`, cos = 1.0000), so
# the prefix has to be applied here rather than delegated to the library.
# Set EMBED_QUERY_PREFIX="" to disable for a symmetric model (e.g. all-MiniLM).
_DEFAULT_QUERY_PREFIX = (
    "Represent this sentence for searching relevant passages: "
    if "bge" in EMBED_MODEL_NAME.lower()
    else ""
)
EMBED_QUERY_PREFIX = os.getenv("EMBED_QUERY_PREFIX", _DEFAULT_QUERY_PREFIX)
# LLM providers enforce input/token limits (and Groq enforces TPM). Keep the
# retrieval context compact by default; can be tuned per deployment.
MAX_CHAT_CONTEXT_CHARS = int(os.getenv("MAX_CHAT_CONTEXT_CHARS", "12000"))
MAX_CHAT_CONTEXT_CHUNK_CHARS = int(os.getenv("MAX_CHAT_CONTEXT_CHUNK_CHARS", "1500"))
TOP_K = int(os.getenv("TOP_K", "4"))
K_PER_DOC = int(os.getenv("K_PER_DOC", "2"))
GLOBAL_TOP_K = int(os.getenv("GLOBAL_TOP_K", "6"))

# ---------- Answer-or-abstain ------------------------------------------------
# Retrieval always returns its top-k rows, however bad they are. Without a
# floor on relevance the model is handed the four least-bad chunks for *any*
# question and asked to answer from them — which is how a RAG endpoint ends up
# confidently answering from unrelated context. A metered endpoint that other
# software calls must either answer with citations or abstain with a number
# behind the decision.
#
# MIN_SIMILARITY is a cosine score against the embedding model, not a
# probability: bge-small has a high baseline, so unrelated text still scores
# ~0.40-0.50 and on-topic text ~0.70+. Measure before changing it —
# `scripts/eval_retrieval.py` prints the score distribution and abstain rate
# for a question set.
MIN_SIMILARITY = float(os.getenv("MIN_SIMILARITY", "0.55"))
# How many chunks must clear the floor for the answer to proceed. 1 is right
# for a precise corpus; raise it if single spurious hits are getting through.
MIN_PASSING_CHUNKS = int(os.getenv("MIN_PASSING_CHUNKS", "1"))
ABSTAIN_MESSAGE = os.getenv(
    "ABSTAIN_MESSAGE",
    "I could not find an answer to that in the indexed documents.",
)

SYSTEM_PROMPT = (
    "You are a helpful assistant. Answer the user's question based ONLY on the "
    "provided context. If the answer is not in the context, say 'I don't know'. "
    "When possible, cite the source filename and page number in the form "
    "(filename, p. N).\n\n"
    "Context:\n{context}"
)

_prompt = ChatPromptTemplate.from_messages(
    [("system", SYSTEM_PROMPT), ("human", "{input}")]
)

_embeddings_singleton: Embeddings | None = None
_embeddings_lock = threading.Lock()


class LocalFastEmbed(Embeddings):
    """LangChain Embeddings adapter over `fastembed.TextEmbedding`.

    Bypasses the broken `FastEmbedEmbeddings` in langchain-community 0.3.x
    which does not assign its internal model under pydantic v2.
    """

    def __init__(self, model_name: str) -> None:
        self._model = TextEmbedding(model_name=model_name)

    def embed_documents(self, texts: list[str]) -> list[list[float]]:
        out: list[list[float]] = []
        batch_size = max(1, EMBED_BATCH_SIZE)
        for i in range(0, len(texts), batch_size):
            batch = texts[i : i + batch_size]
            out.extend(vec.tolist() for vec in self._model.embed(batch))
        return out

    def embed_query(self, text: str) -> list[float]:
        # Query side only — passages are embedded bare. See EMBED_QUERY_PREFIX.
        return next(iter(self._model.embed([EMBED_QUERY_PREFIX + text]))).tolist()


class DocumentNotFoundError(Exception):
    pass


class EmptyPDFError(Exception):
    pass


class PDFTooLargeError(Exception):
    pass


class ProcessedPDF(NamedTuple):
    doc_id: str
    chunks: int
    page_count: int
    char_count: int


_CID_RE = re.compile(r"\(cid:\d+\)")


def _clean_extracted_text(text: str) -> str:
    """Normalize PDF-extracted text for indexing.

    Some PDFs (notably legal scans / embedded fonts) yield `(cid:NNN)` glyph
    placeholders from pdfplumber/pdfminer. Strip these so the LLM doesn't see
    encoded garbage and retrieval stays meaningful.
    """
    t = (text or "").replace("\x00", "")
    t = _CID_RE.sub(" ", t)
    t = " ".join(t.split())
    return t


def _require_groq_key() -> None:
    """Backwards-compatible shim — delegates to the pluggable LLM provider.

    Kept under the old name so any external callers / scripts continue to work.
    Validates whichever provider is active (Groq or Ollama).
    """
    require_llm_credentials()


def _embeddings() -> Embeddings:
    global _embeddings_singleton
    if _embeddings_singleton is None:
        with _embeddings_lock:
            if _embeddings_singleton is None:
                logger.info("Loading embedding model: %s", EMBED_MODEL_NAME)
                _embeddings_singleton = LocalFastEmbed(EMBED_MODEL_NAME)
    return _embeddings_singleton


def warmup_embeddings() -> None:
    """Load embedding weights before uploads so the model fetch doesn't run mid-request."""
    logger.info("Embedding warmup: fetching model %s if needed", EMBED_MODEL_NAME)
    emb = _embeddings()
    _ = emb.embed_query("warmup")
    logger.info("Embedding warmup: model ready")


def delete_index(user_id: str, doc_id: str) -> None:
    """Remove persisted on-disk files for (user, doc) — i.e. the source PDF dir."""
    try:
        doc_dir = _index_path(user_id, doc_id)
    except ValueError:
        return
    if doc_dir.exists():
        shutil.rmtree(doc_dir, ignore_errors=True)


def _chunk_text_with_overlap(text: str, chunk_size: int, overlap: int) -> list[str]:
    """Split text into chunks with overlap to preserve context across boundaries."""
    if not text.strip():
        return []

    if len(text) <= chunk_size:
        return [text.strip()]

    chunks = []
    start = 0

    while start < len(text):
        end = start + chunk_size

        # Try to break at a sentence boundary
        if end < len(text):
            search_start = max(start, end - 200)
            for i in range(end, search_start, -1):
                if text[i] in '.!?' and (i + 1 >= len(text) or text[i + 1] == ' '):
                    end = i + 1
                    break

        chunk = text[start:end].strip()
        if chunk:
            chunks.append(chunk)

        start = end - overlap
        if start >= len(text):
            break

    return chunks


def _store_chunks(
    session: Session,
    document_id: str,
    user_id: PG_UUID,
    chunks: list[tuple[str, int, int]],  # (text, page_num, chunk_index)
    embeddings: list[list[float]],
) -> None:
    """Bulk-insert all chunks+embeddings in a single execute call."""
    if len(chunks) != len(embeddings):
        raise ValueError("Number of chunks and embeddings must match")

    if not chunks:
        return

    chunk_data = [
        {
            "id": uuid.uuid4(),
            "document_id": document_id,
            "user_id": user_id,
            "text": chunk_text,
            "page_num": page_num,
            "chunk_index": chunk_idx,
            "embedding": embedding,
        }
        for (chunk_text, page_num, chunk_idx), embedding in zip(chunks, embeddings)
    ]

    stmt = text("""
        INSERT INTO chunks (id, document_id, user_id, text, page_num, chunk_index, embedding, created_at)
        VALUES (:id, :document_id, :user_id, :text, :page_num, :chunk_index, :embedding, NOW())
    """)
    session.execute(stmt, chunk_data)
    sync_chunk_collection(session, document_id, commit=False)
    session.commit()


def sync_chunk_collection(
    session: Session,
    document_id: str,
    commit: bool = True,
) -> int:
    """Copy `documents.collection_id` down onto that document's chunks.

    `chunks.collection_id` is denormalised so the retrieval scope stays one
    indexed predicate with no join (same reason `chunks.user_id` already is).
    Denormalised data has to be re-synced whenever the source changes, so this
    is called from two places: after indexing, and whenever a document is
    moved into or out of a collection. Returns the number of chunks updated.
    """
    result = session.execute(
        text("""
            UPDATE chunks
               SET collection_id = (
                   SELECT d.collection_id FROM documents d WHERE d.id = :doc_id
               )
             WHERE document_id = :doc_id
        """),
        {"doc_id": document_id},
    )
    if commit:
        session.commit()
    return result.rowcount or 0


def _scope_filter(
    user_id: PG_UUID | None,
    collection_id: str | None,
) -> tuple[str, dict]:
    """Build the retrieval scope predicate.

    Exactly one scope applies, and it is a hard boundary:

      * `collection_id` set -> rows in that collection only. The owner's own
        private documents are NOT reachable. This is what an API key bound to
        a collection gets, and it is why the boundary is enforceable rather
        than aspirational.
      * otherwise           -> rows owned by `user_id` only (legacy behaviour).

    Raises if neither is supplied, so an unscoped query can never be built by
    accident — a bug here would read the whole corpus.
    """
    if collection_id:
        return "c.collection_id = :collection_id", {"collection_id": collection_id}
    if user_id is None:
        raise ValueError("retrieval requires either a user_id or a collection_id")
    return "c.user_id = :user_id", {"user_id": user_id}


def _retrieve_similar_chunks(
    session: Session,
    user_id: PG_UUID | None,
    query_embedding: list[float],
    document_id: str | None = None,
    limit: int = TOP_K,
    collection_id: str | None = None,
) -> list[tuple[str, int, str, float, str]]:
    """Retrieve similar chunks using cosine vector similarity search."""
    embedding_str = "[" + ",".join(f"{x:.6f}" for x in query_embedding) + "]"

    query_filter, scope_params = _scope_filter(user_id, collection_id)
    params = {**scope_params, "limit": limit}
    if document_id:
        query_filter += " AND c.document_id = :document_id"
        params["document_id"] = document_id

    stmt = text(f"""
        SELECT
            c.text,
            c.page_num,
            d.filename as source,
            1 - (c.embedding <=> '{embedding_str}'::vector({EMBED_DIMENSION})) as similarity,
            c.document_id
        FROM chunks c
        JOIN documents d ON c.document_id = d.id
        WHERE {query_filter}
        ORDER BY c.embedding <=> '{embedding_str}'::vector({EMBED_DIMENSION})
        LIMIT :limit
    """)

    result = session.execute(stmt, params)
    return [
        (row.text, row.page_num, row.source, float(row.similarity), row.document_id)
        for row in result.fetchall()
    ]


_TSQ_WORD_RE = re.compile(r"[a-z0-9_]{3,}")

# HNSW is approximate. At pgvector's default `ef_search = 40` the index misses
# true neighbours, and the loss looks exactly like a weak embedding model —
# measured on the 6,705-record work-log corpus, 53 queries, top-5:
#
#     ef_search = 40  (default)  ->  97.0% of exact top-5
#     ef_search = 200            -> 100.0% of exact top-5
#
# At this corpus size an exact scan costs 211 ms against the index's 178 ms, so
# 200 is nearly free here and matters more as the corpus grows. Set
# HNSW_EF_SEARCH=0 to leave the server default alone.
HNSW_EF_SEARCH = int(os.getenv("HNSW_EF_SEARCH", "200"))


def _or_tsquery(query: str, max_terms: int = 24) -> str | None:
    """Build an OR-of-terms tsquery from free text.

    Why not `plainto_tsquery`, which this used until 27 Oct 2026: it ANDs every
    term, so a chunk had to contain *all* of them. On a question phrased in the
    asker's own words that essentially never happens — measured on the HODO
    work-log corpus, **41 of 41** labelled questions matched zero chunks, which
    means the keyword leg of this "hybrid" retriever contributed nothing at all
    and retrieval was silently vector-only. With OR the same questions match a
    median of 836 candidate chunks.

    OR is safe here for two reasons: `ts_rank_cd` ranks by how many of the
    terms a chunk covers and how close together they are, so broad recall does
    not become broad *ranking*; and RRF caps any single leg's contribution at
    1/(60+rank), so lexical noise cannot dominate the vector leg.

    Terms are reduced to `[a-z0-9_]` so the string is never injectable, even
    though it is also passed as a bound parameter. English stop words inside
    the chain are dropped by the text-search configuration, so they cost
    nothing; a query that is *entirely* stop words reduces to an empty tsquery,
    which simply matches no rows (Postgres raises a NOTICE, not an error).
    """
    words = _TSQ_WORD_RE.findall((query or "").lower())
    uniq = list(dict.fromkeys(words))[:max_terms]
    return " | ".join(uniq) if uniq else None


def _retrieve_hybrid_chunks(
    session: Session,
    user_id: PG_UUID | None,
    query_embedding: list[float],
    query: str,
    document_id: str | None = None,
    doc_ids: list[str] | None = None,
    limit: int = TOP_K,
    collection_id: str | None = None,
) -> list[tuple[str, int, str, float, str]]:
    """Retrieve chunks combining pgvector cosine similarity and PostgreSQL FTS using RRF."""
    # Format embedding for pgvector
    embedding_str = "[" + ",".join(f"{x:.6f}" for x in query_embedding) + "]"

    # Setup matching filters
    scope_sql, scope_params = _scope_filter(user_id, collection_id)
    filter_clauses = [scope_sql]
    params = dict(scope_params)

    if document_id:
        filter_clauses.append("c.document_id = :document_id")
        params["document_id"] = document_id
    elif doc_ids:
        filter_clauses.append("c.document_id = ANY(:doc_ids)")
        params["doc_ids"] = doc_ids

    filter_sql = " AND ".join(filter_clauses)

    # 1. Vector Search Query
    vector_limit = max(limit * 3, 50)
    vector_stmt = text(f"""
        SELECT
            c.id,
            c.text,
            c.page_num,
            d.filename as source,
            1 - (c.embedding <=> '{embedding_str}'::vector({EMBED_DIMENSION})) as similarity,
            c.document_id
        FROM chunks c
        JOIN documents d ON c.document_id = d.id
        WHERE {filter_sql}
        ORDER BY c.embedding <=> '{embedding_str}'::vector({EMBED_DIMENSION})
        LIMIT :vector_limit
    """)
    params_vector = {**params, "vector_limit": vector_limit}

    if HNSW_EF_SEARCH > 0:
        # Its own try/except on purpose: if this GUC is unknown (older
        # pgvector) the SET must not take the vector query down with it.
        # Sharing one try block would turn a tuning failure into retrieval
        # returning nothing at all, silently.
        # Transaction-scoped, so it cannot leak into another request's
        # connection when this one goes back to the pool.
        try:
            session.execute(text(f"SET LOCAL hnsw.ef_search = {HNSW_EF_SEARCH}"))
        except Exception as exc:
            logger.warning("could not set hnsw.ef_search: %s", exc)
            session.rollback()

    vector_results = []
    try:
        vector_results = session.execute(vector_stmt, params_vector).fetchall()
    except Exception as exc:
        logger.error("Vector search failed: %s", exc)

    # 2. FTS Keyword Query
    fts_results = []
    tsq = _or_tsquery(query)
    if tsq:
        fts_limit = max(limit * 3, 50)
        fts_stmt = text(f"""
            SELECT
                c.id,
                c.text,
                c.page_num,
                d.filename as source,
                ts_rank_cd(to_tsvector('english', c.text), to_tsquery('english', :tsq)) as rank_score,
                1 - (c.embedding <=> '{embedding_str}'::vector({EMBED_DIMENSION})) as similarity,
                c.document_id
            FROM chunks c
            JOIN documents d ON c.document_id = d.id
            WHERE {filter_sql} AND to_tsvector('english', c.text) @@ to_tsquery('english', :tsq)
            ORDER BY rank_score DESC
            LIMIT :fts_limit
        """)
        params_fts = {**params, "tsq": tsq, "fts_limit": fts_limit}
        try:
            fts_results = session.execute(fts_stmt, params_fts).fetchall()
        except Exception as exc:
            logger.warning("FTS query failed: %s", exc)

    # 3. Reciprocal Rank Fusion (RRF)
    K = 60
    rrf_scores = {}
    chunk_map = {}

    for rank, row in enumerate(vector_results, start=1):
        chunk_id = row.id
        rrf_scores[chunk_id] = rrf_scores.get(chunk_id, 0.0) + 1.0 / (K + rank)
        chunk_map[chunk_id] = {
            "text": row.text,
            "page_num": row.page_num,
            "source": row.source,
            "similarity": float(row.similarity),
            "document_id": row.document_id,
        }

    for rank, row in enumerate(fts_results, start=1):
        chunk_id = row.id
        rrf_scores[chunk_id] = rrf_scores.get(chunk_id, 0.0) + 1.0 / (K + rank)
        if chunk_id not in chunk_map:
            chunk_map[chunk_id] = {
                "text": row.text,
                "page_num": row.page_num,
                "source": row.source,
                # Keyword-only hits carry their real cosine score (the FTS
                # query computes it over its own small result set). Reporting
                # 0.0 here, as this did before, made every keyword-only hit
                # look maximally irrelevant — which the abstain gate would
                # then discard even when the chunk was a direct textual match.
                "similarity": float(row.similarity),
                "document_id": row.document_id,
            }

    # Sort by RRF score descending
    sorted_chunk_ids = sorted(rrf_scores.keys(), key=lambda cid: rrf_scores[cid], reverse=True)

    final_results = []
    for cid in sorted_chunk_ids[:limit]:
        info = chunk_map[cid]
        final_results.append((
            info["text"],
            info["page_num"],
            info["source"],
            info["similarity"],
            info["document_id"],
        ))

    return final_results


def _delete_document_chunks(session: Session, document_id: str) -> None:
    """Delete all chunks for a document."""
    session.execute(
        text("DELETE FROM chunks WHERE document_id = :document_id"),
        {"document_id": document_id},
    )
    session.commit()


def _safe_token(token: str) -> str:
    return "".join(c for c in token if c.isalnum() or c in ("-", "_"))


def _user_dir(user_id: str) -> Path:
    safe = _safe_token(user_id)
    if not safe:
        raise ValueError("Invalid user_id")
    return DATA_DIR / safe


def _index_path(user_id: str, doc_id: str) -> Path:
    safe_doc = _safe_token(doc_id)
    if not safe_doc:
        raise ValueError("Invalid doc_id")
    return _user_dir(user_id) / safe_doc


def pdf_path(user_id: str, doc_id: str) -> Path:
    """Absolute path to the stored source PDF for (user, doc)."""
    return _index_path(user_id, doc_id) / "source.pdf"


def _extract_pages_pypdf(src: Path) -> list[tuple[int, str]]:
    """Fast text extraction using pypdf (no layout analysis).

    Returns list of (1-based page_num, text) for pages with content.
    Falls back to empty string per page on any error.
    """
    pages: list[tuple[int, str]] = []
    try:
        reader = pypdf.PdfReader(str(src))
        for i, page in enumerate(reader.pages):
            try:
                raw = page.extract_text() or ""
            except Exception:
                raw = ""
            pages.append((i + 1, raw))
    except Exception as exc:
        logger.warning("pypdf extraction failed (%s), will fall back to pdfplumber", exc)
        return []
    return pages


def _extract_pages_pdfplumber(src: Path) -> list[tuple[int, str]]:
    """Slower but more accurate extraction using pdfplumber (layout-aware)."""
    pages: list[tuple[int, str]] = []
    with pdfplumber.open(src) as pdf:
        for i, page in enumerate(pdf.pages):
            try:
                raw = page.extract_text() or ""
                page.flush_cache()
            except Exception:
                raw = ""
            pages.append((i + 1, raw))
    return pages


def _extract_pages_ocr(src: Path) -> list[tuple[int, str]]:
    """OCR extraction using pdf2image and pytesseract."""
    pages: list[tuple[int, str]] = []
    try:
        from pdf2image import convert_from_path
        import pytesseract
    except ImportError as e:
        logger.error("Failed to import pdf2image or pytesseract: %s", e)
        return pages

    try:
        logger.info("Converting PDF pages to images for OCR...")
        # Convert at 150 DPI for a balance of speed and accuracy
        images = convert_from_path(str(src), dpi=150)
        for i, image in enumerate(images):
            logger.info("Running OCR on page %d/%d...", i + 1, len(images))
            try:
                raw = pytesseract.image_to_string(image) or ""
            except Exception as e:
                logger.warning("pytesseract failed on page %d: %s", i + 1, e)
                raw = ""
            pages.append((i + 1, raw))
    except Exception as exc:
        logger.error("OCR extraction failed: %s", exc)
    return pages


def process_pdf(
    file_path: str | Path,
    filename: str,
    user_id: str,
    doc_id: str | None = None,
) -> ProcessedPDF:
    """Stream-process PDF: extract → chunk → embed → store in rolling batches.

    Uses pypdf for fast text extraction; falls back to pdfplumber when pypdf
    yields no text (e.g. complex layout PDFs).
    Never holds more than FLUSH_EVERY chunks in memory at once.
    Handles any size PDF — no page or character limits.
    """
    src = Path(file_path)
    if not src.exists():
        raise FileNotFoundError(f"PDF not found at {src}")

    doc_id = doc_id or uuid.uuid4().hex
    FLUSH_EVERY = 100  # keep peak RAM low — 100 chunks ~ 10MB vs 500 chunks ~ 50MB

    try:
        logger.info(
            "PDF processing started: file=%s size_bytes=%d user=%s",
            filename, src.stat().st_size, user_id,
        )

        user_uuid = uuid.UUID(user_id)
        total_chars = 0
        total_chunks_stored = 0
        chunk_index = 0
        pending: list[tuple[str, int, int]] = []  # (text, page_num, chunk_idx)

        def flush(session: Session) -> None:
            nonlocal total_chunks_stored, pending
            if not pending:
                return
            texts = [c[0] for c in pending]
            embeddings = _embeddings().embed_documents(texts)
            _store_chunks(session, doc_id, user_uuid, pending, embeddings)
            total_chunks_stored += len(pending)
            pending = []  # free memory immediately

        # --- Fast path: try pypdf first (3-5× faster than pdfplumber) ---
        raw_pages = _extract_pages_pypdf(src)

        # Check if pypdf got meaningful text; if not, fall back to pdfplumber
        pypdf_chars = sum(len(t) for _, t in raw_pages)
        if pypdf_chars < 100 and raw_pages:
            logger.info(
                "pypdf yielded only %d chars, falling back to pdfplumber for %s",
                pypdf_chars, filename,
            )
            raw_pages = _extract_pages_pdfplumber(src)
        elif not raw_pages:
            logger.info("pypdf failed entirely, falling back to pdfplumber for %s", filename)
            raw_pages = _extract_pages_pdfplumber(src)

        # If we still have almost no text, fall back to OCR
        pdfplumber_chars = sum(len(t) for _, t in raw_pages)
        if pdfplumber_chars < 100:
            logger.info(
                "pdfplumber yielded only %d chars, falling back to OCR (tesseract) for %s",
                pdfplumber_chars, filename,
            )
            raw_pages = _extract_pages_ocr(src)

        page_count = len(raw_pages)
        logger.info("PDF opened: %d pages, streaming pipeline starting...", page_count)

        with SyncSessionLocal() as session:
            for i, (page_num, raw) in enumerate(raw_pages):
                page_text = _clean_extracted_text(raw)
                if not page_text.strip():
                    continue

                total_chars += len(page_text)

                for chunk in _chunk_text_with_overlap(page_text, CHUNK_SIZE, CHUNK_OVERLAP):
                    if chunk.strip():
                        pending.append((chunk.strip(), page_num, chunk_index))
                        chunk_index += 1

                # Flush when batch is full — embed + insert + free memory
                if len(pending) >= FLUSH_EVERY:
                    flush(session)
                    logger.info(
                        "Progress: page %d/%d | chunks stored: %d",
                        i + 1, page_count, total_chunks_stored,
                    )

            # Final leftover batch
            flush(session)

            if total_chunks_stored == 0:
                if total_chars < 20:
                    raise EmptyPDFError(
                        "Could not extract text from this PDF. "
                        "It may be a scanned or image-only document."
                    )
                raise EmptyPDFError(
                    f"Extracted {total_chars} chars but produced no chunks."
                )

            # Update document record
            document = session.get(Document, doc_id)
            if document:
                document.chunks = total_chunks_stored
                document.indexed_chunks = total_chunks_stored
                document.total_chunks = total_chunks_stored
                document.page_count = page_count
                document.char_count = total_chars
                document.status = "ready"
                document.error_message = None
                session.commit()
            else:
                logger.warning("Document record not found for doc_id=%s", doc_id)

        # Persist the source PDF at its permanent location so citations can
        # open it later (GET /documents/{id}/file). Moving also removes the
        # temp upload, honoring the "delete upload after embedding" rule.
        try:
            dest = pdf_path(user_id, doc_id)
            dest.parent.mkdir(parents=True, exist_ok=True)
            shutil.move(str(src), str(dest))
        except OSError as e:
            # Non-fatal: chat/search still work, only "open PDF" degrades.
            logger.warning(
                "Could not persist source PDF for doc=%s: %s", doc_id, e
            )

        logger.info(
            "PDF done: user=%s doc_id=%s chunks=%d pages=%d chars=%d file=%s",
            user_id, doc_id, total_chunks_stored, page_count, total_chars, filename,
        )

        return ProcessedPDF(
            doc_id=doc_id,
            chunks=total_chunks_stored,
            page_count=page_count,
            char_count=total_chars,
        )

    finally:
        # On failure the temp upload is still here — remove it. On success it
        # was already moved to its permanent location and no longer exists.
        try:
            if src.exists():
                src.unlink()
        except OSError as e:
            logger.warning("Failed to delete temp PDF %s: %s", src, e)


def index_text_record(
    user_id: str,
    text_body: str,
    title: str,
    collection_id: str | None = None,
    doc_id: str | None = None,
    external_id: str | None = None,
    group_key: str | None = None,
    site_key: str | None = None,
) -> ProcessedPDF:
    """Index a plain-text record — no PDF, no file on disk.

    The PDF-only upload path (`routes.py` rejects anything else) is what keeps
    the corpus that HODO actually has out of this system: ticket text, markdown
    SOPs, knowledge-base articles are all text, not documents. This is the
    primitive that lets a sync job put them in.

    `title` lands in `documents.filename` and is also what `page_num` 1 cites,
    so a retrieved chunk still names where it came from. Idempotency is the
    caller's business: pass a stable `doc_id` and the existing chunks are
    replaced rather than duplicated, which is what a re-run of a sync needs.

    `group_key` names the upstream parent this record is one piece of, when
    the sync knows of one. It changes nothing about indexing; it is what lets
    a later search return one hit per parent instead of five fragments of the
    same one. Leave it None when the records are genuinely independent.

    `site_key` names the customer site the record came from. It is not a
    coarser `group_key`: records sharing a site are genuinely distinct and are
    never merged. It exists so a caller can cap how many slots one site may
    occupy, on a corpus where one site supplies a third of the rows.
    """
    body = _clean_extracted_text(text_body or "")
    if not body.strip():
        raise ValueError("Cannot index an empty record")

    doc_id = doc_id or uuid.uuid4().hex
    user_uuid = uuid.UUID(user_id)
    pieces = _chunk_text_with_overlap(body, CHUNK_SIZE, CHUNK_OVERLAP)
    if not pieces:
        raise ValueError("Cannot index an empty record")

    with SyncSessionLocal() as session:
        # Re-indexing the same record must not leave the old chunks behind —
        # they would compete with the new ones in retrieval and both would be
        # returned as separate "sources" for the same underlying record.
        _delete_document_chunks(session, doc_id)
        session.execute(
            text("""
                INSERT INTO documents
                    (id, user_id, collection_id, filename, external_id,
                     group_key, site_key, chunks,
                     status, page_count, char_count, indexed_chunks,
                     total_chunks, intelligence_status, created_at)
                VALUES
                    (:id, :user_id, :collection_id, :filename, :external_id,
                     :group_key, :site_key,
                     :n, 'ready', 1, :chars, :n, :n, 'skipped', NOW())
                ON CONFLICT (id) DO UPDATE SET
                    filename = EXCLUDED.filename,
                    collection_id = EXCLUDED.collection_id,
                    external_id = EXCLUDED.external_id,
                    group_key = EXCLUDED.group_key,
                    site_key = EXCLUDED.site_key,
                    chunks = EXCLUDED.chunks,
                    status = 'ready',
                    char_count = EXCLUDED.char_count,
                    indexed_chunks = EXCLUDED.indexed_chunks,
                    total_chunks = EXCLUDED.total_chunks
            """),
            {
                "id": doc_id,
                "user_id": user_uuid,
                "collection_id": collection_id,
                "filename": title[:512],
                "external_id": (external_id or None) and external_id[:255],
                "group_key": (group_key or None) and group_key[:128],
                "site_key": (site_key or None) and site_key[:160],
                "n": len(pieces),
                "chars": len(body),
            },
        )
        session.commit()

        embeddings = _embeddings().embed_documents(pieces)
        _store_chunks(
            session,
            doc_id,
            user_uuid,
            [(p, 1, i) for i, p in enumerate(pieces)],
            embeddings,
        )

    return ProcessedPDF(
        doc_id=doc_id,
        chunks=len(pieces),
        page_count=1,
        char_count=len(body),
    )


def _overfetch_factor(dedupe_by_group: bool, max_per_site: int | None) -> int:
    """How many candidate chunks to pull per requested result.

    Each collapse step throws rows away after retrieval, so the pool has to be
    deep enough that `limit` rows survive it. The factors are deliberately
    coarse — they trade a wider index scan (measured at 167 ms for 40
    candidates, so a few milliseconds per extra multiple) against returning
    short, which is the worse failure because a reader cannot tell the
    difference between "nothing else matched" and "we over-collapsed".
    """
    factor = 4  # several chunks per record, before any collapsing
    if dedupe_by_group:
        factor = 8
    if max_per_site is not None:
        # The per-site cap bites hardest exactly where the corpus is skewed,
        # so it needs the deepest pool of the three.
        factor = 16 if dedupe_by_group else 12
    return factor


def search_chunks(
    query: str,
    user_id: str | None = None,
    collection_id: str | None = None,
    limit: int = TOP_K,
    min_similarity: float | None = None,
    dedupe_by_group: bool = False,
    max_per_site: int | None = None,
) -> dict:
    """Rank records against a query and return the scores. No LLM involved.

    This is retrieval without generation, and the distinction is the whole
    point: it makes no third-party call, so no indexed text leaves this box,
    and it costs one embedding plus one index lookup. A caller that needs
    "which existing records look like this one" — duplicate detection, prior
    art, routing — wants exactly this and never needed a generated answer.

    Results are collapsed to one row per source record, keeping its best
    chunk, because the question "which records match" is answered in records.

    `dedupe_by_group` collapses one step further, to one row per
    `documents.group_key` — the upstream parent several records share. It is
    opt-in so that no existing caller's results change: duplicate detection
    (`eval_duplicate_detection.py`) specifically wants every near-identical
    record back, and the public demo corpus has no groups at all. The page
    that lists prior work sets it, because there the repeats are the defect:
    26.8% of returned slots were a task already shown, and the slots they
    displaced were other customers.

    `max_per_site` caps how many hits one `documents.site_key` may supply.
    This is a different problem from `dedupe_by_group` and needs a separate
    lever: records from one site are genuinely distinct, so grouping them would
    be wrong, but on a corpus where one site supplies a third of the rows they
    still take most of the slots — and "has anyone else hit this" is not
    answered by naming one hospital five times. Records with no site recorded
    are never capped against each other: NULL is not a site.

    Suppressed records are not hidden silently — each surviving hit carries
    `group_size` and `site_size`, the number of records it stands for on each
    axis, so a caller can say "and 2 more entries on this task" or "and 3 more
    from this site" rather than quietly dropping them.
    """
    q = (query or "").strip()
    if not q:
        raise ValueError("search requires a query")

    with SyncSessionLocal() as session:
        user_uuid = uuid.UUID(user_id) if user_id and not collection_id else None
        query_embedding = _embeddings().embed_query(q)
        rows = _retrieve_hybrid_chunks(
            session=session,
            user_id=user_uuid,
            query_embedding=query_embedding,
            query=q,
            document_id=None,
            # Over-fetch: several chunks can belong to one record, and the
            # caller asked for `limit` records, not `limit` fragments.
            # De-duplicating by group discards further rows after that, so it
            # needs a deeper pool or it returns short — measured crowding is
            # ~27% of slots, and the extra headroom covers the tail where one
            # task supplies most of the candidates. Capping per site discards
            # more still, and discards it from the *densest* part of the pool,
            # so it needs more headroom again: one site holds ~32% of the
            # ticket corpus, and a query it dominates can supply most of the
            # candidates from that one site alone.
            limit=max(limit * _overfetch_factor(dedupe_by_group, max_per_site), limit),
            collection_id=collection_id,
        )

    threshold = MIN_SIMILARITY if min_similarity is None else float(min_similarity)
    best_by_doc: dict[str, dict] = {}
    for chunk_text_, page_num, source, sim, chunk_doc_id in rows:
        score = float(sim or 0.0)
        prev = best_by_doc.get(chunk_doc_id)
        if prev is None or score > prev["similarity"]:
            snippet = " ".join((chunk_text_ or "").split())
            best_by_doc[chunk_doc_id] = {
                "doc_id": chunk_doc_id,
                "source": source,
                "page": page_num,
                "similarity": round(score, 4),
                "snippet": snippet[:300] + ("…" if len(snippet) > 300 else ""),
            }

    ordered = sorted(
        best_by_doc.values(), key=lambda r: r["similarity"], reverse=True
    )
    best = ordered[0]["similarity"] if ordered else None
    above = [r for r in ordered if r["similarity"] >= threshold]

    # Attach the caller's own key for each hit, so the result can be resolved
    # against the system of record rather than against our opaque ids. This
    # runs over every candidate that cleared the floor rather than only the
    # `limit` that will be shown, because `group_key` is what decides which
    # those are — one query either way.
    if above:
        with SyncSessionLocal() as session:
            meta_rows = session.execute(
                text(
                    "SELECT id, external_id, group_key, site_key FROM documents "
                    "WHERE id = ANY(:ids)"
                ),
                {"ids": [r["doc_id"] for r in above]},
            ).all()
        meta_by_id = {r[0]: (r[1], r[2], r[3]) for r in meta_rows}
        for r in above:
            ext, grp, site = meta_by_id.get(r["doc_id"], (None, None, None))
            r["external_id"] = ext
            r["group_key"] = grp
            r["site_key"] = site

    collapsed = 0
    if dedupe_by_group:
        kept: list[dict] = []
        first_of_group: dict[str, dict] = {}
        for r in above:
            group = r.get("group_key")
            if not group:
                # No upstream parent recorded, so this record groups with
                # nothing. Collapsing all such rows together would merge
                # unrelated documents — exactly the wrong failure.
                r["group_size"] = 1
                kept.append(r)
                continue
            first = first_of_group.get(group)
            if first is None:
                first_of_group[group] = r
                r["group_size"] = 1
                kept.append(r)
            else:
                # `above` is score-ordered, so the row already kept is the
                # group's best. The rest become a count on it.
                first["group_size"] += 1
                collapsed += 1
        survivors = kept
    else:
        survivors = above

    # Per-site cap. Applied *after* group de-duplication so the two compose:
    # the group step decides which record represents each task, and this step
    # decides how many of those one site may contribute. Running it first
    # would let a site's quota be spent on three days of the same task.
    site_collapsed = 0
    if max_per_site is not None and max_per_site >= 1:
        capped: list[dict] = []
        per_site: dict[str, int] = {}
        reps: dict[str, dict] = {}
        for r in survivors:
            site = r.get("site_key")
            if not site:
                # No site recorded. These are not a site called "unknown" —
                # capping them together would hide unrelated customers behind
                # one row, which is the failure this feature exists to stop.
                r["site_size"] = 1
                capped.append(r)
                continue
            seen = per_site.get(site, 0)
            if seen < max_per_site:
                per_site[site] = seen + 1
                r["site_size"] = 1
                reps.setdefault(site, r)
                capped.append(r)
            else:
                # `survivors` is score-ordered, so the rows already kept are
                # this site's best. Count the rest onto the site's first row
                # rather than dropping them unrecorded.
                reps[site]["site_size"] += 1
                site_collapsed += 1
        survivors = capped

    passing = survivors[:limit]

    return {
        "matches": passing,
        "scanned": len(rows),
        "candidates": len(ordered),
        # Records suppressed because a higher-scoring record from the same
        # upstream parent was already returned. Counted over the candidates
        # that cleared the floor, so it is a floor itself, not a census of
        # every sibling in the corpus.
        "collapsed": collapsed,
        # Records withheld because their site had already supplied its
        # allowance. Always 0 unless `max_per_site` was set. Counted
        # separately from `collapsed` because the two mean different things to
        # a reader: a folded repeat adds nothing, a capped site does.
        "site_collapsed": site_collapsed,
        "best_similarity": best,
        "threshold": round(threshold, 4),
        # True when something was retrieved but nothing cleared the floor —
        # the caller can say "no prior match" with a number behind it instead
        # of showing its user four irrelevant rows.
        "below_threshold": bool(ordered) and not passing,
    }


def _format_context(docs: list[LCDocument]) -> str:
    parts: list[str] = []
    for d in docs:
        page = d.metadata.get("page")
        src = d.metadata.get("source", "document")
        label = f"[{src}"
        if isinstance(page, int):
            label += f" p. {page + 1}"
        label += "] "
        content = (d.page_content or "").strip()
        if MAX_CHAT_CONTEXT_CHUNK_CHARS > 0 and len(content) > MAX_CHAT_CONTEXT_CHUNK_CHARS:
            content = content[:MAX_CHAT_CONTEXT_CHUNK_CHARS].rstrip() + "…"
        parts.append(f"{label}{content}")
    return "\n\n---\n\n".join(parts)


def _sources_payload(docs: list[LCDocument]) -> list[dict]:
    out: list[dict] = []
    seen: set[tuple[str | None, int | None, str | None]] = set()
    for d in docs:
        page_raw = d.metadata.get("page")
        page = page_raw + 1 if isinstance(page_raw, int) else None
        src = d.metadata.get("source")
        doc_id = d.metadata.get("doc_id")
        key = (src, page, doc_id)
        if key in seen:
            continue
        seen.add(key)
        sim = d.metadata.get("similarity")
        out.append({
            "page": page,
            "source": src,
            "doc_id": doc_id,
            # Exposed so a calling application can see how well-grounded each
            # citation is, not just that a citation exists.
            "similarity": round(float(sim), 4) if sim is not None else None,
        })
    return out


def _retrieve_single(
    user_id: str | None,
    doc_id: str,
    question: str,
    collection_id: str | None = None,
) -> list[LCDocument]:
    """Retrieve relevant chunks for a single document using hybrid search."""
    with SyncSessionLocal() as session:
        user_uuid = uuid.UUID(user_id) if user_id and not collection_id else None
        query_embedding = _embeddings().embed_query(question)
        results = _retrieve_hybrid_chunks(
            session=session,
            user_id=user_uuid,
            query_embedding=query_embedding,
            query=question,
            document_id=doc_id,
            limit=TOP_K,
            collection_id=collection_id,
        )
        return [
            LCDocument(
                page_content=t,
                metadata={"source": source, "page": page_num - 1, "similarity": sim, "doc_id": chunk_doc_id},
            )
            for t, page_num, source, sim, chunk_doc_id in results
        ]


def _retrieve_global(
    user_id: str | None,
    doc_ids: list[str] | None,
    question: str,
    collection_id: str | None = None,
) -> list[LCDocument]:
    """Search a whole scope: either every document the user owns, or a collection.

    When `collection_id` is given, `doc_ids` is deliberately ignored — the
    collection itself is the boundary, so there is no caller-supplied document
    list to trust.
    """
    with SyncSessionLocal() as session:
        user_uuid = uuid.UUID(user_id) if user_id and not collection_id else None
        query_embedding = _embeddings().embed_query(question)
        results = _retrieve_hybrid_chunks(
            session=session,
            user_id=user_uuid,
            query_embedding=query_embedding,
            query=question,
            doc_ids=None if collection_id else doc_ids,
            limit=GLOBAL_TOP_K,
            collection_id=collection_id,
        )
        return [
            LCDocument(
                page_content=t,
                metadata={"source": source, "page": page_num - 1, "similarity": sim, "doc_id": chunk_doc_id},
            )
            for t, page_num, source, sim, chunk_doc_id in results
        ]


def sse_encode(payload: dict) -> str:
    """Serialize a structured event into an SSE frame."""
    return f"data: {json.dumps(payload, ensure_ascii=False)}\n\n"


_TITLE_PROMPT = ChatPromptTemplate.from_messages(
    [
        (
            "system",
            "You name chat threads. Given a user question and the assistant's "
            "answer, reply with a 3-6 word title that describes the topic. "
            "Title Case. No quotes. No trailing punctuation. No emojis.",
        ),
        ("human", "Question:\n{question}\n\nAnswer:\n{answer}\n\nTitle:"),
    ]
)


async def generate_conversation_title(question: str, answer: str) -> str | None:
    """Ask the active LLM for a short topical title. Returns None on failure."""
    try:
        require_llm_credentials()
    except RuntimeError:
        return None
    try:
        llm = get_llm(streaming=False, temperature=0.2)
        chain = _TITLE_PROMPT | llm
        result = await chain.ainvoke(
            {"question": question[:2000], "answer": answer[:2000]}
        )
        raw = getattr(result, "content", "") or ""
        title = raw.strip().strip("\"'").splitlines()[0].strip()
        while title and title[-1] in ".!?,;:":
            title = title[:-1].rstrip()
        return title[:80] or None
    except Exception as e:
        logger.warning("Title generation failed: %s", type(e).__name__)
        return None


SSE_TERMINATOR = "data: [DONE]\n\n"


def _safe_llm_error_message(exc: Exception) -> str:
    """Return a user-facing, non-sensitive error message for LLM API failures."""
    name = type(exc).__name__
    status = getattr(exc, "status_code", None)
    msg = (
        getattr(exc, "message", None)
        or getattr(exc, "detail", None)
        or str(exc)
        or ""
    )
    msg = " ".join(str(msg).split())
    if len(msg) > 300:
        msg = msg[:300].rstrip() + "…"
    if isinstance(status, int):
        return f"LLM error ({status}): {msg}" if msg else f"LLM error ({status}): {name}"
    return f"LLM error: {msg}" if msg and msg != name else f"LLM error: {name}"


def apply_similarity_gate(
    retrieved: list[LCDocument],
    min_similarity: float | None = None,
) -> tuple[list[LCDocument], float | None, float]:
    """Drop chunks that score below the relevance floor.

    Returns `(kept, best_similarity, threshold)`. `best_similarity` is the top
    score *before* filtering, so a caller can report how close the question
    came to clearing the bar — an abstain with no number attached is not
    actionable.
    """
    threshold = MIN_SIMILARITY if min_similarity is None else float(min_similarity)
    scores = [
        float(d.metadata.get("similarity") or 0.0) for d in retrieved
    ]
    best = max(scores) if scores else None
    if threshold <= 0:
        return list(retrieved), best, threshold
    kept = [
        d for d, s in zip(retrieved, scores) if s >= threshold
    ]
    return kept, best, threshold


async def stream_chat_events(
    user_id: str | None,
    question: str,
    doc_id: str | None = None,
    doc_ids_for_global: list[str] | None = None,
    collection_id: str | None = None,
    min_similarity: float | None = None,
) -> AsyncIterator[dict]:
    """Yield structured RAG events.

    Event shapes:
      {"sources": [...]}     — emitted once before tokens
      {"token": "..."}       — 0..N content chunks from the LLM
      {"abstained": true, …} — retrieval cleared nothing; machine-readable,
                               always followed by a terminal {"error": …}
      {"error": "..."}       — terminal error; no more events after
    """
    try:
        if doc_id:
            retrieved = _retrieve_single(
                user_id, doc_id, question, collection_id=collection_id
            )
        else:
            if not collection_id and not doc_ids_for_global:
                yield {"error": "No documents available. Upload a PDF first."}
                return
            retrieved = _retrieve_global(
                user_id, doc_ids_for_global, question, collection_id=collection_id
            )
    except DocumentNotFoundError:
        yield {"error": "Document not found."}
        return

    # Answer-or-abstain. Retrieval returning rows is not evidence that any of
    # them are relevant: top-k always fills up. Everything below the floor is
    # discarded, and if too little survives we refuse rather than answer from
    # weak context.
    passing, best_similarity, threshold = apply_similarity_gate(
        retrieved, min_similarity
    )
    if len(passing) < MIN_PASSING_CHUNKS:
        logger.info(
            "abstained: retrieved=%d passing=%d best=%.4f threshold=%.2f scope=%s",
            len(retrieved),
            len(passing),
            best_similarity if best_similarity is not None else -1.0,
            threshold,
            f"collection:{collection_id}" if collection_id else f"user:{user_id}",
        )
        yield {
            "abstained": True,
            "reason": "no_documents" if not retrieved else "below_threshold",
            "best_similarity": (
                round(best_similarity, 4) if best_similarity is not None else None
            ),
            "threshold": round(threshold, 4),
            "retrieved": len(retrieved),
            "passing": len(passing),
            "required": MIN_PASSING_CHUNKS,
        }
        # Terminal `error` frame too: it is what existing clients and the
        # message store already understand, so the refusal is displayed and
        # persisted instead of looking like an empty reply.
        yield {"error": ABSTAIN_MESSAGE}
        return

    retrieved = passing
    context = _format_context(retrieved)
    if MAX_CHAT_CONTEXT_CHARS > 0 and len(context) > MAX_CHAT_CONTEXT_CHARS:
        context = context[:MAX_CHAT_CONTEXT_CHARS]
    yield {"sources": _sources_payload(retrieved)}

    try:
        require_llm_credentials()
    except RuntimeError as e:
        yield {"error": str(e)}
        return

    llm = get_llm(streaming=True, temperature=0)
    chain = _prompt | llm

    try:
        async for chunk in chain.astream({"context": context, "input": question}):
            token = getattr(chunk, "content", "")
            if token:
                yield {"token": token}
    except Exception as e:
        logger.exception("LLM stream failed")
        yield {"error": _safe_llm_error_message(e)}


# ---------- Executive brief ---------------------------------------------------

BRIEF_RETRIEVAL_QUERY = (
    "Summarize key business decisions, financial or operational risks, deadlines, "
    "commitments, obligations, blockers, stakeholders, and unresolved questions "
    "relevant to executive or leadership review."
)

_BRIEF_SYSTEM = """You are a senior business analyst. You produce concise executive briefs \
for ANY industry (legal, finance, ops, product, sales, etc.).
Use the DOCUMENT EXCERPTS as the primary source of truth. Use the \
OPTIONAL CHAT TRANSCRIPT only as extra context; if it conflicts with \
the documents, trust the documents.
Return ONLY a single JSON object, no markdown fences, no commentary. \
Schema (all string arrays may be empty):
{
  "title": "short title, max 12 words",
  "summary": "2-5 sentences executive overview",
  "key_decisions": ["bullet strings"],
  "risks_and_blockers": ["bullet strings"],
  "deadlines_and_action_items": ["bullet strings"],
  "open_questions": ["bullet strings"],
  "key_takeaways": ["bullet strings"]
}
Be specific. If a section has no grounded content, use []."""

_BRIEF_JSON_PROMPT = ChatPromptTemplate.from_messages(
    [
        ("system", _BRIEF_SYSTEM),
        (
            "human",
            "DOCUMENT EXCERPTS:\n{context}\n\nOPTIONAL CHAT TRANSCRIPT:\n{dialogue}",
        ),
    ]
)


def _format_dialogue_for_brief(messages: list[object], max_chars: int = 12000) -> str:
    lines: list[str] = []
    total = 0
    for m in messages[-40:]:
        role = getattr(m, "role", "") or ""
        content = (getattr(m, "content", None) or "").strip()
        if not content:
            continue
        label = "User" if role == "user" else "Assistant"
        block = f"{label}: {content}\n"
        if total + len(block) > max_chars:
            lines.append("…[transcript truncated for length]")
            break
        lines.append(block)
        total += len(block)
    return "\n".join(lines).strip() or "(No chat messages in this thread yet.)"


def _as_str_list(val: object) -> list[str]:
    if val is None:
        return []
    if isinstance(val, list):
        return [str(x).strip() for x in val if str(x).strip()]
    if isinstance(val, str) and val.strip():
        return [val.strip()]
    return []


def _parse_llm_json_object(text: str) -> dict:
    """Extract a JSON object from model output (tolerates fences / prose)."""
    t = (text or "").strip()
    if "```" in t:
        i = t.find("```")
        t = t[i + 3:]
        if t.lstrip().lower().startswith("json"):
            nl = t.find("\n")
            t = t[nl + 1:] if nl != -1 else t
        j = t.rfind("```")
        if j != -1:
            t = t[:j]
    s = t.find("{")
    e = t.rfind("}")
    if s == -1 or e == -1 or e <= s:
        raise ValueError("No JSON object in model output")
    return json.loads(t[s: e + 1])


def _sections_from_parsed(data: dict):
    from .schemas import ExecutiveBriefSections

    return ExecutiveBriefSections(
        title=(data.get("title") or "Executive brief")[:300],
        summary=str(data.get("summary") or "")[:4000],
        key_decisions=_as_str_list(data.get("key_decisions")),
        risks_and_blockers=_as_str_list(data.get("risks_and_blockers")),
        deadlines_and_action_items=_as_str_list(data.get("deadlines_and_action_items")),
        open_questions=_as_str_list(data.get("open_questions")),
        key_takeaways=_as_str_list(data.get("key_takeaways")),
    )


async def generate_executive_brief(
    user_id: str,
    messages: list[object],
    doc_id: str | None = None,
    doc_ids_for_global: list[str] | None = None,
):
    """Build retrieval context + optional transcript, return (ExecutiveBriefSections, sources)."""
    from .schemas import ExecutiveBriefSections

    dialogue = _format_dialogue_for_brief(messages)

    try:
        if doc_id:
            retrieved = _retrieve_single(user_id, doc_id, BRIEF_RETRIEVAL_QUERY)
        else:
            ids = doc_ids_for_global or []
            if not ids:
                return (
                    ExecutiveBriefSections(
                        title="Nothing to brief yet",
                        summary="Upload at least one document to generate an "
                        "evidence-based executive brief.",
                    ),
                    [],
                )
            retrieved = _retrieve_global(user_id, ids, BRIEF_RETRIEVAL_QUERY)
    except DocumentNotFoundError:
        return (
            ExecutiveBriefSections(
                title="Document index missing",
                summary="Re-upload the document and try again.",
            ),
            [],
        )

    if not retrieved:
        return (
            ExecutiveBriefSections(
                title="Not enough to summarize",
                summary="No retrievable text matched a leadership-style brief. "
                "Try adding more content or ask a few questions in chat first.",
            ),
            [],
        )

    context = _format_context(retrieved)
    sources = _sources_payload(retrieved)

    require_llm_credentials()
    llm = get_llm(streaming=False, temperature=0.1)
    chain = _BRIEF_JSON_PROMPT | llm
    result = await chain.ainvoke(
        {
            "context": context[:24000],
            "dialogue": dialogue[:8000],
        }
    )
    raw_text = getattr(result, "content", "") or ""
    try:
        data = _parse_llm_json_object(raw_text)
        sections = _sections_from_parsed(data)
    except Exception as e:
        logger.warning("Brief JSON parse failed: %s", type(e).__name__)
        sections = ExecutiveBriefSections(
            title="Executive brief",
            summary=raw_text[:2000] if raw_text.strip() else "Could not parse structured brief.",
        )

    return sections, sources


# ---------- Auto document intelligence ---------------------------------------
#
# Runs once on the worker right after indexing succeeds. Produces a one-page
# executive summary, named entities, flagged risk phrases, and 5 suggested
# starter questions — so the user sees instant value before typing a word.

INTEL_MAX_CONTEXT_CHARS = int(os.getenv("INTEL_MAX_CONTEXT_CHARS", "16000"))
INTEL_SAMPLE_CHUNK_LIMIT = int(os.getenv("INTEL_SAMPLE_CHUNK_LIMIT", "24"))

# NOTE: LangChain's ChatPromptTemplate parses `{name}` placeholders out of every
# message string. The JSON schema below contains literal braces that are NOT
# template variables — they must be escaped as `{{` / `}}` so the renderer
# emits single braces to the LLM and does not try to bind `{ "document_type" ...`
# as a variable name. Earlier versions hit:
#   KeyError: 'Input to ChatPromptTemplate is missing variables {\'\\n  "document_type"\'}'
# Keep this escaping in place when editing the schema.
_INTEL_SYSTEM = """You are a senior document analyst. \
Read the DOCUMENT EXCERPTS below and produce a structured \
"instant intelligence" report aimed at a busy executive who has not yet \
read the document.

Return ONLY a single JSON object — no markdown fences, no prose around it.

Schema (every field required, arrays may be empty):
{{
  "document_type": "one short label (e.g. 'Master Services Agreement', \
'Quarterly Report', 'Research Paper', 'Lease', 'Policy Document', 'Resume')",
  "summary": "5-8 sentence executive summary covering purpose, parties, \
core terms / findings, and outcome. Plain English, no jargon.",
  "entities": {{
    "dates":         ["concrete dates / deadlines mentioned in the text"],
    "people":        ["named individuals with role if known"],
    "organizations": ["companies, agencies, parties, institutions"],
    "amounts":       ["money, percentages, quantities with units"],
    "locations":     ["cities, jurisdictions, addresses"],
    "obligations":   ["what each party must do — terse one-liners"]
  }},
  "risks": [
    {{
      "phrase":   "exact short phrase from the document that triggered the flag",
      "category": "liability | termination | penalty | confidentiality | \
indemnity | compliance | financial | other",
      "context":  "≤200 char surrounding sentence that gives context",
      "page":     <integer page number or null>,
      "severity": "low | medium | high"
    }}
  ],
  "suggested_questions": [
    "Exactly 5 sharp, document-grounded questions a reader would want \
answered first. Specific, not generic."
  ]
}}

Rules:
- Use ONLY information present in the excerpts. Do NOT invent dates, \
amounts, names, or page numbers.
- Skip a section gracefully (use []) if the document genuinely lacks it.
- For `risks`, focus on clauses that could create legal, financial, or \
operational exposure (liability, indemnity, termination, penalties, \
confidentiality breaches, compliance obligations).
- Pages in `risks[].page` MUST be one of the page numbers shown in the \
excerpts' "[source p. N]" labels.
"""

_INTEL_PROMPT = ChatPromptTemplate.from_messages(
    [
        ("system", _INTEL_SYSTEM),
        (
            "human",
            "FILENAME: {filename}\n\nDOCUMENT EXCERPTS:\n{context}",
        ),
    ]
)


def _sample_chunks_for_intelligence(
    user_id: str, doc_id: str
) -> list[LCDocument]:
    """Pull a representative sample of chunks across the document.

    We don't have one tight question for intelligence — we want broad coverage.
    Strategy: take the first N chunks (intro / parties / scope), the last few
    (signatures, schedules), and a stride sample from the middle.
    """
    with SyncSessionLocal() as session:
        user_uuid = uuid.UUID(user_id)
        stmt = text("""
            SELECT
                c.text,
                c.page_num,
                d.filename as source,
                c.chunk_index,
                c.document_id
            FROM chunks c
            JOIN documents d ON c.document_id = d.id
            WHERE c.user_id = :user_id AND c.document_id = :doc_id
            ORDER BY c.chunk_index ASC
        """)
        rows = session.execute(
            stmt, {"user_id": user_uuid, "doc_id": doc_id}
        ).fetchall()

    if not rows:
        return []

    total = len(rows)
    target = min(INTEL_SAMPLE_CHUNK_LIMIT, total)
    if total <= target:
        picked = list(range(total))
    else:
        # Always keep the first 3 and last 3, then stride-sample the middle.
        head = list(range(min(3, total)))
        tail = list(range(max(0, total - 3), total))
        middle_budget = max(0, target - len(head) - len(tail))
        middle_pool = list(range(3, max(3, total - 3)))
        if middle_budget and middle_pool:
            step = max(1, len(middle_pool) // middle_budget)
            middle = middle_pool[::step][:middle_budget]
        else:
            middle = []
        picked = sorted(set(head + middle + tail))

    docs: list[LCDocument] = []
    for idx in picked:
        row = rows[idx]
        docs.append(
            LCDocument(
                page_content=row.text,
                metadata={
                    "source": row.source,
                    "page": (row.page_num or 1) - 1,
                    "doc_id": row.document_id,
                },
            )
        )
    return docs


def _empty_intelligence_payload() -> dict:
    return {
        "document_type": None,
        "summary": "",
        "entities": {
            "dates": [],
            "people": [],
            "organizations": [],
            "amounts": [],
            "locations": [],
            "obligations": [],
        },
        "risks": [],
        "suggested_questions": [],
    }


_RISK_CATEGORIES = {
    "liability",
    "termination",
    "penalty",
    "confidentiality",
    "indemnity",
    "compliance",
    "financial",
    "other",
}
_RISK_SEVERITIES = {"low", "medium", "high"}


def _normalize_intelligence(data: dict, max_page: int | None) -> dict:
    """Coerce raw LLM JSON into our strict shape so the UI can rely on it."""

    out = _empty_intelligence_payload()

    doc_type = data.get("document_type")
    if isinstance(doc_type, str) and doc_type.strip():
        out["document_type"] = doc_type.strip()[:120]

    summary = data.get("summary")
    if isinstance(summary, str):
        out["summary"] = summary.strip()[:4000]

    raw_entities = data.get("entities") or {}
    if isinstance(raw_entities, dict):
        for key in out["entities"].keys():
            out["entities"][key] = [
                str(v).strip()[:240]
                for v in (raw_entities.get(key) or [])
                if isinstance(v, (str, int, float)) and str(v).strip()
            ][:20]

    raw_risks = data.get("risks") or []
    if isinstance(raw_risks, list):
        for risk in raw_risks[:30]:
            if not isinstance(risk, dict):
                continue
            phrase = str(risk.get("phrase") or "").strip()
            if not phrase:
                continue
            category = str(risk.get("category") or "other").strip().lower()
            if category not in _RISK_CATEGORIES:
                category = "other"
            severity = str(risk.get("severity") or "medium").strip().lower()
            if severity not in _RISK_SEVERITIES:
                severity = "medium"
            page = risk.get("page")
            try:
                page_int = int(page) if page is not None else None
            except (TypeError, ValueError):
                page_int = None
            if page_int is not None and max_page is not None:
                if page_int < 1 or page_int > max_page:
                    page_int = None
            context = str(risk.get("context") or "").strip()[:240]
            out["risks"].append({
                "phrase": phrase[:240],
                "category": category,
                "context": context,
                "page": page_int,
                "severity": severity,
            })

    raw_qs = data.get("suggested_questions") or []
    if isinstance(raw_qs, list):
        cleaned: list[str] = []
        seen: set[str] = set()
        for q in raw_qs:
            if not isinstance(q, (str, int, float)):
                continue
            t = str(q).strip()
            if not t:
                continue
            if not t.endswith("?"):
                t = t.rstrip(".") + "?"
            key = t.lower()
            if key in seen:
                continue
            seen.add(key)
            cleaned.append(t[:300])
            if len(cleaned) >= 5:
                break
        out["suggested_questions"] = cleaned

    return out


async def generate_document_intelligence(
    user_id: str,
    doc_id: str,
    filename: str,
    page_count: int | None = None,
) -> dict:
    """Run the LLM intelligence pass for a single document.

    Returns the structured payload dict. Raises RuntimeError on hard failures
    (missing LLM credentials, no extractable text) so the worker can record
    the error message on the document row.
    """
    chunks = _sample_chunks_for_intelligence(user_id, doc_id)
    if not chunks:
        raise RuntimeError(
            "No indexed text available for intelligence — document may be empty."
        )

    context = _format_context(chunks)
    if INTEL_MAX_CONTEXT_CHARS > 0 and len(context) > INTEL_MAX_CONTEXT_CHARS:
        context = context[:INTEL_MAX_CONTEXT_CHARS]

    require_llm_credentials()
    llm = get_llm(streaming=False, temperature=0.1)
    chain = _INTEL_PROMPT | llm

    result = await chain.ainvoke({"filename": filename, "context": context})
    raw_text = getattr(result, "content", "") or ""

    try:
        data = _parse_llm_json_object(raw_text)
    except Exception as exc:
        logger.warning(
            "Intelligence JSON parse failed for doc=%s: %s",
            doc_id,
            type(exc).__name__,
        )
        # Fall back to a summary-only payload rather than failing the whole
        # job. The user still gets something useful, and the queue won't
        # retry the LLM call.
        return {
            **_empty_intelligence_payload(),
            "summary": raw_text.strip()[:2000]
            or "Could not parse structured intelligence for this document.",
        }

    return _normalize_intelligence(data, max_page=page_count)