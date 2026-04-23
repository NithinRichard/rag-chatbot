import {
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
  type FormEvent,
  type ForwardedRef,
} from "react";
import { AnimatePresence, motion } from "framer-motion";
import { Pencil, Square, X } from "lucide-react";
import { MessageBubble } from "./MessageBubble";
import type { Message } from "../hooks/useChat";
import { isMac } from "../hooks/useHotkeys";

export interface ChatWindowHandle {
  focus: () => void;
  beginEditLast: (content: string) => void;
}

interface ChatWindowProps {
  title: string;
  subtitle: string;
  messages: Message[];
  isStreaming: boolean;
  disabled: boolean;
  placeholder: string;
  searchAll: boolean;
  onSubmit: (q: string, options?: { mode?: "new" | "edit" }) => void;
  onStop: () => void;
  onRegenerate?: () => void;
  /** Optional actions rendered at the top-right of the chat header. */
  headerRight?: React.ReactNode;
  /** Rendered at the top-left of the chat (mobile hamburger). */
  leftSlot?: React.ReactNode;
  /** Imperative handle for parent to focus / start edit. */
  handleRef?: ForwardedRef<ChatWindowHandle>;
}

const SINGLE_DOC_PROMPTS = [
  "Summarise this document in 5 bullets.",
  "What are the key dates and deadlines?",
  "List the action items or decisions.",
  "Explain the main argument in plain English.",
];

const SEARCH_ALL_PROMPTS = [
  "What common themes appear across my documents?",
  "Compare the main arguments of these documents.",
  "List every deadline across all documents.",
  "Which document talks about X the most?",
];

export function ChatWindow({
  title,
  subtitle,
  messages,
  isStreaming,
  disabled,
  placeholder,
  searchAll,
  onSubmit,
  onStop,
  onRegenerate,
  headerRight,
  leftSlot,
  handleRef,
}: ChatWindowProps) {
  const [value, setValue] = useState("");
  const [editing, setEditing] = useState(false);
  const scrollerRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const metaKey = isMac() ? "⌘" : "Ctrl";

  useImperativeHandle(
    handleRef,
    () => ({
      focus: () => textareaRef.current?.focus(),
      beginEditLast: (content: string) => {
        setEditing(true);
        setValue(content);
        requestAnimationFrame(() => {
          const ta = textareaRef.current;
          if (!ta) return;
          ta.focus();
          ta.setSelectionRange(content.length, content.length);
        });
      },
    }),
    []
  );

  useEffect(() => {
    const el = scrollerRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages]);

  const cancelEdit = () => {
    setEditing(false);
    setValue("");
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    const q = value.trim();
    if (!q || disabled || isStreaming) return;
    const wasEditing = editing;
    setValue("");
    setEditing(false);
    onSubmit(q, wasEditing ? { mode: "edit" } : undefined);
  };

  const onPromptPick = (q: string) => {
    if (disabled || isStreaming) return;
    onSubmit(q);
  };

  return (
    <div className="flex flex-col h-full bg-[var(--color-bg)]">
      <header className="flex items-center justify-between gap-3 border-b border-[var(--color-border)] px-4 md:px-10 py-4 md:py-5">
        <div className="flex items-center gap-3 min-w-0">
          {leftSlot}
          <div className="min-w-0">
            <h2 className="font-serif text-lg md:text-xl leading-tight truncate">
              {title}
            </h2>
            <p className="mt-1 font-mono text-[10px] uppercase tracking-widest text-[var(--color-ink-muted)] truncate">
              {subtitle}
            </p>
          </div>
        </div>
        {headerRight && <div className="shrink-0">{headerRight}</div>}
      </header>

      <div
        ref={scrollerRef}
        className="flex-1 overflow-y-auto scrollbar-thin px-4 md:px-10 py-6 md:py-8"
      >
        {messages.length === 0 ? (
          <EmptyState
            disabled={disabled}
            searchAll={searchAll}
            onPick={onPromptPick}
          />
        ) : (
          <div className="mx-auto max-w-3xl flex flex-col gap-8">
            <AnimatePresence initial={false}>
              {messages.map((m, i) => {
                const isLast = i === messages.length - 1;
                return (
                  <MessageBubble
                    key={m.id}
                    message={m}
                    isStreaming={isStreaming && isLast}
                    isLast={isLast}
                    onRegenerate={
                      m.role === "ai" && isLast && !isStreaming && onRegenerate
                        ? onRegenerate
                        : undefined
                    }
                    onEditUser={
                      m.role === "user" && isLast && !isStreaming
                        ? (content) => {
                            setEditing(true);
                            setValue(content);
                            requestAnimationFrame(() => {
                              const ta = textareaRef.current;
                              if (!ta) return;
                              ta.focus();
                              ta.setSelectionRange(
                                content.length,
                                content.length
                              );
                            });
                          }
                        : undefined
                    }
                  />
                );
              })}
            </AnimatePresence>
          </div>
        )}
      </div>

      <form
        onSubmit={handleSubmit}
        className="border-t border-[var(--color-border)] bg-[var(--color-bg)] px-4 md:px-10 py-4"
      >
        <div className="mx-auto max-w-3xl">
          {editing && (
            <div className="mb-2 flex items-center justify-between gap-3 border border-[var(--color-border)] bg-[var(--color-bg-subtle)] px-3 py-2">
              <div className="flex items-center gap-2 font-mono text-[10px] uppercase tracking-widest text-[var(--color-ink-muted)]">
                <Pencil size={11} strokeWidth={1.75} aria-hidden />
                <span>Editing previous question · replaces the last reply</span>
              </div>
              <button
                type="button"
                onClick={cancelEdit}
                aria-label="Cancel edit"
                className="inline-flex items-center gap-1 px-2 py-0.5 font-mono text-[10px] uppercase tracking-widest text-[var(--color-ink-muted)] hover:text-ink"
              >
                <X size={11} strokeWidth={1.75} aria-hidden />
                <span>Cancel</span>
              </button>
            </div>
          )}
          <div
            className="flex items-end gap-3 border border-[var(--color-border)] bg-[var(--color-bg)] px-4 py-2 focus-within:border-ink transition-colors"
            style={{ borderRadius: 4 }}
          >
            <textarea
              ref={textareaRef}
              value={value}
              onChange={(e) => setValue(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  handleSubmit(e);
                } else if (e.key === "Escape") {
                  if (editing) {
                    cancelEdit();
                  } else {
                    e.currentTarget.blur();
                  }
                }
              }}
              rows={1}
              placeholder={editing ? "Edit your question…" : placeholder}
              disabled={disabled}
              aria-label="Ask a question"
              className="flex-1 resize-none bg-transparent outline-none font-serif text-[15px] py-2 max-h-40 disabled:opacity-50 placeholder:text-[var(--color-ink-muted)] placeholder:font-serif"
            />
            {isStreaming ? (
              <motion.button
                type="button"
                onClick={onStop}
                whileTap={{ scale: 0.96 }}
                aria-label="Stop generating"
                className="btn-primary"
                style={{ padding: "8px 12px" }}
              >
                <Square
                  size={10}
                  strokeWidth={1.5}
                  fill="var(--color-ink-inverse)"
                />
                <span>Stop</span>
              </motion.button>
            ) : (
              <motion.button
                type="submit"
                whileTap={{ scale: 0.96 }}
                disabled={disabled || value.trim().length === 0}
                aria-label="Send message"
                className="btn-primary"
                style={{ padding: "8px 14px" }}
              >
                <span>Send</span>
                <span aria-hidden>→</span>
              </motion.button>
            )}
          </div>
          <div className="mt-3 hidden md:flex items-center justify-center gap-3 font-mono text-[10px] uppercase tracking-widest text-[var(--color-ink-muted)]">
            <span className="inline-flex items-center gap-1">
              <Kbd>↵</Kbd>
              <span>send</span>
            </span>
            <Divider />
            <span className="inline-flex items-center gap-1">
              <Kbd>shift</Kbd>
              <Kbd>↵</Kbd>
              <span>newline</span>
            </span>
            <Divider />
            <span className="inline-flex items-center gap-1">
              <Kbd>{metaKey}</Kbd>
              <Kbd>K</Kbd>
              <span>focus</span>
            </span>
            <Divider />
            <span className="inline-flex items-center gap-1">
              <Kbd>{metaKey}</Kbd>
              <Kbd>/</Kbd>
              <span>search all</span>
            </span>
          </div>
        </div>
      </form>
    </div>
  );
}

function Kbd({ children }: { children: React.ReactNode }) {
  return (
    <kbd className="px-1.5 py-0.5 border border-[var(--color-border)] bg-[var(--color-bg)] text-[10px] leading-none text-ink">
      {children}
    </kbd>
  );
}

function Divider() {
  return (
    <span aria-hidden className="text-[var(--color-border)]">
      ·
    </span>
  );
}

function EmptyState({
  disabled,
  searchAll,
  onPick,
}: {
  disabled: boolean;
  searchAll: boolean;
  onPick: (q: string) => void;
}) {
  const prompts = searchAll ? SEARCH_ALL_PROMPTS : SINGLE_DOC_PROMPTS;
  return (
    <div className="h-full grid place-items-center text-center px-4">
      <div className="max-w-xl w-full">
        <p className="font-mono text-[10px] uppercase tracking-[0.25em] text-[var(--color-ink-muted)]">
          {disabled ? "No document selected" : "Ready"}
        </p>
        <h2 className="mt-5 font-serif text-3xl md:text-4xl leading-tight tracking-tight">
          {disabled
            ? "Pick a document, or search them all."
            : "Ask anything. Cited by design."}
        </h2>
        <p className="mt-5 font-serif text-base text-[var(--color-ink-muted)]">
          {disabled
            ? "Upload a PDF from the sidebar, or toggle Search all documents to query your entire vault at once."
            : "Answers stream in real-time, grounded in your source PDFs with filename + page citations."}
        </p>
        {!disabled && (
          <div className="mt-8 flex flex-col items-stretch gap-2">
            <p className="font-mono text-[10px] uppercase tracking-widest text-[var(--color-ink-muted)] text-left">
              Try asking
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {prompts.map((p) => (
                <button
                  key={p}
                  type="button"
                  onClick={() => onPick(p)}
                  className="text-left border border-[var(--color-border)] bg-[var(--color-bg-subtle)] px-3 py-2.5 font-serif text-[14px] leading-snug text-[var(--color-ink)] hover:border-ink transition-colors"
                  style={{ borderRadius: 6 }}
                >
                  {p}
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
