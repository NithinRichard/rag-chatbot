from __future__ import annotations

import json
import logging
import os
import shutil
import uuid
from pathlib import Path
from typing import AsyncIterator

from fastembed import TextEmbedding
from langchain_community.document_loaders import PyPDFLoader
from langchain_community.vectorstores import FAISS
from langchain_core.documents import Document as LCDocument
from langchain_core.embeddings import Embeddings
from langchain_core.prompts import ChatPromptTemplate
from langchain_groq import ChatGroq
from langchain_text_splitters import RecursiveCharacterTextSplitter

logger = logging.getLogger(__name__)

DATA_DIR = Path(os.getenv("DATA_DIR", "backend/data")).resolve()
DATA_DIR.mkdir(parents=True, exist_ok=True)

CHAT_MODEL = os.getenv("GROQ_CHAT_MODEL", "llama-3.3-70b-versatile")
EMBED_MODEL_NAME = os.getenv("EMBED_MODEL_NAME", "BAAI/bge-small-en-v1.5")
CHUNK_SIZE = int(os.getenv("CHUNK_SIZE", "1000"))
CHUNK_OVERLAP = int(os.getenv("CHUNK_OVERLAP", "100"))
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

_vectorstore_cache: dict[tuple[str, str], FAISS] = {}
_embeddings_singleton: Embeddings | None = None


class LocalFastEmbed(Embeddings):
    """LangChain Embeddings adapter over `fastembed.TextEmbedding`.

    Bypasses the broken `FastEmbedEmbeddings` in langchain-community 0.3.x
    which does not assign its internal model under pydantic v2.
    """

    def __init__(self, model_name: str) -> None:
        self._model = TextEmbedding(model_name=model_name)

    def embed_documents(self, texts: list[str]) -> list[list[float]]:
        return [vec.tolist() for vec in self._model.embed(texts)]

    def embed_query(self, text: str) -> list[float]:
        return next(iter(self._model.embed([text]))).tolist()


class DocumentNotFoundError(Exception):
    pass


class EmptyPDFError(Exception):
    pass


def _require_groq_key() -> None:
    if not os.getenv("GROQ_API_KEY"):
        raise RuntimeError(
            "GROQ_API_KEY is not set. Get a free key at https://console.groq.com "
            "and put it in backend/.env."
        )


def _embeddings() -> Embeddings:
    global _embeddings_singleton
    if _embeddings_singleton is None:
        logger.info("Loading embedding model: %s", EMBED_MODEL_NAME)
        _embeddings_singleton = LocalFastEmbed(EMBED_MODEL_NAME)
    return _embeddings_singleton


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


def process_pdf(
    file_path: str | Path,
    filename: str,
    user_id: str,
) -> tuple[str, int]:
    """Load, split, embed, and persist a PDF under data/{user_id}/{doc_id}.

    Returns (doc_id, chunk_count). Deletes the source PDF after indexing.
    """
    src = Path(file_path)
    if not src.exists():
        raise FileNotFoundError(f"PDF not found at {src}")

    doc_id = uuid.uuid4().hex

    try:
        loader = PyPDFLoader(str(src))
        docs = loader.load()
        if not docs:
            raise EmptyPDFError("PDF contained no pages.")

        for d in docs:
            d.metadata["source"] = filename
            d.metadata["doc_id"] = doc_id

        non_empty = [d for d in docs if (d.page_content or "").strip()]
        total_chars = sum(len((d.page_content or "").strip()) for d in non_empty)
        logger.info(
            "PDF loaded: pages=%d non_empty=%d total_chars=%d file=%s user=%s",
            len(docs), len(non_empty), total_chars, filename, user_id,
        )
        if total_chars < 20:
            raise EmptyPDFError(
                "Could not extract text from this PDF. It looks like a scanned "
                "or image-only document — try a text-based PDF."
            )

        splitter = RecursiveCharacterTextSplitter(
            chunk_size=CHUNK_SIZE,
            chunk_overlap=CHUNK_OVERLAP,
            add_start_index=True,
        )
        splits = splitter.split_documents(non_empty)
        if not splits:
            raise EmptyPDFError(
                f"Extracted {total_chars} chars but produced no chunks."
            )

        vectorstore = FAISS.from_documents(
            documents=splits, embedding=_embeddings()
        )

        index_dir = _index_path(user_id, doc_id)
        index_dir.mkdir(parents=True, exist_ok=True)
        vectorstore.save_local(str(index_dir))
        _vectorstore_cache[(user_id, doc_id)] = vectorstore

        persisted_pdf = index_dir / "source.pdf"
        try:
            shutil.copyfile(src, persisted_pdf)
        except OSError as e:
            logger.warning("Failed to persist source PDF for doc=%s: %s", doc_id, e)

        logger.info(
            "Indexed user=%s doc_id=%s chunks=%d file=%s",
            user_id, doc_id, len(splits), filename,
        )
        return doc_id, len(splits)
    finally:
        try:
            if src.exists():
                src.unlink()
        except OSError as e:
            logger.warning("Failed to delete temp PDF %s: %s", src, e)


def delete_index(user_id: str, doc_id: str) -> None:
    """Remove the on-disk FAISS index and drop the cache entry."""
    _vectorstore_cache.pop((user_id, doc_id), None)
    index_dir = _index_path(user_id, doc_id)
    if index_dir.exists():
        for p in index_dir.iterdir():
            try:
                p.unlink()
            except OSError as e:
                logger.warning("Failed to delete %s: %s", p, e)
        try:
            index_dir.rmdir()
        except OSError as e:
            logger.warning("Failed to rmdir %s: %s", index_dir, e)


def _load_vectorstore(user_id: str, doc_id: str) -> FAISS:
    key = (user_id, doc_id)
    if key in _vectorstore_cache:
        return _vectorstore_cache[key]

    index_dir = _index_path(user_id, doc_id)
    if not index_dir.exists():
        raise DocumentNotFoundError(
            f"No index for user={user_id} doc_id={doc_id}"
        )

    vs = FAISS.load_local(
        str(index_dir),
        _embeddings(),
        allow_dangerous_deserialization=True,
    )
    _vectorstore_cache[key] = vs
    return vs


def _format_context(docs: list[LCDocument]) -> str:
    parts: list[str] = []
    for d in docs:
        page = d.metadata.get("page")
        src = d.metadata.get("source", "document")
        label = f"[{src}"
        if isinstance(page, int):
            label += f" p. {page + 1}"
        label += "] "
        parts.append(f"{label}{d.page_content}")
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
    vs = _load_vectorstore(user_id, doc_id)
    return vs.as_retriever(search_kwargs={"k": TOP_K}).invoke(question)


def _retrieve_global(user_id: str, doc_ids: list[str], question: str) -> list[LCDocument]:
    """Search every doc the user owns, merge by similarity score, take top N."""
    scored: list[tuple[float, LCDocument]] = []
    for did in doc_ids:
        try:
            vs = _load_vectorstore(user_id, did)
        except DocumentNotFoundError:
            logger.warning("Stale doc_id in DB, missing index: user=%s doc=%s", user_id, did)
            continue
        try:
            hits = vs.similarity_search_with_score(question, k=K_PER_DOC)
        except Exception as e:
            logger.exception("Similarity search failed for doc=%s: %s", did, e)
            continue
        for doc, score in hits:
            scored.append((float(score), doc))

    # FAISS L2: lower score == closer. Sort ascending, take top GLOBAL_TOP_K.
    scored.sort(key=lambda t: t[0])
    return [d for _, d in scored[:GLOBAL_TOP_K]]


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
        (
            "human",
            "Question:\n{question}\n\nAnswer:\n{answer}\n\nTitle:",
        ),
    ]
)


async def generate_conversation_title(question: str, answer: str) -> str | None:
    """Ask Groq for a short topical title. Returns None if anything goes wrong."""
    try:
        _require_groq_key()
    except RuntimeError:
        return None
    try:
        llm = ChatGroq(model=CHAT_MODEL, streaming=False, temperature=0.2)
        chain = _TITLE_PROMPT | llm
        result = await chain.ainvoke(
            {
                "question": question[:2000],
                "answer": answer[:2000],
            }
        )
        raw = getattr(result, "content", "") or ""
        title = raw.strip().strip("\"'").splitlines()[0].strip()
        # Drop trailing punctuation and keep within column limit.
        while title and title[-1] in ".!?,;:":
            title = title[:-1].rstrip()
        return title[:80] or None
    except Exception as e:
        logger.warning("Title generation failed: %s", type(e).__name__)
        return None


SSE_TERMINATOR = "data: [DONE]\n\n"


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
    yield {"sources": _sources_payload(retrieved)}

    try:
        _require_groq_key()
    except RuntimeError as e:
        yield {"error": str(e)}
        return

    llm = ChatGroq(model=CHAT_MODEL, streaming=True, temperature=0)
    chain = _prompt | llm

    try:
        async for chunk in chain.astream({"context": context, "input": question}):
            token = getattr(chunk, "content", "")
            if token:
                yield {"token": token}
    except Exception as e:
        logger.exception("LLM stream failed")
        yield {"error": f"LLM error: {type(e).__name__}"}


# ---------- Executive brief (one-click, any business / document set) ----------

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
    """Last N messages, capped by size (ORM ChatMessage or any object with role/content)."""
    lines: list[str] = []
    total = 0
    # chronological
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
        t = t[i + 3 :]
        if t.lstrip().lower().startswith("json"):
            nl = t.find("\n")
            t = t[nl + 1 :] if nl != -1 else t
        j = t.rfind("```")
        if j != -1:
            t = t[:j]
    s = t.find("{")
    e = t.rfind("}")
    if s == -1 or e == -1 or e <= s:
        raise ValueError("No JSON object in model output")
    return json.loads(t[s : e + 1])


def _sections_from_parsed(data: dict):
    from .schemas import ExecutiveBriefSections

    return ExecutiveBriefSections(
        title=(data.get("title") or "Executive brief")[:300],
        summary=str(data.get("summary") or "")[:4000],
        key_decisions=_as_str_list(data.get("key_decisions")),
        risks_and_blockers=_as_str_list(data.get("risks_and_blockers")),
        deadlines_and_action_items=_as_str_list(
            data.get("deadlines_and_action_items")
        ),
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

    _require_groq_key()
    llm = ChatGroq(model=CHAT_MODEL, streaming=False, temperature=0.1)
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
