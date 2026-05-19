"""Razorpay webhook smoke test for local billing upgrades.

Flow:
1) Register a random user
2) Login and confirm billing status is free/inactive-like
3) Send a signed synthetic Razorpay webhook to /api/billing/webhook
4) Verify billing status flips to pro/active

Usage:
    python scripts/razorpay_webhook_smoke.py

Environment:
    API_BASE                 default: http://localhost:8000
    RAZORPAY_WEBHOOK_SECRET  required for signature generation
"""

from __future__ import annotations

import hashlib
import hmac
import json
import os
import random
import string
import sys
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

from dotenv import load_dotenv

load_dotenv(Path(__file__).resolve().parents[1] / ".env")

API_BASE = os.getenv("API_BASE", "http://localhost:8000").rstrip("/")
WEBHOOK_SECRET = os.getenv("RAZORPAY_WEBHOOK_SECRET", "").strip()


def _assert(condition: bool, message: str) -> None:
    if not condition:
        raise AssertionError(message)


def _rand_email() -> str:
    suffix = "".join(random.choices(string.ascii_lowercase + string.digits, k=8))
    return f"rzp-smoke-{suffix}@example.com"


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
        with urllib.request.urlopen(req, timeout=30) as resp:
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
        with urllib.request.urlopen(req, timeout=30) as resp:
            raw = resp.read().decode("utf-8")
            return resp.status, json.loads(raw)
    except urllib.error.HTTPError as e:
        raw = e.read().decode("utf-8")
        try:
            return e.code, json.loads(raw)
        except json.JSONDecodeError:
            return e.code, raw


def _sign(payload_bytes: bytes, secret: str) -> str:
    return hmac.new(
        secret.encode("utf-8"), payload_bytes, digestmod=hashlib.sha256
    ).hexdigest()


def main() -> int:
    _assert(WEBHOOK_SECRET, "RAZORPAY_WEBHOOK_SECRET is required")

    email = _rand_email()
    password = "RazorpaySmoke!234"

    status, body = _json_request(
        "POST", "/api/auth/register", {"email": email, "password": password}
    )
    _assert(status in (200, 201), f"register failed: {status} {body}")
    _assert(isinstance(body, dict) and body.get("id"), f"missing user id: {body}")
    user_id = str(body["id"])

    status, body = _form_request(
        "/api/auth/jwt/login", {"username": email, "password": password}
    )
    _assert(status == 200 and isinstance(body, dict), f"login failed: {status} {body}")
    token = str(body.get("access_token") or "")
    _assert(token, f"missing access_token in login response: {body}")
    auth = {"Authorization": f"Bearer {token}"}

    status, before = _json_request("GET", "/api/billing/status", headers=auth)
    _assert(status == 200 and isinstance(before, dict), f"billing status failed: {status} {before}")
    _assert(before.get("tier") == "free", f"expected free before webhook, got: {before}")

    webhook_payload = {
        "event": "payment_link.paid",
        "payload": {
            "payment_link": {
                "entity": {
                    "id": "plink_test_123",
                    "status": "paid",
                    "notes": {"user_id": user_id},
                }
            },
            "payment": {
                "entity": {
                    "id": "pay_test_123",
                    "status": "captured",
                    "notes": {"user_id": user_id},
                }
            },
        },
    }
    payload_bytes = json.dumps(webhook_payload).encode("utf-8")
    signature = _sign(payload_bytes, WEBHOOK_SECRET)

    req = urllib.request.Request(
        f"{API_BASE}/api/billing/webhook",
        data=payload_bytes,
        method="POST",
        headers={
            "Content-Type": "application/json",
            "X-Razorpay-Signature": signature,
        },
    )
    try:
        with urllib.request.urlopen(req, timeout=30) as resp:
            _assert(resp.status == 204, f"webhook expected 204, got {resp.status}")
    except urllib.error.HTTPError as e:
        raw = e.read().decode("utf-8")
        raise AssertionError(f"webhook failed: {e.code} {raw}") from e

    status, after = _json_request("GET", "/api/billing/status", headers=auth)
    _assert(status == 200 and isinstance(after, dict), f"billing status failed: {status} {after}")
    _assert(after.get("tier") == "pro", f"expected pro after webhook, got: {after}")
    _assert(after.get("subscription_status") == "active", f"expected active after webhook, got: {after}")

    print("PASS: Razorpay webhook billing smoke")
    print(f"  API base: {API_BASE}")
    print(f"  User: {email}")
    print("  Billing moved free -> pro(active) after signed webhook")
    return 0


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except AssertionError as exc:
        print(f"FAIL: {exc}", file=sys.stderr)
        raise SystemExit(1)
