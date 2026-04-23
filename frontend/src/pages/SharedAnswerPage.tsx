import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { AlertTriangle, ArrowLeft, ArrowRight, Loader2 } from "lucide-react";
import { getSharedAnswer, type SharedAnswerPublic } from "../lib/api";
import { MarkdownText } from "../components/MarkdownText";

export function SharedAnswerPage() {
  const { id = "" } = useParams<{ id: string }>();
  const [state, setState] = useState<
    | { kind: "loading" }
    | { kind: "ok"; data: SharedAnswerPublic }
    | { kind: "error"; message: string; status?: number }
  >({ kind: "loading" });

  useEffect(() => {
    if (!id) {
      setState({ kind: "error", message: "Missing share id." });
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        const data = await getSharedAnswer(id);
        if (!cancelled) setState({ kind: "ok", data });
      } catch (err) {
        const msg = err instanceof Error ? err.message : "Could not load";
        if (!cancelled) setState({ kind: "error", message: msg });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [id]);

  return (
    <div className="min-h-screen bg-[var(--color-bg)] text-ink">
      <header className="border-b border-[var(--color-border)] px-6 md:px-10 py-5 flex items-center justify-between">
        <Link to="/" className="flex items-center gap-3 group">
          <div className="size-2 bg-ink" aria-hidden />
          <span className="font-mono text-[11px] uppercase tracking-widest text-[var(--color-ink-muted)] group-hover:text-ink transition-colors">
            AI.Document.Search
          </span>
        </Link>
        <Link
          to="/"
          className="btn-ghost inline-flex items-center gap-1.5"
        >
          <ArrowLeft size={13} strokeWidth={1.5} />
          <span>Open app</span>
        </Link>
      </header>

      <main className="mx-auto max-w-3xl px-6 md:px-10 py-12">
        {state.kind === "loading" && (
          <div className="py-24 grid place-items-center text-[var(--color-ink-muted)]">
            <Loader2 size={18} strokeWidth={1.5} className="animate-spin" />
          </div>
        )}

        {state.kind === "error" && (
          <div
            className="border border-[var(--color-border)] bg-[var(--color-bg-subtle)] p-6 flex gap-3 items-start"
            style={{ borderRadius: 8 }}
          >
            <AlertTriangle
              size={16}
              strokeWidth={1.5}
              className="mt-1 text-[var(--color-danger)] shrink-0"
            />
            <div>
              <p className="font-mono text-[10px] uppercase tracking-widest text-[var(--color-danger)]">
                Not available
              </p>
              <p className="mt-2 font-serif text-[15px]">
                This shared answer couldn't be loaded. It may have been removed
                or the link is invalid.
              </p>
              <p className="mt-1 font-mono text-[11px] text-[var(--color-ink-muted)]">
                {state.message}
              </p>
            </div>
          </div>
        )}

        {state.kind === "ok" && (
          <article className="flex flex-col gap-8">
            <div>
              <p className="font-mono text-[10px] uppercase tracking-widest text-[var(--color-ink-muted)]">
                Shared answer · {formatDate(state.data.created_at)}
              </p>
              <h1 className="mt-4 font-serif text-3xl md:text-4xl leading-tight tracking-tight">
                {state.data.question}
              </h1>
            </div>

            <div className="border-t border-[var(--color-border)] pt-8">
              <MarkdownText content={state.data.answer} />
            </div>

            {state.data.sources.length > 0 && (
              <section>
                <p className="font-mono text-[10px] uppercase tracking-widest text-[var(--color-ink-muted)]">
                  Sources
                </p>
                <ul className="mt-3 flex flex-wrap gap-2">
                  {state.data.sources.map((s, i) => (
                    <li
                      key={i}
                      className="inline-flex items-center gap-1 border border-[var(--color-border)] bg-[var(--color-bg-subtle)] px-2 py-0.5 font-mono text-[10px] uppercase tracking-wider text-[var(--color-ink-muted)]"
                    >
                      {(s.source ?? "source") +
                        (typeof s.page === "number" ? ` · p.${s.page}` : "")}
                    </li>
                  ))}
                </ul>
              </section>
            )}

            <footer className="border-t border-[var(--color-border)] pt-8 flex items-center justify-between">
              <p className="font-serif text-sm text-[var(--color-ink-muted)]">
                Want your own cited answers across your PDFs?
              </p>
              <Link
                to="/register"
                className="btn-primary"
                style={{ padding: "8px 14px" }}
              >
                <span>Create a vault</span>
                <ArrowRight size={12} strokeWidth={1.75} />
              </Link>
            </footer>
          </article>
        )}
      </main>
    </div>
  );
}

function formatDate(iso: string): string {
  try {
    return new Date(iso).toLocaleString(undefined, {
      dateStyle: "medium",
      timeStyle: "short",
    });
  } catch {
    return iso;
  }
}
