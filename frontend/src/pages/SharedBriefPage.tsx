import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { AlertTriangle, ArrowRight, Loader2 } from "lucide-react";
import {
  getPublicBrief,
  type BriefPublic,
  type ExecutiveBriefPayload,
} from "../lib/api";
import { BriefContent } from "../components/BriefContent";

export function SharedBriefPage() {
  const { id = "" } = useParams<{ id: string }>();
  const [state, setState] = useState<
    | { kind: "loading" }
    | { kind: "ok"; data: BriefPublic }
    | { kind: "error"; message: string }
  >({ kind: "loading" });

  useEffect(() => {
    if (!id) {
      setState({ kind: "error", message: "Missing id." });
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        const data = await getPublicBrief(id);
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
          to="/register"
          className="btn-primary"
          style={{ padding: "8px 14px" }}
        >
          <span>Get a vault</span>
          <ArrowRight size={12} strokeWidth={1.75} />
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
                This shared brief could not be loaded. The link may be invalid.
              </p>
              <p className="mt-1 font-mono text-[11px] text-[var(--color-ink-muted)]">
                {state.message}
              </p>
            </div>
          </div>
        )}

        {state.kind === "ok" && (
          <BriefContent
            title={state.data.title}
            createdAt={state.data.created_at}
            payload={state.data.payload as ExecutiveBriefPayload}
            sources={state.data.sources}
            subline="Shared executive brief"
          />
        )}
      </main>
    </div>
  );
}
