import {
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
  type FormEvent,
  type ForwardedRef,
} from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  ArrowDown,
  FileUp,
  Pencil,
  Sparkles,
  Square,
  Timer,
  X,
} from "lucide-react";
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
  /** When the message list is empty, render this instead of the default
   *  "Ask anything" empty state. Used by the dashboard to show the
   *  auto-generated document intelligence panel. */
  emptyStateContent?: React.ReactNode;
  /** Whether the user has at least one document in their vault. Drives the
   *  copy and visuals in the empty state hero. */
  hasDocuments?: boolean;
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
  emptyStateContent,
  hasDocuments = true,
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
          emptyStateContent ?? (
            <EmptyState
              disabled={disabled}
              searchAll={searchAll}
              hasDocuments={hasDocuments}
              onPick={onPromptPick}
            />
          )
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
  hasDocuments,
  onPick,
}: {
  disabled: boolean;
  searchAll: boolean;
  hasDocuments: boolean;
  onPick: (q: string) => void;
}) {
  // First-run hero: no documents at all. This is the most important empty
  // state — onboarding lives here. Show the three-step value proposition.
  if (!hasDocuments) {
    return <FirstRunHero />;
  }

  if (disabled) {
    return <SelectScopeHero />;
  }

  const prompts = searchAll ? SEARCH_ALL_PROMPTS : SINGLE_DOC_PROMPTS;
  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.25, ease: [0.22, 1, 0.36, 1] }}
      className="h-full grid place-items-center text-center px-4"
    >
      <div className="max-w-xl w-full">
        <span className="inline-flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-[0.22em] text-[var(--color-accent)] border border-[color-mix(in_srgb,var(--color-accent)_30%,transparent)] bg-[color-mix(in_srgb,var(--color-accent)_8%,transparent)] px-2 py-1">
          <Sparkles size={11} strokeWidth={1.5} aria-hidden />
          Ready
        </span>
        <h2 className="mt-5 font-serif text-3xl md:text-4xl leading-tight tracking-tight">
          Ask anything. Cited by design.
        </h2>
        <p className="mt-5 font-serif text-[15px] text-[var(--color-ink-muted)] leading-relaxed">
          Answers stream in real-time, grounded in your source PDFs with
          filename and page citations.
        </p>
        <div className="mt-8 flex flex-col items-stretch gap-2">
          <p className="font-mono text-[10px] uppercase tracking-[0.22em] text-[var(--color-ink-muted)] text-left">
            Try asking
          </p>
          <motion.div
            initial={{ opacity: 0 }}
            animate={{
              opacity: 1,
              transition: { staggerChildren: 0.06, delayChildren: 0.1 },
            }}
            className="grid grid-cols-1 sm:grid-cols-2 gap-2"
          >
            {prompts.map((p) => (
              <motion.button
                key={p}
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                whileHover={{ y: -1 }}
                whileTap={{ scale: 0.99 }}
                transition={{ duration: 0.18 }}
                type="button"
                onClick={() => onPick(p)}
                className="text-left border border-[var(--color-border)] bg-[var(--color-bg-subtle)] px-3 py-2.5 font-serif text-[14px] leading-snug text-[var(--color-ink)] hover:border-ink hover:bg-[var(--color-surface)] transition-colors"
                style={{ borderRadius: 6 }}
              >
                {p}
              </motion.button>
            ))}
          </motion.div>
        </div>
      </div>
    </motion.div>
  );
}

const ONBOARDING_STEPS = [
  {
    Icon: FileUp,
    label: "Upload",
    desc: "Drop any PDF in the sidebar. Privately stored in your vault.",
  },
  {
    Icon: Timer,
    label: "Auto-index",
    desc: "Chunks, embeddings, and an executive summary in ~30 seconds.",
  },
  {
    Icon: Sparkles,
    label: "Ask",
    desc: "Streaming answers with filename and page-level citations.",
  },
];

function FirstRunHero() {
  return (
    <div className="h-full grid place-items-center px-4 relative">
      {/* Subtle grid + accent glow background to mark this as the hero state */}
      <div className="absolute inset-0 grid-bg opacity-30" aria-hidden />
      <div
        aria-hidden
        className="pointer-events-none absolute -top-10 left-1/3 size-72 rounded-full opacity-50 blur-3xl"
        style={{
          background:
            "radial-gradient(circle, color-mix(in srgb, var(--color-accent) 18%, transparent), transparent 70%)",
        }}
      />

      <motion.div
        initial={{ opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.4, ease: [0.22, 1, 0.36, 1] }}
        className="relative max-w-2xl w-full text-center"
      >
        <span className="inline-flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-[0.22em] text-[var(--color-accent)] border border-[color-mix(in_srgb,var(--color-accent)_30%,transparent)] bg-[color-mix(in_srgb,var(--color-accent)_8%,transparent)] px-2 py-1">
          <Sparkles size={11} strokeWidth={1.5} aria-hidden />
          Welcome — let's index your first document
        </span>

        <h2 className="mt-6 font-serif text-3xl md:text-[2.4rem] leading-[1.1] tracking-tight">
          Your private document intelligence,
          <br className="hidden md:inline" />
          <span className="text-[var(--color-ink-muted)]"> ready in seconds.</span>
        </h2>

        <p className="mt-5 font-serif text-[15px] text-[var(--color-ink-muted)] leading-relaxed max-w-prose mx-auto">
          Upload a PDF and get an auto-generated summary, key entities, risk
          flags, and five suggested questions — before you type a single word.
          Every answer cites the exact filename and page.
        </p>

        <motion.ol
          initial={{ opacity: 0 }}
          animate={{
            opacity: 1,
            transition: { staggerChildren: 0.1, delayChildren: 0.2 },
          }}
          className="mt-10 grid grid-cols-1 md:grid-cols-3 gap-3 text-left"
        >
          {ONBOARDING_STEPS.map(({ Icon, label, desc }, i) => (
            <motion.li
              key={label}
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.35, ease: [0.22, 1, 0.36, 1] }}
              className="relative border border-[var(--color-border)] bg-[var(--color-bg-subtle)] p-4 flex flex-col gap-2.5"
              style={{ borderRadius: 10 }}
            >
              <div className="flex items-center gap-2">
                <span
                  aria-hidden
                  className="inline-flex items-center justify-center size-7 bg-ink text-inverse"
                  style={{ borderRadius: 6 }}
                >
                  <Icon size={14} strokeWidth={1.5} />
                </span>
                <span className="font-mono text-[10px] tabular-nums uppercase tracking-[0.22em] text-[var(--color-ink-muted)]">
                  Step {String(i + 1).padStart(2, "0")}
                </span>
                <span className="ml-auto font-mono text-[10px] uppercase tracking-[0.18em] text-ink">
                  {label}
                </span>
              </div>
              <p className="font-serif text-[13.5px] leading-relaxed text-ink">
                {desc}
              </p>
            </motion.li>
          ))}
        </motion.ol>

        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ delay: 0.55, duration: 0.3 }}
          className="mt-10 inline-flex items-center gap-2 font-mono text-[10px] uppercase tracking-[0.22em] text-[var(--color-ink-muted)]"
        >
          <ArrowDown
            size={12}
            strokeWidth={1.75}
            aria-hidden
            className="md:hidden"
          />
          <span className="hidden md:inline">←</span>
          <span>Upload a PDF from the sidebar to begin</span>
        </motion.div>
      </motion.div>
    </div>
  );
}

function SelectScopeHero() {
  return (
    <motion.div
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.25 }}
      className="h-full grid place-items-center text-center px-4"
    >
      <div className="max-w-xl w-full">
        <span className="font-mono text-[10px] uppercase tracking-[0.22em] text-[var(--color-ink-muted)]">
          No scope selected
        </span>
        <h2 className="mt-4 font-serif text-3xl md:text-4xl leading-tight tracking-tight">
          Pick a document, or search them all.
        </h2>
        <p className="mt-5 font-serif text-[15px] text-[var(--color-ink-muted)] leading-relaxed">
          Choose a single PDF for focused answers, or toggle{" "}
          <span className="text-ink">Search all documents</span> to query your
          entire vault at once.
        </p>
      </div>
    </motion.div>
  );
}
