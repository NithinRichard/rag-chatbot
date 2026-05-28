import { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  Check,
  Files,
  FileText,
  MessageSquare,
  MoreHorizontal,
  Pencil,
  Plus,
  Trash2,
  X,
} from "lucide-react";
import type { Conversation } from "../lib/api";

interface ConversationListProps {
  conversations: Conversation[];
  activeId: string | null;
  isLoading: boolean;
  onSelect: (conv: Conversation) => void;
  onNewChat: () => void;
  onRename: (convId: string, title: string) => void;
  onDelete: (conv: Conversation) => void;
}

const easeOut = [0.22, 1, 0.36, 1] as const;

export function ConversationList({
  conversations,
  activeId,
  isLoading,
  onSelect,
  onNewChat,
  onRename,
  onDelete,
}: ConversationListProps) {
  return (
    <div className="flex flex-col min-h-0">
      <div className="flex items-center justify-between px-5 pt-4 pb-2.5">
        <div className="flex items-center gap-2.5 min-w-0">
          <span className="size-1 bg-ink shrink-0" aria-hidden />
          <p className="font-mono text-[10px] uppercase tracking-[0.22em] text-ink">
            Recent chats
          </p>
          {conversations.length > 0 && (
            <span className="font-mono text-[10px] tabular-nums text-[var(--color-ink-muted)]">
              {conversations.length}
            </span>
          )}
        </div>
        <motion.button
          type="button"
          onClick={onNewChat}
          whileHover={{ y: -1 }}
          whileTap={{ scale: 0.96 }}
          className="inline-flex items-center gap-1 px-1.5 py-0.5 font-mono text-[10px] uppercase tracking-[0.18em] text-ink hover:bg-[var(--color-bg-subtle)] transition-colors"
          aria-label="Start a new chat"
          title="New chat"
        >
          <Plus size={11} strokeWidth={1.75} />
          <span>New</span>
        </motion.button>
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto scrollbar-thin">
        {isLoading ? (
          <LoadingRows />
        ) : conversations.length === 0 ? (
          <EmptyState onNewChat={onNewChat} />
        ) : (
          <motion.ul
            initial={{ opacity: 0 }}
            animate={{
              opacity: 1,
              transition: { staggerChildren: 0.03 },
            }}
            className="pb-4"
          >
            <AnimatePresence initial={false}>
              {conversations.map((c) => (
                <ConversationItem
                  key={c.id}
                  conversation={c}
                  active={c.id === activeId}
                  onSelect={() => onSelect(c)}
                  onRename={(title) => onRename(c.id, title)}
                  onDelete={() => onDelete(c)}
                />
              ))}
            </AnimatePresence>
          </motion.ul>
        )}
      </div>
    </div>
  );
}

function LoadingRows() {
  return (
    <div className="flex flex-col gap-1.5 px-5 py-3" aria-busy="true">
      {Array.from({ length: 4 }).map((_, i) => (
        <div
          key={i}
          className="h-12 border border-[var(--color-border)] bg-[var(--color-bg-subtle)] animate-pulse"
          style={{ borderRadius: 6 }}
        />
      ))}
    </div>
  );
}

function EmptyState({ onNewChat }: { onNewChat: () => void }) {
  return (
    <div className="px-5 py-6 flex flex-col items-start gap-3">
      <div
        className="inline-flex items-center justify-center size-9 bg-[var(--color-bg-subtle)] border border-[var(--color-border)]"
        style={{ borderRadius: 8 }}
        aria-hidden
      >
        <MessageSquare
          size={14}
          strokeWidth={1.5}
          className="text-[var(--color-ink-muted)]"
        />
      </div>
      <div>
        <p className="font-serif text-[13.5px] text-ink leading-snug">
          No chats yet
        </p>
        <p className="mt-1 font-serif text-[12px] text-[var(--color-ink-muted)] leading-snug">
          Pick a document or toggle Search all, then ask anything to start one.
        </p>
      </div>
      <button
        type="button"
        onClick={onNewChat}
        className="inline-flex items-center gap-1 px-2 py-1 font-mono text-[10px] uppercase tracking-[0.18em] text-ink border border-[var(--color-border)] hover:border-ink transition-colors"
        style={{ borderRadius: 4 }}
      >
        <Plus size={11} strokeWidth={1.75} aria-hidden />
        <span>Start a chat</span>
      </button>
    </div>
  );
}

function ConversationItem({
  conversation,
  active,
  onSelect,
  onRename,
  onDelete,
}: {
  conversation: Conversation;
  active: boolean;
  onSelect: () => void;
  onRename: (title: string) => void;
  onDelete: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(conversation.title);
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setDraft(conversation.title);
  }, [conversation.title]);

  useEffect(() => {
    if (!menuOpen) return;
    const onDoc = (e: MouseEvent) => {
      if (!menuRef.current?.contains(e.target as Node)) setMenuOpen(false);
    };
    document.addEventListener("mousedown", onDoc);
    return () => document.removeEventListener("mousedown", onDoc);
  }, [menuOpen]);

  const commit = () => {
    const next = draft.trim();
    if (next && next !== conversation.title) onRename(next);
    setEditing(false);
  };

  const cancel = () => {
    setDraft(conversation.title);
    setEditing(false);
  };

  const scopeLabel = conversation.search_all
    ? "Search all docs"
    : conversation.doc_filename ?? "Document";
  const ScopeIcon = conversation.search_all ? Files : FileText;

  return (
    <motion.li
      layout
      initial={{ opacity: 0, x: -6 }}
      animate={{ opacity: 1, x: 0 }}
      exit={{ opacity: 0, x: -8 }}
      transition={{ duration: 0.18, ease: easeOut }}
      className="relative px-2"
    >
      {/* Active state: left accent bar instead of full ink fill — feels more refined */}
      {active && (
        <motion.span
          layoutId="conversation-active-rail"
          transition={{ duration: 0.2, ease: easeOut }}
          aria-hidden
          className="absolute left-0 top-1 bottom-1 w-[3px] bg-ink"
          style={{ borderTopRightRadius: 2, borderBottomRightRadius: 2 }}
        />
      )}

      <div
        className={[
          "group flex items-start gap-2.5 px-3 py-2.5 cursor-pointer transition-colors",
          active
            ? "bg-[var(--color-bg-subtle)] text-ink"
            : "hover:bg-[var(--color-bg-subtle)] text-ink",
        ].join(" ")}
        style={{ borderRadius: 6 }}
        onClick={() => {
          if (!editing) onSelect();
        }}
      >
        <span
          aria-hidden
          className={[
            "mt-0.5 shrink-0 inline-flex items-center justify-center size-5 border transition-colors",
            active
              ? "border-ink bg-ink text-inverse"
              : "border-[var(--color-border)] bg-[var(--color-bg)] text-[var(--color-ink-muted)] group-hover:border-ink group-hover:text-ink",
          ].join(" ")}
          style={{ borderRadius: 4 }}
        >
          <ScopeIcon size={11} strokeWidth={1.5} />
        </span>

        <div className="min-w-0 flex-1">
          {editing ? (
            <div className="flex items-center gap-1.5">
              <input
                autoFocus
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    commit();
                  } else if (e.key === "Escape") {
                    e.preventDefault();
                    cancel();
                  }
                }}
                onClick={(e) => e.stopPropagation()}
                className="w-full bg-transparent outline-none font-serif text-[13px] leading-tight border-b border-ink text-ink pb-0.5"
              />
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  commit();
                }}
                aria-label="Save title"
                className="text-ink opacity-70 hover:opacity-100"
              >
                <Check size={12} strokeWidth={1.5} />
              </button>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  cancel();
                }}
                aria-label="Cancel rename"
                className="text-[var(--color-ink-muted)] opacity-70 hover:opacity-100"
              >
                <X size={12} strokeWidth={1.5} />
              </button>
            </div>
          ) : (
            <>
              <p
                className={[
                  "font-serif text-[13px] leading-snug truncate",
                  active ? "text-ink" : "text-ink",
                ].join(" ")}
                title={conversation.title}
              >
                {conversation.title}
              </p>
              <p
                className="mt-0.5 font-mono text-[10px] uppercase tracking-[0.18em] truncate text-[var(--color-ink-muted)]"
                title={scopeLabel}
              >
                <span className="truncate">{scopeLabel}</span>
                <span className="mx-1.5 opacity-50">·</span>
                <span className="tabular-nums">
                  {formatRelative(conversation.updated_at)}
                </span>
              </p>
            </>
          )}
        </div>

        {!editing && (
          <div ref={menuRef} className="relative shrink-0">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setMenuOpen((v) => !v);
              }}
              aria-label="Conversation options"
              aria-expanded={menuOpen}
              className={[
                "p-1 -mr-1 transition-opacity",
                menuOpen
                  ? "opacity-100"
                  : "opacity-0 group-hover:opacity-80 focus:opacity-100",
              ].join(" ")}
            >
              <MoreHorizontal
                size={14}
                strokeWidth={1.5}
                className="text-[var(--color-ink-muted)] hover:text-ink"
              />
            </button>

            <AnimatePresence>
              {menuOpen && (
                <motion.div
                  initial={{ opacity: 0, y: -4, scale: 0.97 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={{ opacity: 0, y: -4, scale: 0.97 }}
                  transition={{ duration: 0.12, ease: easeOut }}
                  role="menu"
                  className="absolute right-0 top-7 z-10 min-w-[148px] border border-[var(--color-border)] bg-[var(--color-bg)] shadow-lg overflow-hidden"
                  style={{ borderRadius: 6 }}
                  onClick={(e) => e.stopPropagation()}
                >
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setMenuOpen(false);
                      setEditing(true);
                    }}
                    className="w-full flex items-center gap-2 px-3 py-2 font-mono text-[10px] uppercase tracking-[0.18em] text-ink hover:bg-[var(--color-bg-subtle)] transition-colors"
                  >
                    <Pencil size={11} strokeWidth={1.5} aria-hidden />
                    <span>Rename</span>
                  </button>
                  <div
                    aria-hidden
                    className="h-px bg-[var(--color-border)]"
                  />
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setMenuOpen(false);
                      onDelete();
                    }}
                    className="w-full flex items-center gap-2 px-3 py-2 font-mono text-[10px] uppercase tracking-[0.18em] text-[var(--color-danger)] hover:bg-[color-mix(in_srgb,var(--color-danger)_6%,transparent)] transition-colors"
                  >
                    <Trash2 size={11} strokeWidth={1.5} aria-hidden />
                    <span>Delete</span>
                  </button>
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        )}
      </div>
    </motion.li>
  );
}

/**
 * Format an ISO timestamp as a compact relative label.
 * "Just now" · "5m" · "2h" · "Yesterday" · "3d" · "12 Mar"
 */
function formatRelative(iso: string): string {
  try {
    const then = new Date(iso).getTime();
    const now = Date.now();
    const diff = now - then;
    const minute = 60 * 1000;
    const hour = 60 * minute;
    const day = 24 * hour;

    if (diff < minute) return "just now";
    if (diff < hour) return `${Math.floor(diff / minute)}m`;
    if (diff < day) return `${Math.floor(diff / hour)}h`;
    if (diff < 2 * day) return "yesterday";
    if (diff < 7 * day) return `${Math.floor(diff / day)}d`;
    return new Date(iso).toLocaleDateString(undefined, {
      day: "numeric",
      month: "short",
    });
  } catch {
    return "";
  }
}
