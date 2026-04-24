from __future__ import annotations

import logging
import os
from contextlib import asynccontextmanager

from dotenv import load_dotenv
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from .auth import auth_backend, fastapi_users
from .migrations import run_migrations
from .models_db import (  # noqa: F401  (ensure mappers registered)
    ApiKey,
    Brief,
    ChatMessage,
    Conversation,
    Document,
    SharedAnswer,
    User,
)
from .routes import router as api_router
from .routes_api_keys import router as api_keys_router
from .routes_admin import router as admin_router
from .schemas import UserCreate, UserRead, UserUpdate

load_dotenv()

logging.basicConfig(
    level=os.getenv("LOG_LEVEL", "INFO"),
    format="%(asctime)s %(levelname)s %(name)s - %(message)s",
)
logger = logging.getLogger("ai-doc-search")


def _parse_origins(raw: str | None) -> list[str]:
    if not raw:
        return [
            "http://localhost:3000",
            "http://localhost:5173",
            "http://localhost:8080",
        ]
    return [o.strip() for o in raw.split(",") if o.strip()]


@asynccontextmanager
async def lifespan(app: FastAPI):
    logger.info("Startup: running database migrations")
    await run_migrations()
    yield


app = FastAPI(
    title="AI Document Search",
    description="Multi-tenant RAG chatbot with per-user document vaults.",
    version="0.2.0",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=_parse_origins(os.getenv("CORS_ORIGINS")),
    allow_credentials=True,
    allow_methods=["GET", "POST", "DELETE", "PATCH", "OPTIONS"],
    allow_headers=["*"],
)

app.include_router(
    fastapi_users.get_auth_router(auth_backend),
    prefix="/api/auth/jwt",
    tags=["auth"],
)
app.include_router(
    fastapi_users.get_register_router(UserRead, UserCreate),
    prefix="/api/auth",
    tags=["auth"],
)
app.include_router(
    fastapi_users.get_users_router(UserRead, UserUpdate),
    prefix="/api/users",
    tags=["users"],
)
app.include_router(api_router)
app.include_router(api_keys_router)
app.include_router(admin_router)


@app.get("/api/health")
def health() -> dict[str, object]:
    return {
        "success": True,
        "data": {
            "status": "ok",
            "service": "ai-doc-search",
            "version": app.version,
        },
    }


@app.exception_handler(Exception)
async def unhandled_exception_handler(_, exc: Exception):
    logger.exception("Unhandled error: %s", exc)
    return JSONResponse(
        status_code=500,
        content={"success": False, "error": "Internal server error"},
    )
