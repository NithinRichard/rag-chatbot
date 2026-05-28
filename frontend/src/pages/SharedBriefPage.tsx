import { useEffect, useState } from "react";
import { useParams } from "react-router-dom";
import { AlertTriangle, Loader2 } from "lucide-react";
import { motion } from "framer-motion";
import {
  getPublicBrief,
  type BriefPublic,
  type ExecutiveBriefPayload,
} from "../lib/api";
import { BriefContent } from "../components/BriefContent";
import {
  PublicPageCTA,
  PublicPageHeader,
} from "../components/PublicPageHeader";

const easeOut = [0.22, 1, 0.36, 1] as const;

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
      <PublicPageHeader
        cta={<PublicPageCTA to="/register">Get a vault</PublicPageCTA>}
      />

      <main className="mx-auto max-w-3xl px-6 md:px-10 py-14">
        {state.kind === "loading" && (
          <div
            className="py-24 grid place-items-center text-[var(--color-ink-muted)]"
            aria-busy="true"
          >
            <div className="flex flex-col items-center gap-3">
              <Loader2 size={20} strokeWidth={1.5} className="animate-spin" />
              <p className="font-mono text-[10px] uppercase tracking-[0.22em]">
                Loading executive brief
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
            <div className="flex-1 min-w-0">
              <p className="font-mono text-[10px] uppercase tracking-[0.22em] text-[var(--color-danger)]">
                Not available
              </p>
              <p className="mt-2 font-serif text-[16px] leading-relaxed text-ink">
                This shared brief could not be loaded. The link may be invalid
                or revoked.
              </p>
              <p className="mt-2 font-mono text-[10px] uppercase tracking-[0.18em] text-[var(--color-ink-muted)]">
                {state.message}
              </p>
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
              sources={state.data.sources}
              subline="Shared executive brief"
            />

            <footer className="mt-12 border-t border-[var(--color-border)] pt-8 flex flex-wrap items-center justify-between gap-4">
              <div>
                <p className="font-serif text-[15.5px] text-ink leading-snug">
                  Want briefs like this on your own documents?
                </p>
                <p className="mt-1 font-mono text-[10px] uppercase tracking-[0.22em] text-[var(--color-ink-muted)]">
                  Auto-generated on upload · summary · risks · suggested questions
                </p>
              </div>
              <PublicPageCTA to="/register">Create a vault</PublicPageCTA>
            </footer>
          </motion.div>
        )}
      </main>
    </div>
  );
}
