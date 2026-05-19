import { Link } from "react-router-dom";

export function TermsPage() {
  return (
    <div className="min-h-screen bg-[var(--color-bg)] text-ink">
      <main className="mx-auto max-w-3xl px-6 md:px-10 py-12">
        <Link to="/" className="btn-ghost">Back</Link>
        <h1 className="mt-6 font-serif text-3xl">Terms of Service</h1>
        <p className="mt-4 font-serif text-sm text-[var(--color-ink-muted)]">
          Last updated: 2026-04-27
        </p>
        <div className="mt-6 space-y-4 font-serif text-[15px] leading-7">
          <p>
            This product is provided as-is for document search and assistant workflows. You are
            responsible for ensuring uploaded data complies with applicable laws and contracts.
          </p>
          <p>
            Abuse, unauthorized scraping, and attempts to bypass quota or access controls are not
            permitted.
          </p>
          <p>
            Billing subscriptions renew automatically unless canceled through the billing portal.
          </p>
        </div>
      </main>
    </div>
  );
}
