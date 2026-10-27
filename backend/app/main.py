from __future__ import annotations

import asyncio
import logging
import os
import time
import uuid
from contextlib import asynccontextmanager

from dotenv import load_dotenv
from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from .auth import auth_backend, fastapi_users
from .migrations import run_migrations
from .models_db import (  # noqa: F401  (ensure mappers registered)
    ApiKey,
    BillingPayment,
    Brief,
    ChatMessage,
    Collection,
    Conversation,
    Document,
    SharedAnswer,
    User,
)
from .routes import router as api_router
from .routes_api_keys import router as api_keys_router
from .routes_collections import router as collections_router
from .routes_admin import router as admin_router
from .routes_password_reset import router as password_reset_router
from .schemas import UserCreate, UserRead, UserUpdate
from .email_service import warn_resend_config
from .services import warmup_embeddings
from .llm_provider import active_model, active_provider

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
    warn_resend_config()
    skip_warm = os.getenv("SKIP_EMBEDDING_WARMUP", "").strip().lower() in (
        "1",
        "true",
        "yes",
    )
    if skip_warm:
        logger.warning(
            "SKIP_EMBEDDING_WARMUP is set — first PDF upload may spend minutes downloading the embedding model."
        )
    else:
        logger.info(
            "Startup: warming up embedding model (runs off-thread; required for fast uploads)"
        )
        await asyncio.to_thread(warmup_embeddings)
    yield


IS_PRODUCTION = os.getenv("ENV", "").strip().lower() == "production"

app = FastAPI(
    title="AI Document Search",
    description="Multi-tenant RAG chatbot with per-user document vaults.",
    version="0.2.0",
    lifespan=lifespan,
    docs_url=None if IS_PRODUCTION else "/docs",
    redoc_url=None if IS_PRODUCTION else "/redoc",
    openapi_url=None if IS_PRODUCTION else "/openapi.json",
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
    fastapi_users.get_verify_router(UserRead),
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
app.include_router(collections_router)
app.include_router(admin_router)
app.include_router(password_reset_router)


@app.middleware("http")
async def request_observability_middleware(request: Request, call_next):
    request_id = request.headers.get("X-Request-ID") or uuid.uuid4().hex
    started = time.perf_counter()
    try:
        response = await call_next(request)
    except Exception:
        duration_ms = int((time.perf_counter() - started) * 1000)
        logger.exception(
            "request_failed request_id=%s method=%s path=%s duration_ms=%s",
            request_id,
            request.method,
            request.url.path,
            duration_ms,
        )
        raise
    duration_ms = int((time.perf_counter() - started) * 1000)
    response.headers["X-Request-ID"] = request_id
    logger.info(
        "request_completed request_id=%s method=%s path=%s status=%s duration_ms=%s",
        request_id,
        request.method,
        request.url.path,
        response.status_code,
        duration_ms,
    )
    return response


@app.get("/api/health")
def health() -> dict[str, object]:
    return {
        "success": True,
        "data": {
            "status": "ok",
            "service": "ai-doc-search",
            "version": app.version,
            "llm_provider": active_provider(),
            "llm_model": active_model(),
        },
    }


@app.exception_handler(Exception)
async def unhandled_exception_handler(_, exc: Exception):
    logger.exception("Unhandled error: %s", exc)
    return JSONResponse(
        status_code=500,
        content={"success": False, "error": "Internal server error"},
    )
