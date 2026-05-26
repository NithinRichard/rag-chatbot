"""
email_service.py — Resend-based transactional email for AI Document Search.

Requires:
  pip install resend

Env vars:
  RESEND_API_KEY   — from resend.com dashboard
  EMAIL_FROM       — verified sender address (e.g. noreply@yourdomain.com)
  FRONTEND_URL     — used to build reset link (already in .env.example)
"""
from __future__ import annotations

import logging
import os
from urllib.parse import quote

import resend

logger = logging.getLogger(__name__)

resend.api_key = os.getenv("RESEND_API_KEY", "")
EMAIL_FROM = os.getenv("EMAIL_FROM", "noreply@yourdomain.com")
FRONTEND_URL = os.getenv("FRONTEND_URL", "http://localhost:8080").rstrip("/")


def _reset_email_html(reset_url: str) -> str:
    return f"""
<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0"/>
  <title>Reset your password</title>
  <style>
    body {{ font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
           background: #f4f4f5; margin: 0; padding: 0; }}
    .wrapper {{ max-width: 520px; margin: 40px auto; background: #ffffff;
                border-radius: 12px; overflow: hidden;
                box-shadow: 0 2px 8px rgba(0,0,0,.08); }}
    .header  {{ background: #18181b; padding: 28px 32px; }}
    .header h1 {{ color: #ffffff; font-size: 20px; margin: 0; font-weight: 600; }}
    .body    {{ padding: 32px; color: #3f3f46; line-height: 1.6; }}
    .body p  {{ margin: 0 0 16px; }}
    .btn     {{ display: inline-block; background: #18181b; color: #ffffff !important;
                text-decoration: none; padding: 12px 28px; border-radius: 8px;
                font-weight: 600; font-size: 15px; margin: 8px 0 24px; }}
    .footer  {{ padding: 20px 32px; font-size: 12px; color: #a1a1aa;
                border-top: 1px solid #f4f4f5; }}
    .url     {{ word-break: break-all; color: #71717a; font-size: 12px; }}
  </style>
</head>
<body>
  <div class="wrapper">
    <div class="header"><h1>AI Document Search</h1></div>
    <div class="body">
      <p>Hi there,</p>
      <p>We received a request to reset the password for your account.
         Click the button below to choose a new password.
         This link expires in <strong>1 hour</strong>.</p>
      <a class="btn" href="{reset_url}">Reset password</a>
      <p>If you didn't request a password reset you can safely ignore this email —
         your password will not change.</p>
      <p class="url">Or copy this link into your browser:<br/>{reset_url}</p>
    </div>
    <div class="footer">
      This email was sent by AI Document Search. If you have questions, reply to this email.
    </div>
  </div>
</body>
</html>
"""


async def send_password_reset_email(email: str, token: str) -> bool:
    """
    Send a password-reset email via Resend.
    Returns True on success, False on failure (never raises — caller logs).
    """
    api_key = os.getenv("RESEND_API_KEY", "").strip()
    resend.api_key = api_key
    email_from = os.getenv("EMAIL_FROM", EMAIL_FROM).strip()
    frontend = os.getenv("FRONTEND_URL", FRONTEND_URL).rstrip("/")

    # JWTs may contain +, =, & — must be query-encoded or the link breaks in email clients.
    reset_url = f"{frontend}/reset-password?token={quote(token, safe='')}"

    dev_log = os.getenv("DEV_PASSWORD_RESET_LINK_IN_LOGS", "").strip().lower() in (
        "1",
        "true",
        "yes",
    )
    if dev_log:
        logger.warning(
            "DEV_PASSWORD_RESET_LINK_IN_LOGS: reset URL for %s — %s",
            email,
            reset_url,
        )

    if not api_key:
        logger.error(
            "RESEND_API_KEY is not set in backend environment — cannot send mail to %s. "
            "Add RESEND_API_KEY and EMAIL_FROM to backend/.env and restart the API.",
            email,
        )
        return False

    try:
        params = {
            "from": email_from,
            "to": [email],
            "subject": "Reset your AI Document Search password",
            "html": _reset_email_html(reset_url),
        }
        resend.Emails.send(params)
        logger.info("Password reset email queued/sent via Resend for %s", email)
        return True
    except Exception as exc:
        logger.exception("Failed to send password reset email to %s: %s", email, exc)
        return False


def _verify_email_html(verify_url: str) -> str:
    return f"""
<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0"/>
  <title>Verify your email address</title>
  <style>
    body {{ font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
           background: #f4f4f5; margin: 0; padding: 0; }}
    .wrapper {{ max-width: 520px; margin: 40px auto; background: #ffffff;
                border-radius: 12px; overflow: hidden;
                box-shadow: 0 2px 8px rgba(0,0,0,.08); }}
    .header  {{ background: #18181b; padding: 28px 32px; }}
    .header h1 {{ color: #ffffff; font-size: 20px; margin: 0; font-weight: 600; }}
    .body    {{ padding: 32px; color: #3f3f46; line-height: 1.6; }}
    .body p  {{ margin: 0 0 16px; }}
    .btn     {{ display: inline-block; background: #18181b; color: #ffffff !important;
                text-decoration: none; padding: 12px 28px; border-radius: 8px;
                font-weight: 600; font-size: 15px; margin: 8px 0 24px; }}
    .footer  {{ padding: 20px 32px; font-size: 12px; color: #a1a1aa;
                border-top: 1px solid #f4f4f5; }}
    .url     {{ word-break: break-all; color: #71717a; font-size: 12px; }}
  </style>
</head>
<body>
  <div class="wrapper">
    <div class="header"><h1>AI Document Search</h1></div>
    <div class="body">
      <p>Hi there,</p>
      <p>Thank you for signing up! Please verify your email address to activate your account
         and get started searching your documents.</p>
      <a class="btn" href="{verify_url}">Verify email</a>
      <p>If you didn't create an account, you can safely ignore this email.</p>
      <p class="url">Or copy this link into your browser:<br/>{verify_url}</p>
    </div>
    <div class="footer">
      This email was sent by AI Document Search. If you have questions, reply to this email.
    </div>
  </div>
</body>
</html>
"""


async def send_verification_email(email: str, token: str) -> bool:
    """
    Send a verification email via Resend.
    Returns True on success, False on failure.
    """
    api_key = os.getenv("RESEND_API_KEY", "").strip()
    resend.api_key = api_key
    email_from = os.getenv("EMAIL_FROM", EMAIL_FROM).strip()
    frontend = os.getenv("FRONTEND_URL", FRONTEND_URL).rstrip("/")

    # JWTs may contain characters that need query encoding
    verify_url = f"{frontend}/verify-email?token={quote(token, safe='')}"

    dev_log = os.getenv("DEV_PASSWORD_RESET_LINK_IN_LOGS", "").strip().lower() in (
        "1",
        "true",
        "yes",
    )
    if dev_log:
        logger.warning(
            "DEV_VERIFICATION_LINK_IN_LOGS: verify URL for %s — %s",
            email,
            verify_url,
        )

    if not api_key:
        logger.error(
            "RESEND_API_KEY is not set in backend environment — cannot send verification to %s.",
            email,
        )
        return False

    try:
        params = {
            "from": email_from,
            "to": [email],
            "subject": "Verify your email for AI Document Search",
            "html": _verify_email_html(verify_url),
        }
        resend.Emails.send(params)
        logger.info("Verification email queued/sent via Resend for %s", email)
        return True
    except Exception as exc:
        logger.exception("Failed to send verification email to %s: %s", email, exc)
        return False

