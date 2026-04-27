"""Auth regression smoke test (JWT + API key).

Run against a live backend (default: http://localhost:8000):

    python scripts/auth_regression_smoke.py

Environment:
    API_BASE - override base URL, e.g. http://localhost:8000
"""

from __future__ import annotations

import json
import os
import random
import string
import sys
import urllib.error
import urllib.parse
import urllib.request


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
        with urllib.request.urlopen(req, timeout=20) as resp:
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
    return f"auth-smoke-{suffix}@example.com"


def main() -> int:
    email = _rand_email()
    password = "AuthSmoke!234"

    # 1) Register
    status, body = _json_request(
        "POST", "/api/auth/register", {"email": email, "password": password}
    )
    _assert(status in (200, 201), f"register failed: {status} {body}")

    # 2) Login (JWT)
    status, body = _form_request(
        "/api/auth/jwt/login",
        {"username": email, "password": password},
    )
    _assert(status == 200 and isinstance(body, dict), f"login failed: {status} {body}")
    token = str(body.get("access_token") or "")
    _assert(token, f"missing access_token in login response: {body}")
    jwt_headers = {"Authorization": f"Bearer {token}"}

    # 3) JWT-protected endpoint
    status, body = _json_request("GET", "/api/documents", headers=jwt_headers)
    _assert(status == 200, f"jwt /api/documents failed: {status} {body}")

    # 4) Create API key via JWT
    status, body = _json_request(
        "POST",
        "/api/api-keys",
        {"name": "auth-smoke"},
        headers=jwt_headers,
    )
    _assert(status == 201 and isinstance(body, dict), f"create api key failed: {status} {body}")
    api_key = str(body.get("key") or "")
    _assert(api_key.startswith("ragk_live_"), f"invalid api key returned: {body}")

    # 5) API-key protected endpoint
    status, body = _json_request(
        "GET",
        "/api/conversations",
        headers={"X-API-Key": api_key},
    )
    _assert(status == 200, f"api-key /api/conversations failed: {status} {body}")

    # 6) Unauthenticated should be 401
    status, body = _json_request("GET", "/api/documents")
    _assert(status == 401, f"unauth /api/documents expected 401, got: {status} {body}")

    print("PASS: auth regression smoke checks")
    print(f"  API base: {API_BASE}")
    print("  - JWT auth works on /api/documents")
    print("  - API key auth works on /api/conversations")
    print("  - Unauthenticated requests are rejected with 401")
    return 0


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except AssertionError as e:
        print(f"FAIL: {e}", file=sys.stderr)
        raise SystemExit(1)
