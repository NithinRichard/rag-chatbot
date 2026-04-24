"""Stripe billing integration."""

from __future__ import annotations

import os
from typing import TYPE_CHECKING

import stripe

if TYPE_CHECKING:
    from .models_db import User

stripe.api_key = os.getenv("STRIPE_SECRET_KEY", "")

STRIPE_PRICE_ID_PRO = os.getenv("STRIPE_PRICE_ID_PRO", "")
FRONTEND_URL = os.getenv("FRONTEND_URL", "http://localhost:8080")


async def create_checkout_session(user: "User") -> str:
    """Create Stripe Checkout session and return URL to redirect."""
    if not stripe.api_key:
        raise RuntimeError("STRIPE_SECRET_KEY not configured")

    customer = stripe.Customer.create(
        email=user.email,
        metadata={"user_id": str(user.id)},
    )

    checkout = stripe.checkout.Session.create(
        customer=customer.id,
        payment_method_types=["card"],
        line_items=[{"price": STRIPE_PRICE_ID_PRO, "quantity": 1}],
        mode="subscription",
        success_url=f"{FRONTEND_URL}/settings/billing?success=true",
        cancel_url=f"{FRONTEND_URL}/settings/billing?cancelled=true",
        metadata={"user_id": str(user.id)},
    )
    return checkout.url


async def create_portal_session(user: "User") -> str:
    """Create Stripe customer portal session and return URL."""
    if not stripe.api_key:
        raise RuntimeError("STRIPE_SECRET_KEY not configured")

    if not user.stripe_customer_id:
        raise ValueError("No Stripe customer on file")

    portal = stripe.billing_portal.Session.create(
        customer=user.stripe_customer_id,
        return_url=f"{FRONTEND_URL}/settings/billing",
    )
    return portal.url


async def handle_webhook(payload: bytes, sig: str) -> dict:
    """Process Stripe webhook events. Returns event type and data."""
    if not stripe.api_key:
        raise RuntimeError("STRIPE_SECRET_KEY not configured")

    endpoint_secret = os.getenv("STRIPE_WEBHOOK_SECRET", "")
    event = stripe.Webhook.construct_event(payload, sig, endpoint_secret)
    return {"type": event["type"], "data": event["data"]["object"]}