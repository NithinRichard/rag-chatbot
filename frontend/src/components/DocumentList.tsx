import { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { Check, Loader2, Pencil, Trash2, X } from "lucide-react";
import {
  useDeleteMutation,
  useDocuments,
  useRenameMutation,
} from "../lib/queries";
import { useToast } from "../lib/toast";
import { ConfirmDialog } from "./ConfirmDialog";
import type { DocumentOut } from "../lib/api";

interface DocumentListProps {
  selectedDocId: string | null;
  searchAll: boolean;
  onSelect: (docId: string) => void;
  onSearchAll: () => void;
  onDeleted?: (deletedId: string) => void;
}

export function DocumentList({
  selectedDocId,
  searchAll,
  onSelect,
  onSearchAll,
  onDeleted,
}: DocumentListProps) {
  const { data, isLoading, error, refetch, isFetching } = useDocuments();
  const del = useDeleteMutation();
  const rename = useRenameMutation();
  const toast = useToast();
  const [toDelete, setToDelete] = useState<DocumentOut | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);

  const confirmDelete = async () => {
    if (!toDelete) return;
    try {
      await del.mutateAsync(toDelete.id);
      toast.success("Deleted", `${toDelete.filename} removed from your vault.`);
      onDeleted?.(toDelete.id);
      setToDelete(null);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Could not delete";
      toast.error("Delete failed", msg);
    }
  };

  const saveRename = async (doc: DocumentOut, nextName: string) => {
    const trimmed = nextName.trim();
    setEditingId(null);
    if (!trimmed || trimmed === doc.filename) return;
    try {
      await rename.mutateAsync({ docId: doc.id, filename: trimmed });
      toast.success("Renamed", `${doc.filename} → ${trimmed}`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Could not rename";
      toast.error("Rename failed", msg);
    }
  };

  if (isLoading) {
    return (
      <div className="flex flex-col gap-2" aria-label="Loading documents">
        {Array.from({ length: 3 }).map((_, i) => (
          <div
            key={i}
            className="h-14 border border-[var(--color-border)] bg-[var(--color-bg-subtle)] animate-pulse"
            style={{ borderRadius: 8 }}
          />
        ))}
      </div>
    );
  }

  if (error) {
    return (
      <div
        className="border border-[var(--color-border)] bg-[var(--color-bg-subtle)] p-4 flex flex-col gap-3"
        style={{ borderRadius: 8 }}
      >
        <div>
          <p className="font-mono text-[10px] uppercase tracking-widest text-[var(--color-danger)]">
            Could not load
          </p>
          <p className="mt-1 font-serif text-sm text-[var(--color-ink-muted)]">
            Your vault didn't respond. Check that the server is running.
          </p>
        </div>
        <button
          type="button"
          onClick={() => refetch()}
          disabled={isFetching}
          className="btn-primary self-start"
          style={{ padding: "8px 14px" }}
        >
          <span>{isFetching ? "Retrying…" : "Retry"}</span>
          {!isFetching && <span aria-hidden>→</span>}
        </button>
      </div>
    );
  }

  const docs: DocumentOut[] = data ?? [];
  const readyCount = docs.filter((d) => d.status === "ready").length;

  return (
    <>
      <div className="flex flex-col gap-1.5">
        <SearchAllRow
          active={searchAll}
          disabled={readyCount === 0}
          count={readyCount}
          onClick={onSearchAll}
        />

        <div className="h-px bg-[var(--color-border)] my-2" />

        {docs.length === 0 ? (
          <p className="font-serif text-xs text-[var(--color-ink-muted)] px-1">
            No documents yet. Upload a PDF above to get started.
          </p>
        ) : (
          <AnimatePresence initial={false}>
            {docs.map((doc) => {
              const isActive = !searchAll && doc.id === selectedDocId;
              const isDeleting = del.isPending && del.variables === doc.id;
              const isEditing = editingId === doc.id;
              const isReady = doc.status === "ready";
              const isRenaming =
                rename.isPending && rename.variables?.docId === doc.id;
              return (
                <motion.div
                  key={doc.id}
                  layout
                  initial={{ opacity: 0, y: 4 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, scale: 0.98 }}
                  transition={{ duration: 0.15 }}
                  role={isEditing ? undefined : "button"}
                  tabIndex={isEditing ? -1 : 0}
                  aria-current={isActive ? "true" : undefined}
                  onClick={() => {
                    if (!isEditing && isReady) onSelect(doc.id);
                  }}
                  onKeyDown={(e) => {
                    if (isEditing || !isReady) return;
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      onSelect(doc.id);
                    }
                  }}
                  className={[
                    "group flex items-start gap-3 p-3 border transition-colors",
                    isEditing ? "cursor-default" : isReady ? "cursor-pointer" : "cursor-not-allowed",
                    !isReady ? "opacity-75" : "",
                    isActive
                      ? "border-ink bg-ink text-inverse"
                      : "border-[var(--color-border)] hover:border-ink bg-surface",
                  ].join(" ")}
                  style={{ borderRadius: 8 }}
                >
                  <div
                    className={[
                      "mt-1 size-1.5 shrink-0",
                      isActive ? "bg-[var(--color-ink-inverse)]" : "bg-ink",
                    ].join(" ")}
                    aria-hidden
                  />
                  <div className="min-w-0 flex-1">
                    {isEditing ? (
                      <RenameInput
                        initialValue={doc.filename}
                        isActive={isActive}
                        onCancel={() => setEditingId(null)}
                        onSave={(next) => saveRename(doc, next)}
                      />
                    ) : (
                      <p
                        className={[
                          "font-serif text-sm leading-snug",
                          isActive ? "" : "text-ink",
                        ].join(" ")}
                        title={doc.filename}
                        onDoubleClick={(e) => {
                          e.stopPropagation();
                          setEditingId(doc.id);
                        }}
                      >
                        {truncate(doc.filename, 42)}
                      </p>
                    )}
                    <p
                      className={[
                        "mt-1 font-mono text-[10px] uppercase tracking-wider",
                        isActive
                          ? "text-inverse-60"
                          : "text-[var(--color-ink-muted)]",
                      ].join(" ")}
                    >
                      {isRenaming ? "Saving..." : documentMeta(doc)}
                    </p>
                  </div>
                  {!isEditing && (
                    <div
                      className={[
                        "shrink-0 flex items-center gap-1.5 opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition-opacity",
                      ].join(" ")}
                    >
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          setEditingId(doc.id);
                        }}
                        aria-label={`Rename ${doc.filename}`}
                        className={
                          isActive
                            ? "text-inverse-70 hover:text-inverse"
                            : "text-[var(--color-ink-muted)] hover:text-ink"
                        }
                      >
                        <Pencil size={13} strokeWidth={1.5} />
                      </button>
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          if (isDeleting) return;
                          setToDelete(doc);
                        }}
                        aria-label={`Delete ${doc.filename}`}
                        className={
                          isActive
                            ? "text-inverse-70 hover:text-inverse"
                            : "text-[var(--color-ink-muted)] hover:text-[var(--color-danger)]"
                        }
                      >
                        {isDeleting ? (
                          <Loader2
                            size={13}
                            strokeWidth={1.5}
                            className="animate-spin"
                          />
                        ) : (
                          <Trash2 size={13} strokeWidth={1.5} />
                        )}
                      </button>
                    </div>
                  )}
                </motion.div>
              );
            })}
          </AnimatePresence>
        )}
      </div>

      <ConfirmDialog
        open={toDelete !== null}
        title={`Delete "${toDelete?.filename ?? ""}"?`}
        description="This removes the document, its embeddings, and its FAISS index. The action is permanent."
        confirmLabel="Delete permanently"
        isConfirming={del.isPending}
        onConfirm={confirmDelete}
        onCancel={() => setToDelete(null)}
      />
    </>
  );
}

interface RenameInputProps {
  initialValue: string;
  isActive: boolean;
  onSave: (next: string) => void;
  onCancel: () => void;
}

function RenameInput({
  initialValue,
  isActive,
  onSave,
  onCancel,
}: RenameInputProps) {
  const [value, setValue] = useState(initialValue);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.focus();
    const dot = initialValue.lastIndexOf(".");
    el.setSelectionRange(0, dot > 0 ? dot : initialValue.length);
  }, [initialValue]);

  return (
    <div
      className="flex items-center gap-1.5"
      onClick={(e) => e.stopPropagation()}
    >
      <input
        ref={inputRef}
        value={value}
        onChange={(e) => setValue(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            onSave(value);
          } else if (e.key === "Escape") {
            e.preventDefault();
            onCancel();
          }
        }}
        maxLength={255}
        aria-label="New filename"
        className={[
          "min-w-0 flex-1 bg-transparent border-0 border-b pb-0.5 outline-none font-serif text-sm",
          isActive
            ? "border-[color-mix(in_srgb,var(--color-ink-inverse)_40%,transparent)] focus:border-[var(--color-ink-inverse)] text-inverse"
            : "border-[var(--color-border)] focus:border-ink text-ink",
        ].join(" ")}
      />
      <button
        type="button"
        onClick={() => onSave(value)}
        aria-label="Save rename"
        className={isActive ? "text-inverse-80 hover:text-inverse" : "text-ink"}
      >
        <Check size={13} strokeWidth={1.5} />
      </button>
      <button
        type="button"
        onClick={onCancel}
        aria-label="Cancel rename"
        className={
          isActive
            ? "text-inverse-60 hover:text-inverse"
            : "text-[var(--color-ink-muted)] hover:text-ink"
        }
      >
        <X size={13} strokeWidth={1.5} />
      </button>
    </div>
  );
}

function SearchAllRow({
  active,
  disabled,
  count,
  onClick,
}: {
  active: boolean;
  disabled: boolean;
  count: number;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      aria-pressed={active}
      className={[
        "flex items-center gap-3 p-3 text-left border transition-colors",
        active
          ? "border-ink bg-ink text-inverse"
          : "border-[var(--color-border)] hover:border-ink bg-surface",
        disabled ? "opacity-40 cursor-not-allowed" : "cursor-pointer",
      ].join(" ")}
      style={{ borderRadius: 8 }}
    >
      <span
        className={[
          "size-1.5 shrink-0",
          active ? "bg-[var(--color-ink-inverse)]" : "bg-[var(--color-accent)]",
        ].join(" ")}
        aria-hidden
      />
      <div className="min-w-0 flex-1">
        <p className="font-serif text-sm leading-snug">Search all documents</p>
        <p
          className={[
            "mt-1 font-mono text-[10px] uppercase tracking-wider",
            active ? "text-inverse-60" : "text-[var(--color-ink-muted)]",
          ].join(" ")}
        >
          Cross-document · {count} indexed
        </p>
      </div>
      <span
        aria-hidden
        className={[
          "font-mono text-sm",
          active ? "text-inverse-70" : "text-[var(--color-ink-muted)]",
        ].join(" ")}
      >
        →
      </span>
    </button>
  );
}

function truncate(s: string, n: number): string {
  return s.length > n ? s.slice(0, n - 1) + "…" : s;
}

function documentMeta(doc: DocumentOut): string {
  if (doc.status === "queued") return "Queued for indexing";
  if (doc.status === "processing") return "Indexing in background";
  if (doc.status === "failed") {
    return doc.error_message ? `Failed: ${doc.error_message}` : "Indexing failed";
  }
  const chunks = doc.chunks.toLocaleString();
  const pages = doc.page_count ? ` - ${doc.page_count.toLocaleString()} pages` : "";
  return `${chunks} chunks${pages}`;
}
