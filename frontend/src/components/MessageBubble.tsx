import { useEffect, useState } from "react";
import { motion } from "framer-motion";
import { Check, Copy, ExternalLink, Link2, Pencil, RefreshCw } from "lucide-react";
import type { Message } from "../hooks/useChat";
import { MarkdownText } from "./MarkdownText";
import { useOpenPdf } from "../hooks/useOpenPdf";
import { useAuth } from "../lib/auth";
import { useToast } from "../lib/toast";
import { createShare, type ChatSource } from "../lib/api";

interface MessageBubbleProps {
  message: Message;
  isStreaming: boolean;
  /** True when this is the last message in the conversation. */
  isLast?: boolean;
  /** Regenerate the last assistant reply. Passed in from the chat page. */
  onRegenerate?: () => void;
  /** Edit the last user question; caller pipes its text into the composer. */
  onEditUser?: (content: string) => void;
}

export function MessageBubble({
  message,
  isStreaming,
  isLast,
  onRegenerate,
  onEditUser,
}: MessageBubbleProps) {
  const isUser = message.role === "user";
  const showCaret = !isUser && isStreaming && !message.error;
  const content = message.error ? message.error : message.content;

  if (isUser) {
    const canEdit =
      Boolean(onEditUser) && !isStreaming && isLast && message.content.length > 0;
    return (
      <motion.div
        layout
        initial={{ opacity: 0, y: 6 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.18, ease: "easeOut" }}
        className="flex flex-col items-end gap-1.5"
      >
        <div
          data-user-bubble="true"
          className="max-w-[min(70ch,85%)] bg-ink text-inverse px-4 py-2.5 font-mono text-[13px] leading-relaxed whitespace-pre-wrap"
          style={{ borderRadius: 2 }}
        >
          {content}
        </div>
        {canEdit && (
          <button
            type="button"
            onClick={() => onEditUser?.(message.content)}
            aria-label="Edit question"
            className="inline-flex items-center gap-1.5 border border-[var(--color-border)] bg-[var(--color-bg)] px-2 py-1 font-mono text-[10px] uppercase tracking-wider text-[var(--color-ink-muted)] hover:border-ink hover:text-ink transition-colors"
          >
            <Pencil size={11} strokeWidth={1.75} aria-hidden />
            <span>Edit</span>
          </button>
        )}
      </motion.div>
    );
  }

  const showActions =
    !isStreaming && !message.error && message.content.trim().length > 0;
  const liveDurationMs =
    typeof message.startedAt === "number" &&
    typeof message.endedAt === "number"
      ? message.endedAt - message.startedAt
      : null;
  const persistedDurationMs =
    typeof message.durationMsFromServer === "number"
      ? message.durationMsFromServer
      : null;
  const durationMs = liveDurationMs ?? persistedDurationMs;
  const showMeta =
    !isStreaming &&
    !message.error &&
    durationMs !== null &&
    typeof message.tokenCount === "number";

  return (
    <motion.article
      layout
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.18, ease: "easeOut" }}
      className="flex gap-3 items-start"
    >
      <div
        className="mt-1 size-1.5 shrink-0 bg-[var(--color-accent)]"
        aria-hidden
      />
      <div className="min-w-0 flex-1">
        {message.error ? (
          <p className="font-serif text-[15px] leading-relaxed text-[var(--color-danger)] whitespace-pre-wrap">
            {content}
          </p>
        ) : (
          <div>
            {content.length === 0 && showCaret ? (
              <span className="typing-caret font-serif text-[15px]" />
            ) : (
              <div className="relative">
                <MarkdownText content={content} />
                {showCaret && (
                  <span
                    className="typing-caret inline-block ml-1 font-serif text-[15px]"
                    aria-hidden
                  />
                )}
              </div>
            )}
          </div>
        )}

        {message.sources && message.sources.length > 0 && (
          <SourceChips sources={message.sources} />
        )}

        {showActions && (
          <MessageActions
            content={message.content}
            sources={message.sources}
            canRegenerate={Boolean(isLast && onRegenerate)}
            onRegenerate={onRegenerate}
          />
        )}

        {showMeta && (
          <MetaRow
            durationMs={durationMs ?? 0}
            tokens={message.tokenCount ?? 0}
          />
        )}
      </div>
    </motion.article>
  );
}

function SourceChips({ sources }: { sources: ChatSource[] }) {
  const openPdf = useOpenPdf();
  return (
    <div className="mt-3 flex flex-wrap gap-2">
      {sources.map((s, i) => {
        const label = `${truncateFilename(s.source ?? "source")}${
          typeof s.page === "number" ? ` · p.${s.page}` : ""
        }`;
        const canOpen = Boolean(s.doc_id);
        if (!canOpen) {
          return (
            <span
              key={i}
              className="inline-flex items-center gap-1 border border-[var(--color-border)] bg-[var(--color-bg-subtle)] px-2 py-0.5 font-mono text-[10px] uppercase tracking-wider text-[var(--color-ink-muted)]"
            >
              {label}
            </span>
          );
        }
        return (
          <button
            key={i}
            type="button"
            onClick={() =>
              openPdf({
                docId: s.doc_id!,
                page: s.page,
                label: s.source ?? undefined,
              })
            }
            title={`Open ${s.source ?? "PDF"}${
              typeof s.page === "number" ? ` at page ${s.page}` : ""
            }`}
            className="inline-flex items-center gap-1 border border-[var(--color-border)] bg-[var(--color-bg-subtle)] px-2 py-0.5 font-mono text-[10px] uppercase tracking-wider text-[var(--color-ink-muted)] hover:border-ink hover:text-ink transition-colors"
          >
            <span>{label}</span>
            <ExternalLink size={10} strokeWidth={1.75} aria-hidden />
          </button>
        );
      })}
    </div>
  );
}

function MessageActions({
  content,
  sources,
  canRegenerate,
  onRegenerate,
}: {
  content: string;
  sources?: ChatSource[];
  canRegenerate?: boolean;
  onRegenerate?: () => void;
}) {
  const [copied, setCopied] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [sharedOK, setSharedOK] = useState(false);
  const { token } = useAuth();
  const toast = useToast();

  useEffect(() => {
    if (!copied) return;
    const t = window.setTimeout(() => setCopied(false), 1800);
    return () => window.clearTimeout(t);
  }, [copied]);

  useEffect(() => {
    if (!sharedOK) return;
    const t = window.setTimeout(() => setSharedOK(false), 1800);
    return () => window.clearTimeout(t);
  }, [sharedOK]);

  const onCopy = async () => {
    const text = formatForClipboard(content, sources);
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
      } else {
        fallbackCopy(text);
      }
      setCopied(true);
    } catch {
      toast.error("Copy failed", "Your browser blocked clipboard access.");
    }
  };

  const onShare = async () => {
    if (!token || sharing) return;
    setSharing(true);
    try {
      const { id } = await createShare(token, {
        question: findLatestQuestion() ?? "Shared answer",
        answer: content,
        sources: sources ?? [],
      });
      const url = `${window.location.origin}/shared/${id}`;
      try {
        if (navigator.clipboard?.writeText) {
          await navigator.clipboard.writeText(url);
        } else {
          fallbackCopy(url);
        }
      } catch {
        // clipboard may be blocked in sandboxed contexts; toast still works
      }
      setSharedOK(true);
      toast.success("Share link copied", url);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Could not create link";
      toast.error("Share failed", msg);
    } finally {
      setSharing(false);
    }
  };

  return (
    <div className="mt-3 flex items-center gap-1.5">
      <button
        type="button"
        onClick={onCopy}
        aria-label="Copy answer"
        className="inline-flex items-center gap-1.5 border border-[var(--color-border)] bg-[var(--color-bg)] px-2 py-1 font-mono text-[10px] uppercase tracking-wider text-[var(--color-ink-muted)] hover:border-ink hover:text-ink transition-colors"
      >
        {copied ? (
          <>
            <Check size={11} strokeWidth={1.75} aria-hidden />
            <span>Copied</span>
          </>
        ) : (
          <>
            <Copy size={11} strokeWidth={1.75} aria-hidden />
            <span>Copy</span>
          </>
        )}
      </button>
      <button
        type="button"
        onClick={onShare}
        disabled={sharing}
        aria-label="Share answer"
        className="inline-flex items-center gap-1.5 border border-[var(--color-border)] bg-[var(--color-bg)] px-2 py-1 font-mono text-[10px] uppercase tracking-wider text-[var(--color-ink-muted)] hover:border-ink hover:text-ink transition-colors disabled:opacity-50"
      >
        {sharedOK ? (
          <>
            <Check size={11} strokeWidth={1.75} aria-hidden />
            <span>Link copied</span>
          </>
        ) : (
          <>
            <Link2 size={11} strokeWidth={1.75} aria-hidden />
            <span>{sharing ? "Sharing…" : "Share"}</span>
          </>
        )}
      </button>
      {canRegenerate && onRegenerate && (
        <button
          type="button"
          onClick={onRegenerate}
          aria-label="Regenerate answer"
          className="inline-flex items-center gap-1.5 border border-[var(--color-border)] bg-[var(--color-bg)] px-2 py-1 font-mono text-[10px] uppercase tracking-wider text-[var(--color-ink-muted)] hover:border-ink hover:text-ink transition-colors"
        >
          <RefreshCw size={11} strokeWidth={1.75} aria-hidden />
          <span>Regenerate</span>
        </button>
      )}
    </div>
  );
}

function MetaRow({
  durationMs,
  tokens,
}: {
  durationMs: number;
  tokens: number;
}) {
  const seconds = durationMs / 1000;
  const time =
    seconds < 1
      ? `${Math.max(0, Math.round(durationMs))} ms`
      : seconds < 10
        ? `${seconds.toFixed(2)} s`
        : `${seconds.toFixed(1)} s`;
  return (
    <p className="mt-2 font-mono text-[10px] uppercase tracking-widest text-[var(--color-ink-muted)]">
      {time} · {tokens.toLocaleString()} tokens
    </p>
  );
}

/** Best-effort: read the closest preceding user message text from the DOM. */
function findLatestQuestion(): string | null {
  if (typeof document === "undefined") return null;
  const bubbles = document.querySelectorAll<HTMLElement>(
    "[data-user-bubble='true']"
  );
  const last = bubbles[bubbles.length - 1];
  return last?.textContent?.trim() || null;
}

function formatForClipboard(content: string, sources?: ChatSource[]): string {
  const trimmed = content.trimEnd();
  if (!sources || sources.length === 0) return trimmed;
  const lines = sources
    .map((s) => {
      const name = s.source ?? "source";
      const page =
        typeof s.page === "number" && s.page > 0 ? `, p. ${s.page}` : "";
      return `- ${name}${page}`;
    })
    .join("\n");
  return `${trimmed}\n\nSources:\n${lines}`;
}

function fallbackCopy(text: string): void {
  const ta = document.createElement("textarea");
  ta.value = text;
  ta.setAttribute("readonly", "");
  ta.style.position = "fixed";
  ta.style.opacity = "0";
  document.body.appendChild(ta);
  ta.select();
  try {
    document.execCommand("copy");
  } finally {
    document.body.removeChild(ta);
  }
}

function truncateFilename(s: string): string {
  if (s.length <= 36) return s;
  return s.slice(0, 20) + "…" + s.slice(-12);
}
