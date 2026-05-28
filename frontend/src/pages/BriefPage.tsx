import { useCallback, useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import {
  AlertTriangle,
  ArrowLeft,
  Check,
  Copy,
  Link2,
  Loader2,
} from "lucide-react";
import { motion } from "framer-motion";
import { getBrief, type BriefOut, type ExecutiveBriefPayload } from "../lib/api";
import { useAuth } from "../lib/auth";
import { useToast } from "../lib/toast";
import { BriefContent } from "../components/BriefContent";

const easeOut = [0.22, 1, 0.36, 1] as const;

export function BriefPage() {
  const { id = "" } = useParams<{ id: string }>();
  const { token } = useAuth();
  const toast = useToast();
  const [state, setState] = useState<
    | { kind: "loading" }
    | { kind: "ok"; data: BriefOut }
    | { kind: "error"; message: string }
  >({ kind: "loading" });
  const [copiedLink, setCopiedLink] = useState(false);

  useEffect(() => {
    if (!id || !token) {
      setState({ kind: "error", message: "Not found." });
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        const data = await getBrief(token, id);
        if (!cancelled) setState({ kind: "ok", data });
      } catch (err) {
        const msg = err instanceof Error ? err.message : "Could not load brief";
        if (!cancelled) setState({ kind: "error", message: msg });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [id, token]);

  const publicUrl = useCallback(() => {
    return `${window.location.origin}/b/${id}`;
  }, [id]);

  const copyPublicLink = useCallback(() => {
    void navigator.clipboard.writeText(publicUrl()).then(() => {
      setCopiedLink(true);
      toast.success("Link copied", "Share with stakeholders (read-only).");
      setTimeout(() => setCopiedLink(false), 2000);
    });
  }, [publicUrl, toast]);

  const copyMarkdown = useCallback(() => {
    if (state.kind !== "ok") return;
    const p = state.data.payload as ExecutiveBriefPayload;
    const md = briefToMarkdown(state.data.title, p);
    void navigator.clipboard.writeText(md).then(() => {
      toast.success("Copied", "Markdown brief copied to clipboard.");
    });
  }, [state, toast]);

  return (
    <div className="min-h-screen bg-[var(--color-bg)] text-ink">
      <header className="sticky top-0 z-10 backdrop-blur-md border-b border-[var(--color-border)] bg-[color-mix(in_srgb,var(--color-bg)_88%,transparent)] px-4 md:px-10 py-4 flex items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <Link
            to="/"
            aria-label="Back to dashboard"
            className="inline-flex items-center justify-center size-7 -ml-1 text-[var(--color-ink-muted)] hover:text-ink border border-transparent hover:border-[var(--color-border)] transition-colors shrink-0"
            style={{ borderRadius: 6 }}
          >
            <ArrowLeft size={15} strokeWidth={1.5} />
          </Link>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="size-1 bg-ink shrink-0" aria-hidden />
              <p className="font-mono text-[10px] uppercase tracking-[0.22em] text-[var(--color-ink-muted)]">
                Executive brief
              </p>
            </div>
            {state.kind === "ok" && (
              <p
                className="mt-0.5 font-serif text-sm leading-tight truncate max-w-[12rem] sm:max-w-xs md:max-w-md"
                title={state.data.title}
              >
                {state.data.title}
              </p>
            )}
          </div>
        </div>

        {state.kind === "ok" && (
          <div className="flex items-center gap-2 shrink-0">
            <motion.button
              type="button"
              onClick={copyMarkdown}
              whileHover={{ y: -1 }}
              whileTap={{ scale: 0.97 }}
              className="hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1.5 font-mono text-[10px] uppercase tracking-[0.18em] text-[var(--color-ink-muted)] border border-[var(--color-border)] hover:border-ink hover:text-ink transition-colors"
              style={{ borderRadius: 6 }}
            >
              <Copy size={11} strokeWidth={1.5} />
              <span>Copy Markdown</span>
            </motion.button>
            <motion.button
              type="button"
              onClick={copyPublicLink}
              whileHover={{ y: -1 }}
              whileTap={{ scale: 0.97 }}
              className="btn-primary"
              style={{ padding: "8px 12px" }}
            >
              {copiedLink ? (
                <>
                  <Check size={12} strokeWidth={1.75} />
                  <span>Copied</span>
                </>
              ) : (
                <>
                  <Link2 size={12} strokeWidth={1.75} />
                  <span>Share link</span>
                </>
              )}
            </motion.button>
          </div>
        )}
      </header>

      <main className="mx-auto max-w-3xl px-4 md:px-10 py-8 md:py-12">
        {state.kind === "loading" && (
          <div
            className="py-24 grid place-items-center text-[var(--color-ink-muted)]"
            aria-busy="true"
          >
            <div className="flex flex-col items-center gap-3">
              <Loader2 size={20} strokeWidth={1.5} className="animate-spin" />
              <p className="font-mono text-[10px] uppercase tracking-[0.22em]">
                Loading brief…
              </p>
            </div>
          </div>
        )}

        {state.kind === "error" && (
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
            <div>
              <p className="font-mono text-[10px] uppercase tracking-[0.22em] text-[var(--color-danger)]">
                Could not load
              </p>
              <p className="mt-2 font-serif text-[15px] text-ink leading-relaxed">
                {state.message}
              </p>
              <Link
                to="/"
                className="mt-4 inline-flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-[0.18em] text-[var(--color-ink-muted)] hover:text-ink transition-colors"
              >
                <ArrowLeft size={11} strokeWidth={1.5} />
                <span>Back to dashboard</span>
              </Link>
            </div>
          </motion.div>
        )}

        {state.kind === "ok" && (
          <motion.div
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.4, ease: easeOut }}
          >
            <BriefContent
              title={state.data.title}
              createdAt={state.data.created_at}
              payload={state.data.payload as ExecutiveBriefPayload}
            />

            {/* Mobile-only copy markdown — hidden in header on small screens */}
            <div className="mt-8 sm:hidden flex flex-col gap-2 border-t border-[var(--color-border)] pt-6">
              <p className="font-mono text-[10px] uppercase tracking-[0.22em] text-[var(--color-ink-muted)]">
                Export
              </p>
              <button
                type="button"
                onClick={copyMarkdown}
                className="inline-flex items-center justify-center gap-2 px-3 py-2 font-mono text-[10px] uppercase tracking-[0.18em] border border-[var(--color-border)] hover:border-ink transition-colors w-full"
                style={{ borderRadius: 6 }}
              >
                <Copy size={12} strokeWidth={1.5} />
                <span>Copy as Markdown</span>
              </button>
            </div>
          </motion.div>
        )}
      </main>
    </div>
  );
}

function briefToMarkdown(title: string, p: ExecutiveBriefPayload): string {
  const sec = (h: string, items: string[]) => {
    if (!items.length) return "";
    return `## ${h}\n\n${items.map((x) => `- ${x}`).join("\n")}\n\n`;
  };
  return [
    `# ${title}`,
    "",
    "## Summary",
    "",
    p.summary || "",
    "",
    sec("Key decisions", p.key_decisions || []),
    sec("Risks & blockers", p.risks_and_blockers || []),
    sec("Deadlines & action items", p.deadlines_and_action_items || []),
    sec("Open questions", p.open_questions || []),
    sec("Key takeaways", p.key_takeaways || []),
  ]
    .filter(Boolean)
    .join("\n");
}
