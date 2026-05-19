"""Smoke-test Resend from inside the backend container.

Usage:
  docker compose exec backend python scripts/resend_smoke.py you@example.com

Uses RESEND_API_KEY, EMAIL_FROM, FRONTEND_URL from the environment.
"""
from __future__ import annotations

import os
import sys

import resend


def main() -> int:
    if len(sys.argv) < 2:
        print("Usage: python scripts/resend_smoke.py <to_email>")
        return 1
    to = sys.argv[1].strip()
    api_key = (os.getenv("RESEND_API_KEY") or "").strip()
    from_addr = (os.getenv("EMAIL_FROM") or "").strip()
    print("RESEND_API_KEY length:", len(api_key), "(expected > 20)")
    print("EMAIL_FROM repr:", repr(from_addr))
    if not api_key:
        print("ERROR: RESEND_API_KEY is empty in this process.")
        return 2
    if not from_addr:
        print("ERROR: EMAIL_FROM is empty.")
        return 2
    resend.api_key = api_key
    try:
        r = resend.Emails.send(
            {
                "from": from_addr,
                "to": [to],
                "subject": "Resend smoke test — AI Document Search",
                "html": "<p>If you see this, Resend + EMAIL_FROM are valid.</p>",
            }
        )
        print("OK — Resend response:", r)
        return 0
    except Exception as e:
        print("ERROR:", type(e).__name__, str(e))
        return 3


if __name__ == "__main__":
    raise SystemExit(main())
