# AI Document Search — Project Documentation

This document describes **what is in the repository today**: architecture, features, configuration, and how the pieces fit together. It reflects the codebase as of the last update to this file (see git history for finer-grained changes).

---

## 1. Product overview

**AI Document Search** is a **multi-tenant RAG (retrieval-augmented generation)** web application. Each user has a private **document vault** (PDFs), **vector-indexed chunks** in PostgreSQL (**pgvector**), and **persistent chat** scoped to one document or to **all ready documents**. Answers stream over **SSE** with optional **source citations** (filename and page).

The stack is suitable for **self-hosting** or as the core of a **SaaS-style** product: **auth**, **usage quotas**, **optional Razorpay billing**, **admin APIs**, **API keys**, and **public share links**.

---

## 2. High-level architecture

```mermaid
flowchart LR
  subgraph client [Browser]
    FE[React SPA]
  end
  subgraph edge [Docker Compose]
    NG[Nginx :8080]
    API[FastAPI :8000]
    W[RQ Worker]
    PG[(Postgres + pgvector)]
    RD[(Redis)]
  end
  subgraph external [External]
    GROQ[Groq LLM API]
    RZ[Razorpay]
  end
  FE --> NG
  NG -->|"/api/* proxy"| API
  FE -->|dev: VITE_API_BASE /api| NG
  API --> PG
  API --> RD
  API --> GROQ
  API --> RZ
  W --> PG
  W --> RD
  API -->|enqueue PDF jobs| RD
  W -->|dequeue index jobs| RD
```

- **Frontend** (production): static build served by **Nginx**; `/api/` is **reverse-proxied** to the backend (see `frontend/nginx.conf`).
- **Backend**: **FastAPI** — REST + **SSE** chat, JWT auth (FastAPI-Users), webhooks.
- **Worker**: **RQ** consumer — CPU-heavy **PDF extract → chunk → embed → write chunks**; uses same image as backend, different command (`worker_entrypoint.py`).
- **PostgreSQL**: app data + **`chunks`** table with **`vector`** embeddings.
- **Redis**: queue + RQ **scheduler** (worker uses keepalive settings to reduce idle disconnects).

---

## 3. Technology stack

| Layer | Technologies |
|--------|----------------|
| **Backend** | Python 3.11, FastAPI, Uvicorn, SQLAlchemy 2 (async + sync), Alembic, FastAPI-Users (JWT), Pydantic v2 |
| **RAG / ML** | **FastEmbed** (`BAAI/bge-small-en-v1.5`), **pgvector**, pypdf + pdfplumber fallback, LangChain + **ChatGroq** |
| **Queue** | Redis, **RQ** 2.x |
| **Frontend** | React 18, Vite, TypeScript, Tailwind CSS v4, TanStack Query, React Router, Framer Motion, react-markdown |
| **Billing** | **Razorpay** (payment links + webhooks); module file is named `stripe_service.py` for historical reasons — integration is Razorpay |
| **Infra** | Docker Compose: `postgres` (pgvector image), `redis`, `backend`, `worker`, `frontend` |

> **Note:** `requirements.txt` may still list `faiss-cpu`; **retrieval and storage for chat use PostgreSQL `chunks` + pgvector**, not per-user FAISS files for the main pipeline. Uploaded PDFs and shared data volume live under `DATA_DIR` (e.g. `faiss-data` volume in Compose).

---

## 4. Repository layout

```
rag/
├── backend/
│   ├── app/                 # FastAPI application
│   │   ├── main.py        # App entry, CORS, routers, lifespan (migrations + embedding warmup)
│   │   ├── routes.py      # Core /api/* routes (documents, chat, billing, account, …)
│   │   ├── routes_api_keys.py
│   │   ├── routes_admin.py
│   │   ├── auth.py        # JWT, API key dependency, admin email allowlist
│   │   ├── db.py          # Async + sync SQLAlchemy engines/sessions
│   │   ├── models_db.py   # ORM models
│   │   ├── schemas.py     # Pydantic schemas
│   │   ├── services.py    # PDF pipeline, embeddings, RAG retrieval, SSE helpers, brief generation
│   │   ├── indexing_jobs.py / indexing_queue.py  # RQ job + enqueue
│   │   ├── quotas.py      # Free vs Pro limits
│   │   ├── rate_limit.py  # In-memory sliding-window rate limits
│   │   ├── stripe_service.py  # Razorpay: checkout link, webhook, payment confirm
│   │   └── migrations.py  # Alembic bootstrap on startup
│   ├── alembic/           # DB migrations
│   ├── scripts/           # Operational / smoke / reset_password utilities
│   ├── Dockerfile
│   ├── worker_entrypoint.py
│   └── requirements.txt
├── frontend/
│   ├── src/
│   │   ├── App.tsx        # Routes
│   │   ├── pages/         # Dashboard, Settings, Admin, Legal, Shared views, …
│   │   ├── components/    # Chat, document list, upload, …
│   │   ├── hooks/         # useChat (SSE), hotkeys, theme, …
│   │   └── lib/           # api.ts, queries, auth
│   ├── nginx.conf         # SPA + /api proxy
│   ├── Dockerfile
│   └── e2e/               # Playwright tests (if present)
├── docker-compose.yml
├── README.md              # Quick start (partially older wording; this doc is authoritative for current design)
└── DOCUMENTATION.md       # This file
```

---

## 5. Docker Compose services

| Service | Image / build | Host ports | Role |
|---------|----------------|------------|------|
| **postgres** | `pgvector/pgvector:pg16` | **5432** | Database + pgvector extension |
| **redis** | `redis:7-alpine` | **6380** → 6379 | RQ queue |
| **backend** | `backend/` Dockerfile | **8000** | API + migrations on startup + optional embedding warmup |
| **worker** | same as backend | (none) | PDF indexing jobs |
| **frontend** | `frontend/` Dockerfile | **8080** → 80 | Nginx + static SPA |

**Shared volume `faiss-data`** is mounted at `/app/data` for backend and worker (uploads, stored PDFs, scratch paths as implemented in `services.py`).

---

## 6. Features implemented

### 6.1 Authentication and identity

- **Registration** and **JWT login** (`/api/auth/register`, `/api/auth/jwt/login`).
- **Users** CRUD via FastAPI-Users (`/api/users/...`) where exposed.
- **API keys**: create, list, delete (`/api/api-keys`); requests can authenticate with **`Authorization: Bearer`** or **`X-API-Key`** (see `auth.py`).
- **Superusers**: emails listed in **`ADMIN_EMAILS`** env var; admin UI and `/api/admin/*` require superuser.

- **Password reset** (Resend): `POST /api/auth/forgot-password`, `POST /api/auth/reset-password` (`routes_password_reset.py`, `email_service.py`); set **`RESEND_API_KEY`** and **`EMAIL_FROM`**. Frontend: `/forgot-password`, `/reset-password`.

*Still not wired:* **email verification** (no SMTP verification flow for new registrations beyond this reset path).

### 6.2 Documents

- **Upload PDF** (`POST /api/upload`) — quota checks, rate limit, enqueue **RQ** job for indexing.
- **List / patch / delete** documents; **download** original PDF where applicable (`/api/documents/{id}/file`).
- **Status**: `queued` → `processing` → `ready` / `failed`; **polling** and **SSE** status stream (`/api/documents/{id}/status/stream`).
- **Indexing** (worker): extract text (pypdf, pdfplumber fallback), chunk, **FastEmbed**, bulk insert into **`chunks`** with **pgvector**; document row updated with counts and **`ready`** (or failure with message).

### 6.3 Chat (RAG)

- **Streaming chat** `POST /api/chat` — **SSE** with JSON lines: `sources`, `token`, `title`, `error`, then `[DONE]`.
- **Scopes**: conversation tied to **one `doc_id`** or **search-all** (all user docs with `status=ready`).
- **Modes**: `new`, `regenerate`, `edit` (last turn manipulation server-side).
- **Persistence**: user and assistant messages in **`messages`**; assistant rows support **`is_error`** for RAG/LLM errors so the UI does not drop error text on refetch.
- **Retrieval**: embedding query; SQL similarity over **`chunks`** filtered by **`user_id`** (and document set for single-doc vs global).
- **LLM**: **Groq** (`GROQ_CHAT_MODEL`, default Llama 3.3 variant in `.env.example`).

### 6.4 Sharing

- **Share answer** links (`POST /api/share`, public `GET /api/shared/{id}`) with optional expiry/revoke (schema evolution in migrations).
- **Executive briefs**: generate, view, share (`/briefs`, `/b/:id` on frontend — see routes for exact paths).

### 6.5 Billing (Razorpay)

- **Checkout** via **payment link** (`POST /api/billing/checkout`).
- **Webhook** (`POST /api/billing/webhook`) with signature verification.
- **Payment history** / status / confirm / cancel endpoints as implemented in `routes.py` + `stripe_service.py`.
- **Customer portal**: not supported for Razorpay in this build (Stripe-style portal call raises).

### 6.6 Quotas and rate limits

- **Tiers**: **`free`** vs **`pro`** in `quotas.py` (monthly request counter, document count, storage, max upload size). **Pro** can be time-bound via **`subscription_end`**.
- **Plan-style rate limits** (upload, chat, brief, share) in `rate_limit.py` — configurable via env vars (`RATE_LIMIT_*`).

### 6.7 Admin

- **Stats**, **user list/detail**, **patch user** (e.g. `is_active`, tier), **make superuser**, **failed documents** list (`routes_admin.py`).

### 6.8 Frontend routes (React)

| Path | Purpose |
|------|---------|
| `/login`, `/register` | Auth |
| `/` | Dashboard (documents + chat) |
| `/settings` | Profile, usage, billing hooks, theme |
| `/admin` | Admin dashboard (superuser) |
| `/brief/:id` | Brief view (authenticated) |
| `/shared/:id`, `/b/:id` | Public shared answer / brief |
| `/privacy`, `/terms` | Legal pages |

**Dev:** `VITE_API_BASE` defaults to `/api` (see `frontend/.env.example`) so a Vite dev server can proxy or use the same path shape as Nginx.

### 6.9 Observability and ops

- **Request logging** middleware with `X-Request-ID` in `main.py`.
- **`GET /api/health`** for readiness.
- **Scripts** under `backend/scripts/` (e.g. auth smoke, Razorpay webhook smoke, **`reset_user_password.py`** for dev).

---

## 7. API surface (quick reference)

All application routes are under **`/api`** unless noted.

**Auth (FastAPI-Users)**

- `POST /api/auth/register`
- `POST /api/auth/jwt/login`, `POST /api/auth/jwt/logout`
- `GET/PATCH/DELETE /api/users/...` (library defaults)

**Application router (`routes.py`) — selected**

- **Documents:** `GET/POST /documents`, `POST /upload`, `GET/PATCH/DELETE /documents/{id}`, `GET .../file`, `GET .../status`, `GET .../status/stream`
- **Stats:** `GET /stats`
- **Conversations & messages:** `GET/POST /conversations`, `GET/PATCH/DELETE /conversations/{id}`, `GET` detail with messages
- **Chat:** `POST /chat` (SSE)
- **Share:** `POST /share`, `GET /share`, `POST /share/{id}/revoke`, `GET /shared/{id}`
- **Briefs:** generate + get + shared brief endpoints (see `routes.py`)
- **Billing:** `/billing/status`, `/billing/payments`, `/billing/checkout`, `/billing/portal`, `/billing/cancel`, `/billing/confirm`, `/billing/webhook`
- **Account:** `GET /account/me`, `DELETE /account`

**API keys (`routes_api_keys.py`)**

- `POST/GET /api-keys`, `DELETE /api-keys/{key_id}`

**Admin (`routes_admin.py`, prefix `/api/admin`)**

- `/stats`, `/users`, `/users/{id}`, `PATCH /users/{id}`, `POST .../make-superuser`, `/documents/failed`

Interactive docs: **`http://localhost:8000/docs`** when the backend is running.

---

## 8. Database schema (Alembic migration chain)

Migrations live in `backend/alembic/versions/`. Applied order includes:

1. **0001** — Initial schema (users, documents, conversations, messages, shared_answers, …)  
2. **0002** — Briefs  
3. **0003** — API keys  
4. **0004** — Usage and quotas on users  
5. **0005** — Admin stats / activity  
6. **0006** — Billing fields on users (Stripe-oriented naming; Razorpay also uses ledger)  
7. **0007** — Share expiry / revoke  
8. **0008** — Billing payment ledger  
9. **0009** — Document indexing status fields  
10. **0010** — `users.created_at`  
11. **0011** — **pgvector** + **`chunks`** table  
12. **0012** — **`messages.is_error`** for persisting error-only assistant turns  

On **backend startup**, `run_migrations()` runs **`alembic upgrade head`** (see `main.py` lifespan).

---

## 9. Configuration (environment)

Copy `backend/.env.example` to **`backend/.env`**. Important variables:

| Variable | Role |
|----------|------|
| `GROQ_API_KEY`, `GROQ_CHAT_MODEL` | LLM |
| `EMBED_MODEL_NAME`, `EMBED_DIMENSION`, `CHUNK_SIZE`, `CHUNK_OVERLAP`, `EMBED_BATCH_SIZE` | Embeddings / chunking (worker may override chunk env in Compose) |
| `JWT_SECRET`, `JWT_LIFETIME_SECONDS` | Auth |
| `ADMIN_EMAILS` | Comma-separated admin emails |
| `DATABASE_URL` | Async URL (`postgresql+asyncpg://...`) |
| `REDIS_URL`, `INDEXING_QUEUE_NAME` | RQ |
| `CORS_ORIGINS` | Browser origins |
| `DATA_DIR` | File storage root |
| `MAX_DOCUMENT_*`, `MAX_CHAT_CONTEXT_*` | Safety limits (see `services.py` / env usage) |
| `SKIP_EMBEDDING_WARMUP` | Skip model warmup on startup if set |
| `RAZORPAY_*`, `FRONTEND_URL` | Billing + redirect URLs |

Compose **overrides** some values for containers (e.g. `DATABASE_URL` pointing at `postgres` service).

---

## 10. RAG pipeline (concise)

1. **Upload** stores file, creates **document** row (`queued` / `processing`).
2. **Worker** runs **`process_pdf`**: extract pages → chunk with overlap → **FastEmbed** in batches → **`INSERT` into `chunks`** with vector column → update document **`ready`** (or **failed**).
3. **Chat**: embed question → **nearest-neighbor SQL** on **`chunks`** (cosine distance via `<=>`) scoped to user (and document list) → build context → **stream Groq** response → persist messages (including **error-only** turns with **`is_error=true`**).

---

## 11. Testing and quality

- **Frontend:** `npx tsc --noEmit` used in dev workflow; **Playwright** e2e may live under `frontend/e2e/`.
- **Backend:** `scripts/auth_regression_smoke.py` and others for manual HTTP checks.

---

## 12. Known gaps / not included (for a “full” SaaS)

These are **not necessarily bugs**; they are common follow-ups:

- Email-based **verification** at registration (optional enhancement).

- **Razorpay “customer portal”** equivalent to Stripe’s hosted portal.
- **README.md** may still mention FAISS-first flow; **production path is pgvector `chunks`**.
- **Operational** items: backups, central logging, APM, horizontal scaling story for workers — left to your deployment environment.

---

## 13. Quick start (reference)

```bash
cp backend/.env.example backend/.env
# Set GROQ_API_KEY, JWT_SECRET, and Razorpay vars if using billing.

docker compose up -d --build
```

- **App (production container):** `http://localhost:8080`  
- **API + Swagger:** `http://localhost:8000/docs`  
- **Postgres:** `localhost:5432` · **Redis:** `localhost:6380` (mapped host port)

---

*End of project documentation.*
