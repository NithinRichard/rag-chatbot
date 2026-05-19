# AI Document Search

> Your own private ChatPDF — 100% self-hosted, no data leaves your server.

Upload PDFs, ask questions, get **streaming answers with source citations** (filename + page). Multi-tenant: every user has a private vault, vector index, and persistent chat history. Built for teams and individuals who care about **data privacy**.

[![License: MIT](https://img.shields.io/badge/license-MIT-blue)]()
[![Docker Compose](https://img.shields.io/badge/docker-compose-blue)]()
[![FastAPI](https://img.shields.io/badge/FastAPI-0.100+-green)]()
[![React](https://img.shields.io/badge/React-18-61DAFB)]()
[![pgvector](https://img.shields.io/badge/pgvector-PostgreSQL-336791)]()

### Demo walkthrough

![Upload a PDF, ask questions, streaming answers with source citations (filename · page)](./docs/demo.gif)

**To record or refresh:** [docs/DEMO_RECORDING.md](./docs/DEMO_RECORDING.md) — automated (`scripts/record-demo.ps1` + ffmpeg) or manual (ScreenToGif / Kap).

**Full reference:** [DOCUMENTATION.md](./DOCUMENTATION.md) (architecture, API, migrations, env, gaps).

---

## Why this project?

Most document chat tools send your files to third-party servers. This one doesn't.

| | AI Document Search | ChatPDF | NotebookLM | Anything LLM |
|--|--|--|--|--|
| **Self-hosted** | ✅ | ❌ | ❌ | ✅ |
| **Local LLM (Ollama)** | ✅ | ❌ | ❌ | ✅ |
| **Multi-tenant** | ✅ | ❌ | ❌ | Partial |
| **pgvector (no extra infra)** | ✅ | ❌ | ❌ | ❌ |
| **Built-in billing** | ✅ | N/A | N/A | ❌ |
| **API key access** | ✅ | ❌ | ❌ | ✅ |
| **Open source** | ✅ | ❌ | ❌ | ✅ |

---

## Stack

| Layer | Tech |
|-------|------|
| **Backend** | FastAPI, SQLAlchemy 2 (async + sync), Alembic, FastAPI-Users (JWT), Pydantic v2 |
| **RAG** | **pgvector** in PostgreSQL (`chunks` table), **FastEmbed** (`BAAI/bge-small-en-v1.5`), pypdf + pdfplumber, LangChain |
| **LLM** | Pluggable via `LLM_PROVIDER` — **Groq** (cloud) or **Ollama** (local, 100% private) |
| **Jobs** | **Redis** + **RQ** worker (PDF indexing off the API process) |
| **Frontend** | React 18, Vite, TypeScript, Tailwind CSS v4, TanStack Query, React Router, Framer Motion, react-markdown |
| **Billing** | **Razorpay** (payment links + webhooks); optional for self-host |
| **Deploy** | Docker Compose: **Postgres (pgvector)**, **Redis**, **backend**, **worker**, **frontend (Nginx)** |

---

## Features

- PDF upload → **async indexing** (queued → processing → ready / failed) with status polling and **SSE** status stream.
- **Streaming chat** (SSE) with optional **source chips**; regenerate last answer or edit the last question.
- **Pluggable LLM** — flip a single env var (`LLM_PROVIDER`) to switch between **Groq** (cloud) and **Ollama** (local). No code changes, no cloud lock-in.
- **Search one document** or **all ready documents** in the vault.
- **API keys** (`X-API-Key`) for programmatic access alongside JWT.
- **Usage quotas** (free vs pro): requests, documents, storage, per-upload size caps.
- **In-memory rate limits** on upload / chat / brief / share (tunable via env).
- **Share** answers and **executive briefs** (public links).
- **Razorpay** checkout + webhook path for upgrading to **pro** (configure keys to enable).
- **Admin** UI + `/api/admin/*` for superusers (`ADMIN_EMAILS`).
- Settings (theme, usage stats, billing entrypoints), legal pages (privacy / terms).
- **Keyboard shortcuts**: `⌘K` / `Ctrl+K` focus composer, `⌘/` / `Ctrl+/` toggle search-all, `Esc` to dismiss.

---

## Quick start

```bash
cp backend/.env.example backend/.env
```

Edit `backend/.env` — at minimum set **`GROQ_API_KEY`** and a strong **`JWT_SECRET`**.  
Docker Compose injects **`DATABASE_URL`** and **`REDIS_URL`** for services; your `.env` is still used for secrets and tuning.

```bash
docker compose up -d --build
```

| URL | Purpose |
|-----|---------|
| **http://localhost:8080** | Web app (Nginx) |
| **http://localhost:8000** | API |
| **http://localhost:8000/docs** | OpenAPI (Swagger) |
| **localhost:5432** | Postgres |
| **localhost:6380** | Redis (host port → container 6379) |

---

## Run 100% locally with Ollama

No cloud, no API keys, no data leaving your box. Great for privacy-sensitive work
(legal, medical, internal docs) and offline demos.

```bash
# 1. Install Ollama (https://ollama.com) and pull a model
ollama pull llama3.1

# 2. In backend/.env switch the provider
LLM_PROVIDER=ollama
OLLAMA_BASE_URL=http://host.docker.internal:11434  # from inside Docker
OLLAMA_MODEL=llama3.1

# 3. Restart and you're done
docker compose up -d --force-recreate backend worker
```

Verify which backend is active at any time:

```bash
curl http://localhost:8000/api/health
# → { "llm_provider": "ollama", "llm_model": "llama3.1", ... }
```

> **Tip:** On Linux hosts, replace `host.docker.internal` with your host LAN IP
> (or add `extra_hosts: ["host.docker.internal:host-gateway"]` to the backend
> service in `docker-compose.yml`).

---

## Project layout

```
backend/
  alembic/             # migrations (incl. pgvector + chunks)
  app/
    main.py            # lifespan: migrations + embedding warmup
    routes.py          # documents, chat (SSE), billing, account, …
    routes_api_keys.py
    routes_admin.py
    services.py        # PDF pipeline, embeddings, retrieval, streaming
    indexing_jobs.py   # RQ worker job
    indexing_queue.py
    auth.py, quotas.py, rate_limit.py, stripe_service.py  # Razorpay integration
  scripts/             # smoke tests, reset_user_password, …
  worker_entrypoint.py # RQ worker entry (Redis keepalive)
frontend/
  src/                 # pages, components, hooks, lib/api
  nginx.conf           # SPA + /api → backend:8000
docker-compose.yml
DOCUMENTATION.md       # full technical doc
```

---

## Environment (summary)

| Var | Purpose |
|-----|---------|
| `LLM_PROVIDER` | `groq` (default) or `ollama` — picks the chat model backend |
| `GROQ_API_KEY` | Required when `LLM_PROVIDER=groq` |
| `OLLAMA_BASE_URL` / `OLLAMA_MODEL` | Used when `LLM_PROVIDER=ollama` (defaults: `http://localhost:11434`, `llama3.1`) |
| `JWT_SECRET` | JWT signing |
| `ADMIN_EMAILS` | Comma-separated superuser emails |
| `DATABASE_URL` | Used on host / overrides; compose sets DB URL inside containers |
| `REDIS_URL` | Same pattern for Redis |
| `RESEND_API_KEY`, `EMAIL_FROM`, `FRONTEND_URL` | Password reset email delivery |
| `RAZORPAY_*` | Billing (optional) |

See **`backend/.env.example`** for chunk limits, embedding model, `CORS_ORIGINS`, `SKIP_EMBEDDING_WARMUP`, etc.

---

## Migrations

The **backend** runs **`alembic upgrade head`** on startup. Manual:

```bash
docker compose exec backend alembic upgrade head
docker compose exec backend alembic revision --autogenerate -m "describe change"
```

---

## Troubleshooting

**Backend fails to start**
- Check `GROQ_API_KEY` and `JWT_SECRET` are set in `backend/.env`.
- Ensure Docker has enough memory (recommended: 4GB+) for embedding warmup. Set `SKIP_EMBEDDING_WARMUP=true` to skip on first run.

**Indexing stuck at "processing"**
- The `worker` service may have crashed. Check logs: `docker compose logs worker`.
- Redis connection issues will stall the queue — verify `REDIS_URL` is reachable.

**pgvector extension missing**
- Make sure you're using the `pgvector/pgvector:pg16` image (default in `docker-compose.yml`), not a plain Postgres image.

**CORS errors in browser**
- Set `CORS_ORIGINS` in `.env` to your frontend origin (e.g. `http://localhost:8080`).

**Password reset email never arrives**
- Put `EMAIL_FROM` in **double quotes** if it contains spaces, e.g. `EMAIL_FROM="AI Document Search <onboarding@resend.dev>"`. You cannot send from a personal `@gmail.com` address — use Resend’s test sender or a **verified domain** in the Resend dashboard.
- After editing `backend/.env`, **recreate** the API container so variables reload: `docker compose up -d --force-recreate backend` (restart alone often keeps old env).
- Test delivery: `docker compose exec backend python scripts/resend_smoke.py your@email.com`

---

## Known Limitations

These are not bugs — they are known gaps planned for future releases:

- **Password reset** uses **Resend** (`RESEND_API_KEY`, `EMAIL_FROM`, `FRONTEND_URL`); verify your domain in Resend. The dev script `scripts/reset_user_password.py` still works without email.

- **Email verification** at signup is not exposed (FastAPI-Users hooks exist but no verification email flow).
- **Razorpay is India-only** — international billing requires adding Stripe support.
- **No Razorpay customer portal** equivalent to Stripe's hosted portal.
- **Scanned PDFs** (image-only) are not supported yet — OCR is not in the pipeline.

---

## Roadmap

- [x] Password reset via email (Resend)
- [x] Pluggable LLM — Groq + Ollama (local, fully private)
- [ ] Email verification at signup (SMTP / Resend)
- [ ] OpenAI / Gemini / Anthropic providers (extend `llm_provider.py`)
- [ ] Hybrid search (BM25 + vector) for better recall
- [ ] OCR support for scanned PDFs
- [ ] Team / workspace support (shared vaults, per-seat billing)
- [ ] Stripe support for international billing
- [ ] Embeddable chat widget (iframe / JS snippet)
- [ ] One-click deploy (Railway / Render)

---

## Contributing

Contributions, issues, and feature requests are welcome.

- Read [**CONTRIBUTING.md**](./CONTRIBUTING.md) for dev setup, code style, and
  the PR checklist.
- Browse issues labelled **`good first issue`** if you're new — they're scoped
  and reviewed quickly.
- Security-sensitive reports: see [**SECURITY.md**](./SECURITY.md) — please do
  **not** open a public issue.
- See [**CHANGELOG.md**](./CHANGELOG.md) for what's shipped recently.

If you find this useful, **star the repo** ⭐ — it helps others discover it.

---

## License

[MIT](./LICENSE) © 2026 AI Document Search contributors.