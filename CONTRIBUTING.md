# Contributing to AI Document Search

Thanks for taking the time to contribute. This project is small enough that
process can stay light — please read the few rules below and then jump in.

If anything is unclear, open an issue first and we'll figure it out together.

---

## Table of contents

- [Code of conduct](#code-of-conduct)
- [Where to start](#where-to-start)
- [Development setup](#development-setup)
- [Project layout](#project-layout)
- [Coding standards](#coding-standards)
- [Database migrations](#database-migrations)
- [Tests & manual verification](#tests--manual-verification)
- [Pull request checklist](#pull-request-checklist)
- [Reporting security issues](#reporting-security-issues)

---

## Code of conduct

Be kind. Be patient. Assume good intent. We expect respectful, technical
discussion. Personal attacks, harassment, or discrimination will result in an
immediate ban from the repo.

---

## Where to start

- Browse issues labeled **`good first issue`** — they are small, scoped, and
  reviewed quickly.
- Have an idea? **Open an issue first** describing the problem and the proposed
  shape of the solution. This avoids wasted work on a PR that doesn't fit the
  roadmap.
- Comment on an issue before starting work so we don't end up with two people
  on the same thing.

---

## Development setup

### Prerequisites

- **Docker Desktop** (or Docker Engine + Compose v2)
- **Python 3.11+** (for running scripts outside Docker)
- **Node 20+** and **npm 10+** (for the frontend dev server)
- A **Groq API key** (free at <https://console.groq.com>) **or** a local
  **Ollama** install (<https://ollama.com>)

### One-shot bring-up (Docker)

```bash
git clone https://github.com/<your-fork>/ai-document-search
cd ai-document-search
cp backend/.env.example backend/.env
# edit backend/.env — set GROQ_API_KEY (or LLM_PROVIDER=ollama) and a long JWT_SECRET
docker compose up -d --build
```

Open <http://localhost:8080> (web app) and <http://localhost:8000/docs> (API).

### Backend (hot-reload outside Docker)

```bash
cd backend
python -m venv .venv && source .venv/bin/activate   # Windows: .venv\Scripts\activate
pip install -r requirements.txt
uvicorn app.main:app --reload --port 8000
```

You still need Postgres and Redis — easiest is to keep `docker compose up -d
postgres redis` running and point your local `.env` `DATABASE_URL` /
`REDIS_URL` at `localhost:5432` / `localhost:6380`.

### Frontend (Vite dev server)

```bash
cd frontend
npm install
npm run dev
```

The dev server proxies `/api` to `http://localhost:8000` — see
`frontend/vite.config.ts`.

---

## Project layout

See the [Project layout](./README.md#project-layout) section of the README and
the full architecture write-up in [DOCUMENTATION.md](./DOCUMENTATION.md).

Quick mental model:

- `backend/app/routes*.py` — HTTP layer (FastAPI routers). Thin glue only.
- `backend/app/services.py` — RAG pipeline (PDF → chunks → embed → retrieve → stream).
- `backend/app/llm_provider.py` — pluggable Groq / Ollama factory.
- `backend/app/models_db.py` — SQLAlchemy ORM models.
- `backend/alembic/versions/` — schema migrations (one file per change).
- `frontend/src/pages/*` — routed pages.
- `frontend/src/components/*` — shared UI primitives.
- `frontend/src/hooks/useChat.ts` — SSE consumer for streaming answers.

---

## Coding standards

### Python (backend)

- Target **Python 3.11+**. Use modern type hints (`list[str]`, `str | None`,
  `from __future__ import annotations`).
- Keep `routes*.py` files thin — push real logic into `services.py` or a new
  module. Routes parse / validate, call a service, return a serialised result.
- Use the existing `{"success": bool, "data"|"error": ...}` response shape for
  new endpoints.
- Log with the module-level `logger`, never `print`.
- Don't add a new top-level dependency without a clear reason — pin the version
  in `backend/requirements.txt`.

### TypeScript / React (frontend)

- **Strict TypeScript.** No `any` — use `unknown` and narrow, or define an
  interface.
- Server state goes through **TanStack Query** (`src/lib/queries.ts`). Don't
  add `useEffect`-driven fetching.
- Style with Tailwind v4 utility classes. Custom CSS only in
  `src/index.css` via `@theme` / `@utility`.
- Icons: **`lucide-react`** only, stroke width `1.5`.
- Animation: **`framer-motion`** — keep transitions subtle and intentional.

### Commits & branches

- Branch from `main`. Use a short, scoped branch name:
  `feat/ollama-provider`, `fix/forgot-password-link`, `docs/ollama-readme`.
- Commit messages: one-line subject in the imperative mood
  (`add Ollama provider`, not `Added Ollama provider`). Add body if useful.
- Keep PRs focused. One logical change per PR. Split big work into a stack.

---

## Database migrations

Any change to `backend/app/models_db.py` **must** ship with a matching Alembic
migration.

```bash
docker compose exec backend alembic revision --autogenerate -m "describe change"
# inspect the generated file in backend/alembic/versions/ before committing
docker compose exec backend alembic upgrade head
```

The backend runs `alembic upgrade head` on startup, so committed migrations
auto-apply on the next `docker compose up`.

---

## Tests & manual verification

We don't yet have an extensive test suite — contributions there are very
welcome. At minimum, before opening a PR, verify:

- **Backend imports cleanly:**
  ```bash
  python -c "from app.main import app; print(app.title)"
  ```
- **Backend starts** and `/api/health` returns the expected provider:
  ```bash
  curl http://localhost:8000/api/health
  ```
- **Smoke test for password reset (optional):**
  ```bash
  docker compose exec backend python scripts/resend_smoke.py you@example.com
  ```
- **Frontend type-check & build:**
  ```bash
  cd frontend && npm run build
  ```
- **Playwright happy path** (when relevant):
  ```bash
  cd frontend && npx playwright test e2e/happy-path.spec.ts
  ```

---

## Pull request checklist

Before requesting review, make sure your PR:

- [ ] Has a clear title and description (what + why; link related issue).
- [ ] Contains a single logical change (split otherwise).
- [ ] Includes / updates **migrations** if `models_db.py` changed.
- [ ] Updates **`README.md`** / **`DOCUMENTATION.md`** if behaviour or env vars changed.
- [ ] Adds an entry to **`CHANGELOG.md`** under `## [Unreleased]`.
- [ ] Builds locally — `npm run build` (frontend) and `python -c "from app.main import app"` (backend).
- [ ] Has **no** committed secrets (`.env`, real API keys, customer data).

---

## Reporting security issues

**Do not open a public GitHub issue for vulnerabilities.** See
[SECURITY.md](./SECURITY.md) for the private disclosure process.

---

Thanks again — every bug report, doc fix, and feature PR makes this project
better. ⭐
