# Security policy

Thanks for helping keep AI Document Search and its users safe.

## Supported versions

This project is pre-1.0 and moves quickly. **Only the latest commit on `main`
and the most recent tagged release receive security fixes.** Older versions are
expected to be redeployed from the latest image.

## Reporting a vulnerability

**Please do not open a public GitHub issue or pull request for a security
problem.** Public disclosure before a fix is in place puts every existing
deployment at risk.

Instead, report it privately via **GitHub Security Advisories**:

1. Go to the **Security** tab of this repository.
2. Click **"Report a vulnerability"** → fill in the form.

If you cannot use Security Advisories, open a minimal placeholder issue titled
**"Security report — please contact me privately"** with no technical details,
and a maintainer will reach out.

### What to include

- A description of the vulnerability and the impact.
- Reproduction steps (or a proof-of-concept) against a fresh clone of the repo.
- The affected files, endpoints, or configurations.
- Whether the issue requires authentication, admin access, or a specific
  network position.

We aim to:

- **Acknowledge** your report within **48 hours**.
- **Assess and triage** within **7 days**.
- Ship a fix in the **next release** (typically 1–4 weeks depending on severity).

We will credit reporters in the release notes unless you ask to remain
anonymous.

## Out of scope

The following are **not** treated as vulnerabilities:

- Reports based on outdated dependencies that have **no known exploitable CVE**.
- Missing security headers on endpoints that explicitly serve untrusted data
  to a single authenticated user.
- Issues that require an attacker to already have full server access (e.g. an
  env var with secrets being readable on disk).
- Findings against a deployment that was **not built from this repo**
  unmodified, or that disables documented safety features (rate limits,
  authentication, etc.).
- Self-XSS that requires the user to paste attacker-supplied script into their
  own browser.

## Coordinated disclosure

We follow standard 90-day coordinated disclosure. If you intend to publish
your research, please coordinate the date with us so users have time to
upgrade.

---

## Threat model & current safeguards (for context)

These are documented so reporters can focus their effort and so users know what
to verify in their own deployments.

- **Authentication:** JWT via FastAPI-Users, plus per-user API keys
  (`X-API-Key`) that are stored hashed. JWTs are signed with `JWT_SECRET`,
  which **must** be set to a long random value in production.
- **Multi-tenancy:** Every document, chunk, conversation, and message row
  carries `user_id`. All retrieval queries filter on `user_id`. A bug allowing
  one user to read another user's data is **the highest-severity class** of
  issue in this codebase.
- **File uploads:** PDFs only, size-capped (`MAX_DOCUMENT_*` env vars), stored
  under `DATA_DIR/<user_id>/<doc_id>/source.pdf`. The source file is deleted
  after indexing.
- **LLM injection:** The system prompt is fixed and untrusted PDF content is
  passed as context with a "answer only from context" instruction. There is no
  tool use or file-system access exposed to the LLM.
- **Rate limiting:** In-memory limits on upload, chat, brief, and share
  endpoints (see `app/rate_limit.py`). Not a replacement for an upstream WAF.
- **Password reset:** Signed JWT, 1-hour TTL, single-use semantics enforced by
  password-hash rotation. Requests never reveal whether an email is registered.
- **Billing webhooks:** Razorpay webhook signature is verified before any
  state change (`stripe_service.py`).

Known limitations are listed in [README.md → Known Limitations](./README.md#known-limitations).
