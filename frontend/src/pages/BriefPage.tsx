import { useCallback, useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { ArrowLeft, Check, Link2, Loader2 } from "lucide-react";
import { getBrief, type BriefOut, type ExecutiveBriefPayload } from "../lib/api";
import { useAuth } from "../lib/auth";
import { useToast } from "../lib/toast";
import { BriefContent } from "../components/BriefContent";

export function BriefPage() {
  const { id = "" } = useParams<{ id: string }>();
  const { token } = useAuth();
  const toast = useToast();
  const [state, setState] = useState<
    | { kind: "loading" }
    | { kind: "ok"; data: BriefOut }
    | { kind: "error"; message: string }
  >({ kind: "loading" });
  const [copied, setCopied] = useState(false);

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
    const origin = window.location.origin;
    return `${origin}/b/${id}`;
  }, [id]);

  const copyPublicLink = useCallback(() => {
    void navigator.clipboard.writeText(publicUrl()).then(() => {
      setCopied(true);
      toast.success("Link copied", "Share with stakeholders (read-only).");
      setTimeout(() => setCopied(false), 2000);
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
      <header className="border-b border-[var(--color-border)] px-4 md:px-10 py-4 flex items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <Link
            to="/"
            className="btn-ghost inline-flex items-center gap-1.5 shrink-0"
          >
            <ArrowLeft size={14} strokeWidth={1.5} />
            <span>Back</span>
          </Link>
        </div>
        {state.kind === "ok" && (
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={copyMarkdown}
              className="btn-ghost text-[12px] hidden sm:inline"
            >
              Copy Markdown
            </button>
            <button
              type="button"
              onClick={copyPublicLink}
              className="btn-primary"
              style={{ padding: "8px 12px" }}
            >
              {copied ? (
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
            </button>
          </div>
        )}
      </header>

      <main className="mx-auto max-w-3xl px-4 md:px-10 py-8 md:py-10">
        {state.kind === "loading" && (
          <div className="py-24 grid place-items-center text-[var(--color-ink-muted)]">
            <Loader2 size={20} strokeWidth={1.5} className="animate-spin" />
          </div>
        )}
        {state.kind === "error" && (
          <p className="font-serif text-[15px] text-[var(--color-danger)]">
            {state.message}
          </p>
        )}
        {state.kind === "ok" && (
          <BriefContent
            title={state.data.title}
            createdAt={state.data.created_at}
            payload={state.data.payload as ExecutiveBriefPayload}
          />
        )}
      </main>
    </div>
  );
}

function briefToMarkdown(
  title: string,
  p: ExecutiveBriefPayload
): string {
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
