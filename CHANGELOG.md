# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/)
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

---

## [Unreleased]

### Added
- **Pluggable LLM provider** — switch between Groq (cloud) and Ollama (local,
  100% private) by setting `LLM_PROVIDER=groq|ollama`. New module
  `backend/app/llm_provider.py` centralises model construction; `services.py`
  no longer imports any provider directly.
- `/api/health` now reports `llm_provider` and `llm_model` so operators can
  verify which backend is live.
- Documentation: dedicated "Run 100% locally with Ollama" section in the
  README, including a `host.docker.internal` tip for Docker on Linux.
- `CONTRIBUTING.md`, `SECURITY.md`, `LICENSE` (MIT), and GitHub issue / PR
  templates for community-readiness.

### Changed
- `_require_groq_key()` in `services.py` is now a thin shim that delegates to
  `llm_provider.require_llm_credentials()`. Existing callers continue to work.
- README roadmap: Ollama support and password reset marked complete.
- Comparison table adds a "Local LLM (Ollama)" row.

### Dependencies
- Added `langchain-ollama==0.2.0` to `backend/requirements.txt`.

---

## [0.2.0] — 2026-05-15

### Added
- **Password reset via email** (Resend integration) — new endpoints
  `POST /api/auth/forgot-password` and `POST /api/auth/reset-password`,
  HTML email template, frontend `ForgotPasswordPage` and `ResetPasswordPage`.
- **Demo GIF & recording pipeline** — `docs/DEMO_RECORDING.md`,
  `scripts/record-demo.ps1`, and a Playwright spec
  (`frontend/e2e/demo-recording.spec.ts`) for reproducible demos.
- **Razorpay billing** — webhook handler, payment-link checkout flow,
  customer payment history table (`billing_payments`).
- **API keys** (`X-API-Key`) for programmatic access alongside JWT.
- **Per-user usage quotas** and in-memory rate limits on upload / chat /
  brief / share endpoints.
- **Admin UI** (`/admin`) and `/api/admin/*` endpoints for superusers
  (configured via `ADMIN_EMAILS`).
- **Privacy** and **Terms** pages on the frontend.
- Playwright E2E happy-path spec.

### Changed
- **Vector store moved to pgvector** in PostgreSQL (`chunks` table) — replaces
  the previous on-disk FAISS index. RAG retrieval now uses cosine distance
  via the `<=>` operator with an IVFFlat index.
- **Async indexing** — PDF processing runs in an RQ worker
  (`backend/worker_entrypoint.py`) instead of blocking the API process.
  Documents move queued → processing → ready / failed with SSE status stream.
- README rewritten to lead with the self-hosted privacy angle, includes badges,
  comparison table vs ChatPDF / NotebookLM / Anything LLM, troubleshooting,
  known limitations, and roadmap.

### Fixed
- README no longer claims FAISS as the vector store.

---

## [0.1.0] — Initial public-ready cut

### Added
- FastAPI backend with JWT auth (FastAPI-Users), SQLAlchemy 2 async + sync.
- React 18 + Vite + Tailwind v4 + TanStack Query frontend.
- PDF upload → FastEmbed (`BAAI/bge-small-en-v1.5`) → chunked retrieval →
  ChatGroq streaming answers with source citations (filename + page).
- Per-user document vaults; search a single doc or all ready docs.
- Conversations & message history persisted to Postgres.
- Executive brief generation with structured JSON sections.
- Shareable answers and shareable briefs (public links with revocation +
  expiry).
- Docker Compose stack (Postgres + pgvector image, Redis, backend, worker,
  frontend / Nginx).
- Alembic migrations applied on backend startup.

[Unreleased]: https://github.com/<owner>/<repo>/compare/v0.2.0...HEAD
[0.2.0]: https://github.com/<owner>/<repo>/compare/v0.1.0...v0.2.0
[0.1.0]: https://github.com/<owner>/<repo>/releases/tag/v0.1.0
