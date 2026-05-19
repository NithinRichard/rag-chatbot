"""
llm_provider.py — Pluggable chat LLM factory for AI Document Search.

A single `get_llm()` helper returns the appropriate LangChain `BaseChatModel`
based on the `LLM_PROVIDER` environment variable. The rest of the application
should never instantiate a provider class directly — always go through here.

Supported providers
-------------------
- ``groq``   (default, cloud) — uses `langchain_groq.ChatGroq`.
                Env: GROQ_API_KEY, GROQ_CHAT_MODEL.
- ``ollama`` (local, fully private) — uses `langchain_ollama.ChatOllama`.
                Env: OLLAMA_BASE_URL (default http://localhost:11434),
                     OLLAMA_MODEL    (default llama3.1).

Why a module of its own?
------------------------
- One place to add OpenAI / Gemini / Anthropic later (just extend the match block).
- `services.py` stays free of provider-specific imports — keeps it readable.
- Lets us delay importing the Ollama SDK until it is actually selected, so the
  Groq-only deployment path keeps installing a minimal dependency set.
"""
from __future__ import annotations

import logging
import os
from typing import Any

from langchain_core.language_models.chat_models import BaseChatModel

logger = logging.getLogger(__name__)


# ── env helpers ───────────────────────────────────────────────────────────────

def _provider() -> str:
    raw = (os.getenv("LLM_PROVIDER") or "groq").strip().lower()
    if raw not in {"groq", "ollama"}:
        logger.warning(
            "Unknown LLM_PROVIDER=%r — falling back to 'groq'. "
            "Supported: groq, ollama.",
            raw,
        )
        return "groq"
    return raw


def _groq_model() -> str:
    return os.getenv("GROQ_CHAT_MODEL", "llama-3.3-70b-versatile")


def _ollama_base_url() -> str:
    return os.getenv("OLLAMA_BASE_URL", "http://localhost:11434").rstrip("/")


def _ollama_model() -> str:
    return os.getenv("OLLAMA_MODEL", "llama3.1")


# ── provider builders ────────────────────────────────────────────────────────

def _build_groq(streaming: bool, temperature: float, **extra: Any) -> BaseChatModel:
    if not os.getenv("GROQ_API_KEY"):
        raise RuntimeError(
            "LLM_PROVIDER=groq but GROQ_API_KEY is not set. "
            "Get a free key at https://console.groq.com and put it in backend/.env, "
            "or switch to a local model with LLM_PROVIDER=ollama."
        )
    from langchain_groq import ChatGroq

    return ChatGroq(
        model=_groq_model(),
        streaming=streaming,
        temperature=temperature,
        **extra,
    )


def _build_ollama(streaming: bool, temperature: float, **extra: Any) -> BaseChatModel:
    try:
        from langchain_ollama import ChatOllama
    except ImportError as exc:
        raise RuntimeError(
            "LLM_PROVIDER=ollama but the langchain-ollama package is not installed. "
            "Run: pip install langchain-ollama"
        ) from exc

    base_url = _ollama_base_url()
    model = _ollama_model()
    logger.info(
        "Ollama LLM ready (base_url=%s, model=%s, streaming=%s)",
        base_url,
        model,
        streaming,
    )
    # `streaming` is honored automatically by ChatOllama via .astream(); we still
    # pass `temperature` so deterministic generations behave the same as Groq.
    return ChatOllama(
        base_url=base_url,
        model=model,
        temperature=temperature,
        **extra,
    )


# ── public API ────────────────────────────────────────────────────────────────

def get_llm(
    *,
    streaming: bool = False,
    temperature: float = 0.0,
    **extra: Any,
) -> BaseChatModel:
    """Return a ready-to-use chat model for the configured LLM_PROVIDER.

    Parameters
    ----------
    streaming:    if True, return a model that supports token-streaming (.astream()).
    temperature:  passed through to the underlying provider.
    extra:        forwarded verbatim to the provider class — use for provider-specific
                  knobs (max_tokens, top_p, num_ctx, ...).
    """
    provider = _provider()
    if provider == "ollama":
        return _build_ollama(streaming=streaming, temperature=temperature, **extra)
    return _build_groq(streaming=streaming, temperature=temperature, **extra)


def require_llm_credentials() -> None:
    """Validate provider configuration without instantiating the client.

    Raises RuntimeError with a user-facing message when the active provider
    is missing required credentials or packages. Safe to call on every request.
    """
    provider = _provider()
    if provider == "groq":
        if not os.getenv("GROQ_API_KEY"):
            raise RuntimeError(
                "GROQ_API_KEY is not set. Get a free key at https://console.groq.com "
                "and put it in backend/.env, or switch to LLM_PROVIDER=ollama."
            )
        return
    if provider == "ollama":
        try:
            import langchain_ollama  # noqa: F401
        except ImportError as exc:
            raise RuntimeError(
                "LLM_PROVIDER=ollama but the langchain-ollama package is not installed. "
                "Run: pip install langchain-ollama"
            ) from exc
        return


def active_provider() -> str:
    """Lowercase name of the active provider — useful for /api/health and logs."""
    return _provider()


def active_model() -> str:
    """Model id currently in use for the active provider."""
    return _ollama_model() if _provider() == "ollama" else _groq_model()
