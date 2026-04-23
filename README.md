# AI Document Search

A production-minded RAG chatbot you host yourself. Upload PDFs, ask questions, get streaming answers with filename + page citations. Search a single document or your whole vault at once. Multi-tenant: every user has their own documents, vectors, and chats.

## Stack

**Backend** — FastAPI, SQLAlchemy (async) + PostgreSQL, Alembic migrations, FastAPI-Users (JWT), LangChain, FAISS (local vector index), FastEmbed (`BAAI/bge-small-en-v1.5`), Groq (`llama-3.3-70b-versatile`), PyPDFLoader.

**Frontend** — React 18, Vite, TypeScript, Tailwind CSS v4, TanStack Query, Framer Motion, React Router, `react-markdown`, `lucide-react`. Editorial-brutalist minimal theme with light/dark toggle.

**Infra** — Docker Compose (postgres + backend + nginx-served frontend).

## Features

- Per-user document vault with PDF persistence and per-user FAISS indices.
- Streaming answers (SSE) with inline citations, response time, and token count.
- Persisted chat history with a conversation sidebar (inline rename, delete, scope-aware "new chat").
- LLM-generated conversation titles after the first turn.
- Regenerate the last answer, or edit the last question in place.
- "Search all documents" cross-document mode.
- Public shareable answer links.
- Settings page with usage stats + theme preference.
- Keyboard shortcuts: `⌘K` / `Ctrl+K` focus composer, `⌘/` / `Ctrl+/` toggle search-all, `Esc` to dismiss.

## Quick start

```bash
cp backend/.env.example backend/.env
# set GROQ_API_KEY, JWT_SECRET, DATABASE_URL in backend/.env

docker compose up -d --build
```

Then open the frontend URL shown in `docker compose ps` (nginx container). API is on `http://localhost:8000` with OpenAPI docs at `/docs`.

## Project layout

```
backend/
  alembic/                  # migrations
  app/
    main.py                 # FastAPI app + lifespan (runs migrations)
    routes.py               # /api/* endpoints
    services.py             # PDF processing, RAG streaming, title generation
    models_db.py            # SQLAlchemy models
    schemas.py              # Pydantic schemas
    auth.py, db.py          # FastAPI-Users + async session
frontend/
  src/
    pages/                  # DashboardPage, LoginPage, SettingsPage, SharedAnswerPage
    components/             # ChatWindow, MessageBubble, ConversationList, ...
    hooks/                  # useChat, useHotkeys, useOpenPdf, useTheme
    lib/                    # api client, query hooks, auth context, toast
.cursor/rules/              # Agent-coding guardrails for this project
.design/                    # Figma exports used as UX references
docker-compose.yml
```

## Environment

Required env vars (in `backend/.env`):

| Var               | Purpose                                           |
| ----------------- | ------------------------------------------------- |
| `GROQ_API_KEY`    | Groq LLM key used for chat + conversation titles. |
| `JWT_SECRET`      | Secret for signing FastAPI-Users JWTs.            |
| `DATABASE_URL`    | `postgresql+asyncpg://user:pass@host:5432/db`     |

## Running migrations

Alembic is wired into the app lifespan. On startup the backend:

1. Runs `alembic upgrade head` on a fresh database.
2. If a legacy schema is detected (tables exist but `alembic_version` does not), the app `stamp`s the DB at `head` so existing data isn't dropped.

You can also run migrations manually:

```bash
docker compose exec backend alembic upgrade head
docker compose exec backend alembic revision --autogenerate -m "your change"
```

## License

MIT.
