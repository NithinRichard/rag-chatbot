"""Executive brief regression smoke test.

Runs a minimal end-to-end check for:
  - JWT auth
  - conversation creation
  - brief generation
  - brief read (private + public share)

Notes:
  - This script inserts a synthetic Document row directly in DB for the new user
    so the brief flow can run without uploading a real PDF fixture.
  - The generated brief may use fallback text if no FAISS index exists for that doc.

Usage:
    python scripts/brief_regression_smoke.py

Environment:
    API_BASE - override API base (default: http://localhost:8000)
"""

from __future__ import annotations

import asyncio
import json
import os
import random
import string
import sys
from pathlib import Path
import urllib.error
import urllib.parse
import urllib.request
import uuid

# Ensure "app" package is importable when script is run directly.
ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from app.db import AsyncSessionLocal
from app.models_db import Document

API_BASE = os.getenv("API_BASE", "http://localhost:8000").rstrip("/")


def _json_request(
    method: str,
    path: str,
    payload: dict | None = None,
    headers: dict[str, str] | None = None,
) -> tuple[int, dict | str]:
    body: bytes | None = None
    req_headers = {"Accept": "application/json"}
    if headers:
        req_headers.update(headers)
    if payload is not None:
        body = json.dumps(payload).encode("utf-8")
        req_headers["Content-Type"] = "application/json"
    req = urllib.request.Request(
        f"{API_BASE}{path}", data=body, method=method, headers=req_headers
    )
    try:
        with urllib.request.urlopen(req, timeout=25) as resp:
            raw = resp.read().decode("utf-8")
            try:
                return resp.status, json.loads(raw)
            except json.JSONDecodeError:
                return resp.status, raw
    except urllib.error.HTTPError as e:
        raw = e.read().decode("utf-8")
        try:
            return e.code, json.loads(raw)
        except json.JSONDecodeError:
            return e.code, raw


def _form_request(path: str, form: dict[str, str]) -> tuple[int, dict | str]:
    data = urllib.parse.urlencode(form).encode("utf-8")
    req = urllib.request.Request(
        f"{API_BASE}{path}",
        data=data,
        method="POST",
        headers={"Content-Type": "application/x-www-form-urlencoded"},
    )
    try:
        with urllib.request.urlopen(req, timeout=20) as resp:
            raw = resp.read().decode("utf-8")
            return resp.status, json.loads(raw)
    except urllib.error.HTTPError as e:
        raw = e.read().decode("utf-8")
        try:
            return e.code, json.loads(raw)
        except json.JSONDecodeError:
            return e.code, raw


def _assert(condition: bool, message: str) -> None:
    if not condition:
        raise AssertionError(message)


def _rand_email() -> str:
    suffix = "".join(random.choices(string.ascii_lowercase + string.digits, k=8))
    return f"brief-smoke-{suffix}@example.com"


async def _insert_synthetic_document(user_id: str) -> str:
    doc_id = uuid.uuid4().hex
    async with AsyncSessionLocal() as session:
        session.add(
            Document(
                id=doc_id,
                user_id=uuid.UUID(user_id),
                filename="smoke-synthetic.pdf",
                chunks=1,
            )
        )
        await session.commit()
    return doc_id


def main() -> int:
    email = _rand_email()
    password = "BriefSmoke!234"

    # 1) Register + login
    status, body = _json_request(
        "POST", "/api/auth/register", {"email": email, "password": password}
    )
    _assert(status in (200, 201) and isinstance(body, dict), f"register failed: {status} {body}")
    user_id = str(body.get("id") or "")
    _assert(user_id, f"missing user id from register response: {body}")

    status, body = _form_request(
        "/api/auth/jwt/login", {"username": email, "password": password}
    )
    _assert(status == 200 and isinstance(body, dict), f"login failed: {status} {body}")
    token = str(body.get("access_token") or "")
    _assert(token, f"missing access_token in login response: {body}")
    jwt_headers = {"Authorization": f"Bearer {token}"}

    # 2) Seed one synthetic document row for this user (DB-level fixture)
    doc_id = asyncio.run(_insert_synthetic_document(user_id))

    # 3) Create conversation scoped to that doc
    status, body = _json_request(
        "POST",
        "/api/conversations",
        {"doc_id": doc_id, "search_all": False},
        headers=jwt_headers,
    )
    _assert(status == 201 and isinstance(body, dict), f"create conversation failed: {status} {body}")
    conv_id = str(body.get("id") or "")
    _assert(conv_id, f"missing conversation id: {body}")

    # 4) Generate brief
    status, body = _json_request(
        "POST",
        "/api/briefs/generate",
        {"conversation_id": conv_id},
        headers=jwt_headers,
    )
    _assert(status == 201 and isinstance(body, dict), f"generate brief failed: {status} {body}")
    brief_id = str(body.get("id") or "")
    payload = body.get("payload") if isinstance(body, dict) else None
    _assert(brief_id, f"missing brief id: {body}")
    _assert(isinstance(payload, dict), f"missing brief payload: {body}")
    _assert("summary" in payload, f"brief payload missing summary: {payload}")

    # 5) Private brief read (auth)
    status, body = _json_request(
        "GET",
        f"/api/briefs/{brief_id}",
        headers=jwt_headers,
    )
    _assert(status == 200 and isinstance(body, dict), f"private get brief failed: {status} {body}")

    # 6) Public brief read (no auth)
    status, body = _json_request("GET", f"/api/briefs/share/{brief_id}")
    _assert(status == 200 and isinstance(body, dict), f"public get brief failed: {status} {body}")

    # 7) Unauthenticated private brief read should fail
    status, body = _json_request("GET", f"/api/briefs/{brief_id}")
    _assert(status == 401, f"unauth private brief expected 401, got: {status} {body}")

    print("PASS: brief regression smoke checks")
    print(f"  API base: {API_BASE}")
    print("  - Conversation created from synthetic doc fixture")
    print("  - Brief generated and retrievable (private + public)")
    print("  - Private brief endpoint rejects unauthenticated requests")
    return 0


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except AssertionError as e:
        print(f"FAIL: {e}", file=sys.stderr)
        raise SystemExit(1)
