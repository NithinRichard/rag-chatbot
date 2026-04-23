import { useEffect, useRef, useState } from "react";
import { Check, MessageSquare, MoreHorizontal, Pencil, Plus, Trash2, X } from "lucide-react";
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
      <div className="flex items-center justify-between px-4 pt-4 pb-2">
        <p className="font-mono text-[10px] uppercase tracking-[0.25em] text-[var(--color-ink-muted)]">
          Recent chats
        </p>
        <button
          type="button"
          onClick={onNewChat}
          className="inline-flex items-center gap-1 font-mono text-[10px] uppercase tracking-widest text-ink hover:opacity-70 transition-opacity"
          aria-label="Start a new chat"
          title="New chat"
        >
          <Plus size={12} strokeWidth={1.5} />
          <span>New</span>
        </button>
      </div>
      <div className="flex-1 min-h-0 overflow-y-auto scrollbar-thin">
        {isLoading ? (
          <EmptyRow>Loading…</EmptyRow>
        ) : conversations.length === 0 ? (
          <EmptyRow>No chats yet. Start one with the + button.</EmptyRow>
        ) : (
          <ul className="pb-4">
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
          </ul>
        )}
      </div>
    </div>
  );
}

function EmptyRow({ children }: { children: React.ReactNode }) {
  return (
    <div className="px-4 py-3 font-serif text-[13px] text-[var(--color-ink-muted)]">
      {children}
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

  return (
    <li className="relative">
      <div
        className={`group flex items-start gap-2 px-4 py-2.5 cursor-pointer transition-colors ${
          active
            ? "bg-[var(--color-ink)] text-[var(--color-ink-inverse)]"
            : "hover:bg-[var(--color-bg-subtle)] text-ink"
        }`}
        onClick={() => {
          if (!editing) onSelect();
        }}
      >
        <MessageSquare
          size={14}
          strokeWidth={1.5}
          className={`mt-0.5 shrink-0 ${
            active ? "text-[var(--color-ink-inverse)]" : "text-[var(--color-ink-muted)]"
          }`}
        />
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
                className={`w-full bg-transparent outline-none font-serif text-[13px] leading-tight border-b ${
                  active
                    ? "border-[var(--color-ink-inverse)] text-[var(--color-ink-inverse)]"
                    : "border-ink text-ink"
                }`}
              />
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  commit();
                }}
                aria-label="Save title"
                className="opacity-70 hover:opacity-100"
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
                className="opacity-70 hover:opacity-100"
              >
                <X size={12} strokeWidth={1.5} />
              </button>
            </div>
          ) : (
            <>
              <p
                className="font-serif text-[13px] leading-snug truncate"
                title={conversation.title}
              >
                {conversation.title}
              </p>
              <p
                className={`mt-0.5 font-mono text-[10px] uppercase tracking-widest truncate ${
                  active
                    ? "text-[color-mix(in_srgb,var(--color-ink-inverse)_60%,transparent)]"
                    : "text-[var(--color-ink-muted)]"
                }`}
                title={scopeLabel}
              >
                {scopeLabel}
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
              className={`opacity-0 group-hover:opacity-80 ${
                menuOpen ? "opacity-80" : ""
              } transition-opacity`}
            >
              <MoreHorizontal size={14} strokeWidth={1.5} />
            </button>
            {menuOpen && (
              <div
                className="absolute right-0 top-6 z-10 min-w-[140px] border border-[var(--color-border)] bg-[var(--color-bg)] shadow-[4px_4px_0_var(--color-border)]"
                onClick={(e) => e.stopPropagation()}
              >
                <button
                  type="button"
                  onClick={() => {
                    setMenuOpen(false);
                    setEditing(true);
                  }}
                  className="w-full flex items-center gap-2 px-3 py-2 font-mono text-[11px] uppercase tracking-widest text-ink hover:bg-[var(--color-bg-subtle)]"
                >
                  <Pencil size={12} strokeWidth={1.5} />
                  <span>Rename</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMenuOpen(false);
                    onDelete();
                  }}
                  className="w-full flex items-center gap-2 px-3 py-2 font-mono text-[11px] uppercase tracking-widest text-[var(--color-danger)] hover:bg-[var(--color-bg-subtle)]"
                >
                  <Trash2 size={12} strokeWidth={1.5} />
                  <span>Delete</span>
                </button>
              </div>
            )}
          </div>
        )}
      </div>
    </li>
  );
}
