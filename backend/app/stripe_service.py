"""Razorpay billing integration."""

from __future__ import annotations

import os
import uuid
from datetime import datetime, timedelta, timezone
from typing import TYPE_CHECKING

import json
import urllib.error
import urllib.request

import razorpay
from razorpay import Utility
from razorpay.errors import SignatureVerificationError

if TYPE_CHECKING:
    from .models_db import User

FRONTEND_URL = os.getenv("FRONTEND_URL", "http://localhost:8080")
RAZORPAY_KEY_ID = os.getenv("RAZORPAY_KEY_ID", "")
RAZORPAY_KEY_SECRET = os.getenv("RAZORPAY_KEY_SECRET", "")
RAZORPAY_WEBHOOK_SECRET = os.getenv("RAZORPAY_WEBHOOK_SECRET", "").strip()
RAZORPAY_PLAN_AMOUNT_PAISA = int(os.getenv("RAZORPAY_PLAN_AMOUNT_PAISA", "99900"))
RAZORPAY_PLAN_CURRENCY = os.getenv("RAZORPAY_PLAN_CURRENCY", "INR")

# Razorpay emits different events when a Payment Link is paid; subscribe to all in dashboard.
WEBHOOK_EVENTS_ACTIVATE_PRO: frozenset[str] = frozenset(
    {
        "payment_link.paid",
        "payment.captured",
        "order.paid",
    }
)

WEBHOOK_EVENTS_MARK_FAILED: frozenset[str] = frozenset(
    {
        "payment.failed",
        "payment_link.cancelled",
        "payment_link.expired",
    }
)


async def create_checkout_session(user: "User") -> tuple[str, str, dict]:
    """Create Razorpay payment link and return URL to redirect."""
    if not RAZORPAY_KEY_ID or not RAZORPAY_KEY_SECRET:
        raise RuntimeError("RAZORPAY_KEY_ID / RAZORPAY_KEY_SECRET not configured")

    client = razorpay.Client(auth=(RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET))
    payment_link = client.payment_link.create(
        {
            "amount": RAZORPAY_PLAN_AMOUNT_PAISA,
            "currency": RAZORPAY_PLAN_CURRENCY,
            "description": "Pro plan upgrade",
            "customer": {
                "email": user.email,
            },
            "notify": {"sms": False, "email": True},
            "reminder_enable": True,
            "notes": {"user_id": str(user.id)},
            "callback_url": f"{FRONTEND_URL}/settings?billing=success",
            "callback_method": "get",
        }
    )
    return payment_link["short_url"], payment_link["id"], payment_link


async def create_portal_session(user: "User") -> str:
    """Razorpay has no hosted customer billing portal like Stripe."""
    raise RuntimeError("Razorpay customer portal is not supported in this build.")


def cancel_payment_link(payment_link_id: str) -> dict:
    """Cancel an unpaid Razorpay payment link."""
    if not RAZORPAY_KEY_ID or not RAZORPAY_KEY_SECRET:
        raise RuntimeError("RAZORPAY_KEY_ID / RAZORPAY_KEY_SECRET not configured")
    password_mgr = urllib.request.HTTPPasswordMgrWithDefaultRealm()
    url = f"https://api.razorpay.com/v1/payment_links/{payment_link_id}/cancel"
    password_mgr.add_password(None, url, RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET)
    opener = urllib.request.build_opener(
        urllib.request.HTTPBasicAuthHandler(password_mgr)
    )
    req = urllib.request.Request(
        url,
        data=b"",
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    try:
        with opener.open(req, timeout=15) as res:
            return json.loads(res.read().decode("utf-8"))
    except (urllib.error.URLError, json.JSONDecodeError) as exc:
        raise ValueError("Could not cancel the Razorpay payment link.") from exc


async def handle_webhook(payload: bytes, sig: str) -> dict:
    """Process Razorpay webhook events. Returns event type and full payload data."""
    if not RAZORPAY_WEBHOOK_SECRET:
        raise RuntimeError("RAZORPAY_WEBHOOK_SECRET not configured")

    sig_clean = (sig or "").strip()
    if not sig_clean:
        raise ValueError("Missing X-Razorpay-Signature header.")

    try:
        body_text = payload.decode("utf-8")
    except UnicodeDecodeError as exc:
        raise ValueError("Webhook body must be valid UTF-8.") from exc

    utility = Utility()
    try:
        utility.verify_webhook_signature(body_text, sig_clean, RAZORPAY_WEBHOOK_SECRET)
    except SignatureVerificationError as exc:
        raise ValueError(
            "Invalid Razorpay webhook signature. "
            "Confirm RAZORPAY_WEBHOOK_SECRET matches the secret for this webhook in the Razorpay dashboard."
        ) from exc

    try:
        event = json.loads(body_text)
    except json.JSONDecodeError as exc:
        raise ValueError("Webhook body is not valid JSON.") from exc
    return {"id": event.get("payload", {}), "type": event.get("event"), "data": event}


def subscription_fields_from_event(_: dict) -> tuple[str, datetime | None]:
    """Map successful payment webhook to active subscription window (30 days)."""
    return "active", datetime.now(timezone.utc) + timedelta(days=30)


def failed_status_from_event(event_type: str) -> str:
    if event_type == "payment.failed":
        return "failed"
    if event_type == "payment_link.expired":
        return "expired"
    if event_type == "payment_link.cancelled":
        return "cancelled"
    return "inactive"


def _entity_from_payload(body: dict, key: str) -> dict:
    return ((body.get("payload") or {}).get(key) or {}).get("entity") or {}


def payment_fields_from_event(body: dict) -> dict[str, object]:
    """Extract a normalized payment row from a Razorpay webhook body."""
    payment = _entity_from_payload(body, "payment")
    payment_link = _entity_from_payload(body, "payment_link")
    order = _entity_from_payload(body, "order")
    invoice = _entity_from_payload(body, "invoice")

    payment_id = payment.get("id")
    payment_link_id = (
        payment.get("payment_link_id")
        or payment_link.get("id")
        or order.get("payment_link_id")
        or invoice.get("payment_link_id")
    )
    amount = payment.get("amount") or payment_link.get("amount") or order.get("amount")
    currency = payment.get("currency") or payment_link.get("currency") or order.get("currency")
    status = (
        payment.get("status")
        or payment_link.get("status")
        or order.get("status")
        or "paid"
    )
    return {
        "payment_id": str(payment_id) if payment_id else None,
        "payment_link_id": str(payment_link_id) if payment_link_id else None,
        "amount": int(amount or RAZORPAY_PLAN_AMOUNT_PAISA),
        "currency": str(currency or RAZORPAY_PLAN_CURRENCY).upper(),
        "status": str(status).lower(),
    }


def _normalize_notes(raw: object) -> dict[str, str]:
    """Razorpay may send notes as dict or empty list."""
    if isinstance(raw, dict):
        return {str(k): str(v) for k, v in raw.items() if v is not None}
    return {}


def merged_notes_from_webhook_body(body: dict) -> dict[str, str]:
    """
    Combine notes from webhook payload entities.

    Razorpay puts `notes` on different entities depending on the event:
    `payment`, `payment_link`, `order`, or `invoice`. Payment Links often fire
    `payment_link.paid` with notes on the link; some flows only attach notes on `order.paid`.
    """
    payload = body.get("payload") or {}
    merged: dict[str, str] = {}
    for key in ("payment", "payment_link", "order", "invoice"):
        entity = (payload.get(key) or {}).get("entity") or {}
        merged.update(_normalize_notes(entity.get("notes")))
    return merged


def confirm_razorpay_payment_upgrade(
    user_id: uuid.UUID, razorpay_payment_id: str
) -> tuple[str, datetime, dict]:
    """
    Verify a captured Razorpay payment via API and return subscription fields.
    Use when the browser returns from checkout so Pro activates without relying on webhooks
    (required for local dev and robust when webhooks are delayed).
    """
    if not RAZORPAY_KEY_ID or not RAZORPAY_KEY_SECRET:
        raise RuntimeError("RAZORPAY_KEY_ID / RAZORPAY_KEY_SECRET not configured")

    client = razorpay.Client(auth=(RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET))
    try:
        payment = client.payment.fetch(razorpay_payment_id)
    except (
        razorpay.errors.BadRequestError,
        razorpay.errors.ServerError,
        razorpay.errors.GatewayError,
    ) as exc:
        raise ValueError("Payment not found or Razorpay request failed.") from exc

    status_raw = (payment.get("status") or "").lower()
    if status_raw not in {"captured", "authorized"}:
        raise ValueError(f"Payment is not completed (status={status_raw or 'unknown'}).")

    currency = (payment.get("currency") or "").upper()
    if currency and currency != RAZORPAY_PLAN_CURRENCY.upper():
        raise ValueError("Payment currency does not match the configured plan.")

    try:
        amount = int(payment.get("amount") or 0)
    except (TypeError, ValueError) as exc:
        raise ValueError("Invalid payment amount.") from exc
    if amount != RAZORPAY_PLAN_AMOUNT_PAISA:
        raise ValueError("Payment amount does not match the Pro plan.")

    notes = _normalize_notes(payment.get("notes"))
    link_id = payment.get("payment_link_id")
    if not notes.get("user_id") and link_id:
        try:
            link = client.payment_link.fetch(link_id)
            notes = {**_normalize_notes(link.get("notes")), **notes}
        except (
            razorpay.errors.BadRequestError,
            razorpay.errors.ServerError,
            razorpay.errors.GatewayError,
        ):
            pass

    uid_note = notes.get("user_id")
    if not uid_note:
        raise ValueError(
            "Payment has no account linkage. Ensure checkout includes notes or open a support ticket."
        )
    if str(uid_note) != str(user_id):
        raise ValueError("This payment belongs to a different account.")

    return "active", datetime.now(timezone.utc) + timedelta(days=30), payment
