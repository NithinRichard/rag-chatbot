import { Link } from "react-router-dom";

export function PrivacyPage() {
  return (
    <div className="min-h-screen bg-[var(--color-bg)] text-ink">
      <main className="mx-auto max-w-3xl px-6 md:px-10 py-12">
        <Link to="/" className="btn-ghost">Back</Link>
        <h1 className="mt-6 font-serif text-3xl">Privacy Policy</h1>
        <p className="mt-4 font-serif text-sm text-[var(--color-ink-muted)]">
          Last updated: 2026-04-27
        </p>
        <div className="mt-6 space-y-4 font-serif text-[15px] leading-7">
          <p>
            We store your account profile, uploaded documents, generated embeddings, and chat
            history to provide retrieval and assistant responses.
          </p>
          <p>
            Shared links are public by URL and should be treated as externally accessible until
            revoked or expired. Do not share confidential data through public links unless your
            organization approves it.
          </p>
          <p>
            You can delete your account from Settings. Deletion removes account data and associated
            resources from active storage.
          </p>
        </div>
      </main>
    </div>
  );
}
