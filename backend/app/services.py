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
# LLM providers enforce input/token limits (and Groq enforces TPM). Keep the
# retrieval context compact by default; can be tuned per deployment.
MAX_CHAT_CONTEXT_CHARS = int(os.getenv("MAX_CHAT_CONTEXT_CHARS", "12000"))
MAX_CHAT_CONTEXT_CHUNK_CHARS = int(os.getenv("MAX_CHAT_CONTEXT_CHUNK_CHARS", "1500"))
TOP_K = int(os.getenv("TOP_K", "4"))
K_PER_DOC = int(os.getenv("K_PER_DOC", "2"))
GLOBAL_TOP_K = int(os.getenv("GLOBAL_TOP_K", "6"))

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
        return next(iter(self._model.embed([text]))).tolist()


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
    session.commit()


def _retrieve_similar_chunks(
    session: Session,
    user_id: PG_UUID,
    query_embedding: list[float],
    document_id: str | None = None,
    limit: int = TOP_K,
) -> list[tuple[str, int, str, float, str]]:
    """Retrieve similar chunks using cosine vector similarity search."""
    embedding_str = "[" + ",".join(f"{x:.6f}" for x in query_embedding) + "]"

    query_filter = "c.user_id = :user_id"
    params = {"user_id": user_id, "limit": limit}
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


def _retrieve_hybrid_chunks(
    session: Session,
    user_id: PG_UUID,
    query_embedding: list[float],
    query: str,
    document_id: str | None = None,
    doc_ids: list[str] | None = None,
    limit: int = TOP_K,
) -> list[tuple[str, int, str, float, str]]:
    """Retrieve chunks combining pgvector cosine similarity and PostgreSQL FTS using RRF."""
    # Format embedding for pgvector
    embedding_str = "[" + ",".join(f"{x:.6f}" for x in query_embedding) + "]"

    # Setup matching filters
    filter_clauses = ["c.user_id = :user_id"]
    params = {"user_id": user_id}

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

    vector_results = []
    try:
        vector_results = session.execute(vector_stmt, params_vector).fetchall()
    except Exception as exc:
        logger.error("Vector search failed: %s", exc)

    # 2. FTS Keyword Query
    fts_results = []
    if query.strip():
        fts_limit = max(limit * 3, 50)
        fts_stmt = text(f"""
            SELECT
                c.id,
                c.text,
                c.page_num,
                d.filename as source,
                ts_rank_cd(to_tsvector('english', c.text), plainto_tsquery('english', :query)) as rank_score,
                c.document_id
            FROM chunks c
            JOIN documents d ON c.document_id = d.id
            WHERE {filter_sql} AND to_tsvector('english', c.text) @@ plainto_tsquery('english', :query)
            ORDER BY rank_score DESC
            LIMIT :fts_limit
        """)
        params_fts = {**params, "query": query, "fts_limit": fts_limit}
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
                "similarity": 0.0,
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
        out.append({"page": page, "source": src, "doc_id": doc_id})
    return out


def _retrieve_single(user_id: str, doc_id: str, question: str) -> list[LCDocument]:
    """Retrieve relevant chunks for a single document using hybrid search."""
    with SyncSessionLocal() as session:
        user_uuid = uuid.UUID(user_id)
        query_embedding = _embeddings().embed_query(question)
        results = _retrieve_hybrid_chunks(
            session=session,
            user_id=user_uuid,
            query_embedding=query_embedding,
            query=question,
            document_id=doc_id,
            limit=TOP_K,
        )
        return [
            LCDocument(
                page_content=t,
                metadata={"source": source, "page": page_num - 1, "similarity": sim, "doc_id": chunk_doc_id},
            )
            for t, page_num, source, sim, chunk_doc_id in results
        ]


def _retrieve_global(user_id: str, doc_ids: list[str], question: str) -> list[LCDocument]:
    """Search across all documents the user owns using hybrid search."""
    with SyncSessionLocal() as session:
        user_uuid = uuid.UUID(user_id)
        query_embedding = _embeddings().embed_query(question)
        results = _retrieve_hybrid_chunks(
            session=session,
            user_id=user_uuid,
            query_embedding=query_embedding,
            query=question,
            doc_ids=doc_ids,
            limit=GLOBAL_TOP_K,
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


async def stream_chat_events(
    user_id: str,
    question: str,
    doc_id: str | None = None,
    doc_ids_for_global: list[str] | None = None,
) -> AsyncIterator[dict]:
    """Yield structured RAG events.

    Event shapes:
      {"sources": [...]}     — emitted once before tokens
      {"token": "..."}       — 0..N content chunks from the LLM
      {"error": "..."}       — terminal error; no more events after
    """
    try:
        if doc_id:
            retrieved = _retrieve_single(user_id, doc_id, question)
        else:
            if not doc_ids_for_global:
                yield {"error": "No documents available. Upload a PDF first."}
                return
            retrieved = _retrieve_global(user_id, doc_ids_for_global, question)
    except DocumentNotFoundError:
        yield {"error": "Document not found."}
        return

    if not retrieved:
        yield {"error": "No relevant content found in your documents."}
        return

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