"""
email_service.py — Resend-based transactional email for AI Document Search.

Requires:
  pip install resend

Env vars:
  RESEND_API_KEY   — from resend.com dashboard
  EMAIL_FROM       — verified sender address (e.g. noreply@yourdomain.com)
  FRONTEND_URL     — used to build reset / verify links (already in .env.example)

Resend sandbox (onboarding@resend.dev):
  Test sender only delivers to the email on your Resend account. Other recipients
  fail with "You can only send testing emails to your own email address".
  Fix: verify a domain at resend.com/domains and set EMAIL_FROM to that domain.

Local dev without inbox delivery:
  DEV_PASSWORD_RESET_LINK_IN_LOGS=true  (also logs verification links)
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

_RESEND_SANDBOX_FROM = "resend.dev"


def _dev_links_enabled() -> bool:
    return os.getenv("DEV_PASSWORD_RESET_LINK_IN_LOGS", "").strip().lower() in (
        "1",
        "true",
        "yes",
    )


def warn_resend_config() -> None:
    """Log actionable Resend setup hints at API startup."""
    api_key = os.getenv("RESEND_API_KEY", "").strip()
    email_from = os.getenv("EMAIL_FROM", EMAIL_FROM).strip()

    if not api_key:
        logger.warning(
            "RESEND_API_KEY is not set — verification and password-reset emails will "
            "not be sent. Set RESEND_API_KEY in backend/.env and restart."
        )
        return

    if _RESEND_SANDBOX_FROM in email_from.lower():
        logger.warning(
            "EMAIL_FROM uses Resend's test sender (%s). Resend ONLY delivers to the "
            "email address on your Resend account — all other recipients will fail. "
            "For real users: verify a domain at https://resend.com/domains and set "
            "EMAIL_FROM to e.g. noreply@yourdomain.com",
            email_from,
        )

    if _dev_links_enabled():
        logger.warning(
            "DEV_PASSWORD_RESET_LINK_IN_LOGS is enabled — verify/reset URLs are "
            "printed to backend logs when mail send is attempted (useful when Resend "
            "rejects delivery or for local testing)."
        )


def _log_resend_failure(kind: str, to_email: str, exc: Exception) -> None:
    """Surface Resend API errors clearly (sandbox restrictions are common)."""
    msg = str(exc).strip()
    logger.error(
        "Resend %s email FAILED for %s: %s",
        kind,
        to_email,
        msg or type(exc).__name__,
    )
    if "only send testing emails to your own email" in msg.lower():
        logger.error(
            "Resend sandbox: register with your Resend account email, OR verify a "
            "custom domain and change EMAIL_FROM away from onboarding@resend.dev"
        )
    if _dev_links_enabled():
        logger.error(
            "Check logs above for DEV_*_LINK_IN_LOGS — the link may still be usable "
            "without inbox delivery."
        )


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

    if _dev_links_enabled():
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
        logger.info("Password reset email sent via Resend to %s", email)
        return True
    except Exception as exc:
        _log_resend_failure("password reset", email, exc)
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

    verify_url = f"{frontend}/verify-email?token={quote(token, safe='')}"

    if _dev_links_enabled():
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
        logger.info("Verification email sent via Resend to %s", email)
        return True
    except Exception as exc:
        _log_resend_failure("verification", email, exc)
        return False
