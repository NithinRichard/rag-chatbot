import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import {
  AlertTriangle,
  ArrowLeft,
  FileText,
  Loader2,
  Quote,
  ScanSearch,
} from "lucide-react";
import { motion } from "framer-motion";
import { getSharedAnswer, type SharedAnswerPublic } from "../lib/api";
import { MarkdownText } from "../components/MarkdownText";
import {
  PublicPageCTA,
  PublicPageHeader,
} from "../components/PublicPageHeader";

const easeOut = [0.22, 1, 0.36, 1] as const;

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
      <PublicPageHeader
        cta={
          <Link
            to="/"
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 font-mono text-[10px] uppercase tracking-[0.22em] text-[var(--color-ink-muted)] hover:text-ink border border-[var(--color-border)] hover:border-ink transition-colors"
            style={{ borderRadius: 6 }}
          >
            <ArrowLeft size={11} strokeWidth={1.5} />
            <span>Open app</span>
          </Link>
        }
      />

      <main className="mx-auto max-w-3xl px-6 md:px-10 py-14">
        {state.kind === "loading" && <LoadingPanel />}

        {state.kind === "error" && (
          <ErrorPanel message={state.message} />
        )}

        {state.kind === "ok" && (
          <SharedArticle data={state.data} />
        )}
      </main>
    </div>
  );
}

function LoadingPanel() {
  return (
    <div
      className="py-24 grid place-items-center text-[var(--color-ink-muted)]"
      aria-busy="true"
    >
      <div className="flex flex-col items-center gap-3">
        <Loader2 size={20} strokeWidth={1.5} className="animate-spin" />
        <p className="font-mono text-[10px] uppercase tracking-[0.22em]">
          Loading shared answer
        </p>
      </div>
    </div>
  );
}

function ErrorPanel({ message }: { message: string }) {
  return (
    <motion.div
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.3, ease: easeOut }}
      className="border border-[color-mix(in_srgb,var(--color-danger)_40%,transparent)] bg-[color-mix(in_srgb,var(--color-danger)_5%,transparent)] p-6 flex gap-3 items-start"
      style={{ borderRadius: 10 }}
      role="alert"
    >
      <AlertTriangle
        size={16}
        strokeWidth={1.5}
        className="mt-1 text-[var(--color-danger)] shrink-0"
        aria-hidden
      />
      <div className="flex-1 min-w-0">
        <p className="font-mono text-[10px] uppercase tracking-[0.22em] text-[var(--color-danger)]">
          Not available
        </p>
        <p className="mt-2 font-serif text-[16px] leading-relaxed text-ink">
          This shared answer couldn't be loaded. It may have been removed or
          the link is invalid.
        </p>
        <p className="mt-2 font-mono text-[10px] uppercase tracking-[0.18em] text-[var(--color-ink-muted)]">
          {message}
        </p>
      </div>
    </motion.div>
  );
}

function SharedArticle({ data }: { data: SharedAnswerPublic }) {
  return (
    <motion.article
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.4, ease: easeOut }}
      className="flex flex-col gap-10"
    >
      {/* Title block */}
      <header>
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="inline-flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-[0.22em] text-[var(--color-accent)] border border-[color-mix(in_srgb,var(--color-accent)_30%,transparent)] bg-[color-mix(in_srgb,var(--color-accent)_8%,transparent)] px-2 py-1">
            <ScanSearch size={11} strokeWidth={1.5} aria-hidden />
            Shared answer
          </span>
          <span className="inline-flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-[0.22em] text-[var(--color-ink-muted)] border border-[var(--color-border)] px-2 py-1">
            {formatDate(data.created_at)}
          </span>
        </div>

        <h1 className="mt-6 font-serif text-3xl md:text-[2.5rem] leading-[1.1] tracking-tight">
          {data.question}
        </h1>

        {/* Accent rule under the headline */}
        <div className="mt-6 flex items-center gap-3">
          <span aria-hidden className="size-1 bg-ink" />
          <span aria-hidden className="flex-1 h-px bg-[var(--color-border)]" />
        </div>
      </header>

      {/* Answer body */}
      <section className="relative pl-5">
        <span
          aria-hidden
          className="absolute left-0 top-1 bottom-1 w-[3px] bg-ink"
          style={{ borderRadius: 2 }}
        />
        <div className="flex items-center gap-2 mb-3">
          <Quote
            size={13}
            strokeWidth={1.5}
            className="text-[var(--color-ink-muted)]"
            aria-hidden
          />
          <p className="font-mono text-[10px] uppercase tracking-[0.22em] text-[var(--color-ink-muted)]">
            Cited answer
          </p>
        </div>
        <div className="font-serif text-[16.5px] leading-[1.75] text-ink">
          <MarkdownText content={data.answer} />
        </div>
      </section>

      {/* Sources */}
      {data.sources.length > 0 && (
        <section>
          <div className="flex items-baseline gap-3">
            <span aria-hidden className="size-1 bg-ink translate-y-[-2px]" />
            <p className="font-mono text-[10px] uppercase tracking-[0.22em] text-[var(--color-ink-muted)]">
              Sources · {data.sources.length}
            </p>
            <span aria-hidden className="flex-1 h-px bg-[var(--color-border)]" />
          </div>
          <ul className="mt-4 flex flex-wrap gap-2">
            {data.sources.map((s, i) => (
              <motion.li
                key={i}
                initial={{ opacity: 0, y: 3 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{
                  duration: 0.25,
                  ease: easeOut,
                  delay: 0.04 * i,
                }}
                className="inline-flex items-center gap-2 border border-[var(--color-border)] bg-[var(--color-bg-subtle)] px-2.5 py-1.5"
                style={{ borderRadius: 6 }}
                title={s.source ?? "source"}
              >
                <span
                  aria-hidden
                  className="font-mono text-[9.5px] uppercase tracking-[0.18em] tabular-nums text-[var(--color-ink-muted)]"
                >
                  {String(i + 1).padStart(2, "0")}
                </span>
                <FileText
                  size={11}
                  strokeWidth={1.5}
                  className="text-[var(--color-ink-muted)] shrink-0"
                  aria-hidden
                />
                <span className="font-serif text-[12.5px] text-ink truncate max-w-[14rem]">
                  {s.source ?? "source"}
                </span>
                {typeof s.page === "number" && (
                  <span className="font-mono text-[10px] uppercase tracking-[0.18em] text-[var(--color-ink-muted)]">
                    p.{s.page}
                  </span>
                )}
              </motion.li>
            ))}
          </ul>
        </section>
      )}

      {/* Footer CTA */}
      <footer className="border-t border-[var(--color-border)] pt-8 flex flex-wrap items-center justify-between gap-4">
        <div>
          <p className="font-serif text-[15.5px] text-ink leading-snug">
            Want your own cited answers across your PDFs?
          </p>
          <p className="mt-1 font-mono text-[10px] uppercase tracking-[0.22em] text-[var(--color-ink-muted)]">
            Self-hosted · groq + ollama · auto-intelligence on every upload
          </p>
        </div>
        <PublicPageCTA to="/register">Create a vault</PublicPageCTA>
      </footer>
    </motion.article>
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
