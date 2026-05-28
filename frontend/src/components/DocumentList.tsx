import { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  AlertCircle,
  ArrowRight,
  Check,
  FileText,
  Layers,
  Loader2,
  Pencil,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import {
  useDeleteMutation,
  useDocuments,
  useRenameMutation,
} from "../lib/queries";
import { useToast } from "../lib/toast";
import { ConfirmDialog } from "./ConfirmDialog";
import type { DocumentOut } from "../lib/api";

const easeOut = [0.22, 1, 0.36, 1] as const;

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
        className="border border-[color-mix(in_srgb,var(--color-danger)_40%,transparent)] bg-[color-mix(in_srgb,var(--color-danger)_5%,transparent)] p-4 flex items-start gap-3"
        style={{ borderRadius: 8 }}
      >
        <AlertCircle
          size={15}
          strokeWidth={1.5}
          className="mt-0.5 shrink-0 text-[var(--color-danger)]"
          aria-hidden
        />
        <div className="flex-1 min-w-0">
          <p className="font-mono text-[10px] uppercase tracking-[0.22em] text-[var(--color-danger)]">
            Could not load
          </p>
          <p className="mt-1 font-serif text-sm text-ink leading-snug">
            Your vault didn't respond. Check that the server is running.
          </p>
          <motion.button
            type="button"
            onClick={() => refetch()}
            disabled={isFetching}
            whileHover={isFetching ? undefined : { y: -1 }}
            whileTap={isFetching ? undefined : { scale: 0.97 }}
            className="mt-3 inline-flex items-center gap-1.5 px-2.5 py-1.5 font-mono text-[10px] uppercase tracking-[0.18em] border border-ink hover:bg-ink hover:text-inverse transition-colors disabled:opacity-50"
            style={{ borderRadius: 6 }}
          >
            {isFetching ? (
              <>
                <Loader2 size={11} strokeWidth={1.5} className="animate-spin" />
                <span>Retrying…</span>
              </>
            ) : (
              <>
                <span>Retry</span>
                <ArrowRight size={11} strokeWidth={1.75} />
              </>
            )}
          </motion.button>
        </div>
      </div>
    );
  }

  const docs: DocumentOut[] = data ?? [];
  const readyCount = docs.filter((d) => d.status === "ready").length;

  return (
    <>
      <div className="flex flex-col gap-2">
        <SearchAllRow
          active={searchAll}
          disabled={readyCount === 0}
          count={readyCount}
          onClick={onSearchAll}
        />

        <div className="flex items-center gap-2 mt-1 mb-1 px-1">
          <span aria-hidden className="size-1 bg-ink shrink-0" />
          <p className="font-mono text-[10px] uppercase tracking-[0.22em] text-[var(--color-ink-muted)]">
            Documents
          </p>
          {docs.length > 0 && (
            <span className="font-mono text-[10px] tabular-nums text-[var(--color-ink-muted)]">
              {docs.length}
            </span>
          )}
          <span
            aria-hidden
            className="flex-1 h-px bg-[var(--color-border)]"
          />
        </div>

        {docs.length === 0 ? (
          <p className="font-serif text-[13px] text-[var(--color-ink-muted)] px-1 py-2">
            No documents yet. Upload a PDF above to get started.
          </p>
        ) : (
          <motion.div
            layout
            initial={{ opacity: 0 }}
            animate={{
              opacity: 1,
              transition: { staggerChildren: 0.025 },
            }}
            className="flex flex-col gap-1.5"
          >
            <AnimatePresence initial={false}>
              {docs.map((doc) => {
                const isActive = !searchAll && doc.id === selectedDocId;
                const isDeleting = del.isPending && del.variables === doc.id;
                const isEditing = editingId === doc.id;
                const isReady = doc.status === "ready";
                const isRenaming =
                  rename.isPending && rename.variables?.docId === doc.id;
                return (
                  <DocumentRow
                    key={doc.id}
                    doc={doc}
                    isActive={isActive}
                    isDeleting={isDeleting}
                    isEditing={isEditing}
                    isReady={isReady}
                    isRenaming={isRenaming}
                    onSelect={() => onSelect(doc.id)}
                    onStartRename={() => setEditingId(doc.id)}
                    onCancelRename={() => setEditingId(null)}
                    onSaveRename={(next) => saveRename(doc, next)}
                    onAskDelete={() => setToDelete(doc)}
                  />
                );
              })}
            </AnimatePresence>
          </motion.div>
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

function DocumentRow({
  doc,
  isActive,
  isDeleting,
  isEditing,
  isReady,
  isRenaming,
  onSelect,
  onStartRename,
  onCancelRename,
  onSaveRename,
  onAskDelete,
}: {
  doc: DocumentOut;
  isActive: boolean;
  isDeleting: boolean;
  isEditing: boolean;
  isReady: boolean;
  isRenaming: boolean;
  onSelect: () => void;
  onStartRename: () => void;
  onCancelRename: () => void;
  onSaveRename: (next: string) => void;
  onAskDelete: () => void;
}) {
  const status = doc.status as DocumentOut["status"];
  const tone = statusTone(status);
  const StatusIcon = statusIcon(status);
  const isIntelReady = doc.intelligence_status === "ready";
  const isIntelWorking =
    doc.intelligence_status === "pending" ||
    doc.intelligence_status === "processing";

  return (
    <motion.div
      layout
      initial={{ opacity: 0, y: 4 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, scale: 0.98 }}
      transition={{ duration: 0.18, ease: easeOut }}
      role={isEditing ? undefined : "button"}
      tabIndex={isEditing ? -1 : 0}
      aria-current={isActive ? "true" : undefined}
      onClick={() => {
        if (!isEditing && isReady) onSelect();
      }}
      onKeyDown={(e) => {
        if (isEditing || !isReady) return;
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onSelect();
        }
      }}
      className={[
        "group relative flex items-start gap-3 p-3 pr-3.5 border transition-colors",
        isEditing
          ? "cursor-default"
          : isReady
            ? "cursor-pointer"
            : "cursor-not-allowed",
        !isReady ? "opacity-90" : "",
        isActive
          ? "border-ink bg-[var(--color-bg-subtle)]"
          : "border-[var(--color-border)] hover:border-ink bg-surface",
      ].join(" ")}
      style={{ borderRadius: 8 }}
    >
      {/* Active state: thin ink rail on the left edge */}
      {isActive && (
        <motion.span
          layoutId="document-active-rail"
          transition={{ duration: 0.22, ease: easeOut }}
          aria-hidden
          className="absolute left-0 top-2 bottom-2 w-[3px] bg-ink"
          style={{ borderTopRightRadius: 2, borderBottomRightRadius: 2 }}
        />
      )}

      {/* Status icon tile */}
      <span
        aria-hidden
        className={[
          "mt-0.5 shrink-0 inline-flex items-center justify-center size-7 border transition-colors",
          isActive
            ? "border-ink bg-ink text-inverse"
            : tone === "danger"
              ? "border-[color-mix(in_srgb,var(--color-danger)_45%,transparent)] bg-[color-mix(in_srgb,var(--color-danger)_8%,transparent)] text-[var(--color-danger)]"
              : tone === "muted"
                ? "border-[var(--color-border)] bg-[var(--color-bg-subtle)] text-[var(--color-ink-muted)]"
                : "border-[var(--color-border)] bg-[var(--color-bg)] text-ink group-hover:border-ink",
        ].join(" ")}
        style={{ borderRadius: 6 }}
      >
        <StatusIcon
          size={13}
          strokeWidth={1.5}
          className={status === "queued" || status === "processing" ? "animate-spin" : ""}
        />
      </span>

      <div className="min-w-0 flex-1">
        {isEditing ? (
          <RenameInput
            initialValue={doc.filename}
            onCancel={onCancelRename}
            onSave={onSaveRename}
          />
        ) : (
          <p
            className="font-serif text-[13.5px] leading-snug truncate text-ink"
            title={doc.filename}
            onDoubleClick={(e) => {
              e.stopPropagation();
              onStartRename();
            }}
          >
            {doc.filename}
          </p>
        )}
        <div className="mt-1 flex items-center gap-2 min-w-0">
          <StatusPill status={status} />
          {isRenaming ? (
            <span className="font-mono text-[10px] uppercase tracking-[0.18em] text-[var(--color-ink-muted)]">
              Saving…
            </span>
          ) : (
            <span
              className="font-mono text-[10px] uppercase tracking-[0.18em] text-[var(--color-ink-muted)] truncate"
              title={documentMeta(doc)}
            >
              {documentMeta(doc)}
            </span>
          )}
          <IntelBadge
            ready={isIntelReady}
            working={isIntelWorking}
            failed={doc.intelligence_status === "failed"}
          />
        </div>
      </div>

      {!isEditing && (
        <div className="shrink-0 flex items-center gap-1 opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition-opacity">
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onStartRename();
            }}
            aria-label={`Rename ${doc.filename}`}
            className="inline-flex items-center justify-center size-6 text-[var(--color-ink-muted)] hover:text-ink hover:bg-[var(--color-bg-subtle)] transition-colors"
            style={{ borderRadius: 4 }}
          >
            <Pencil size={12} strokeWidth={1.5} />
          </button>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              if (isDeleting) return;
              onAskDelete();
            }}
            aria-label={`Delete ${doc.filename}`}
            className="inline-flex items-center justify-center size-6 text-[var(--color-ink-muted)] hover:text-[var(--color-danger)] hover:bg-[color-mix(in_srgb,var(--color-danger)_8%,transparent)] transition-colors"
            style={{ borderRadius: 4 }}
          >
            {isDeleting ? (
              <Loader2 size={12} strokeWidth={1.5} className="animate-spin" />
            ) : (
              <Trash2 size={12} strokeWidth={1.5} />
            )}
          </button>
        </div>
      )}
    </motion.div>
  );
}

function StatusPill({ status }: { status: DocumentOut["status"] }) {
  const tone = statusTone(status);
  const label =
    status === "ready"
      ? "Ready"
      : status === "processing"
        ? "Indexing"
        : status === "queued"
          ? "Queued"
          : status === "failed"
            ? "Failed"
            : String(status);

  const cls =
    tone === "danger"
      ? "text-[var(--color-danger)] border-[color-mix(in_srgb,var(--color-danger)_40%,transparent)] bg-[color-mix(in_srgb,var(--color-danger)_8%,transparent)]"
      : tone === "muted"
        ? "text-[var(--color-ink-muted)] border-[var(--color-border)] bg-[var(--color-bg-subtle)]"
        : "text-ink border-ink bg-transparent";

  return (
    <span
      className={[
        "inline-flex items-center gap-1 px-1.5 py-px font-mono text-[9.5px] uppercase tracking-[0.18em] border",
        cls,
      ].join(" ")}
      style={{ borderRadius: 3 }}
    >
      {label}
    </span>
  );
}

function IntelBadge({
  ready,
  working,
  failed,
}: {
  ready: boolean;
  working: boolean;
  failed: boolean;
}) {
  if (ready) {
    return (
      <span
        title="Auto-intelligence ready"
        aria-label="Auto-intelligence ready"
        className="inline-flex items-center gap-0.5 font-mono text-[9.5px] uppercase tracking-[0.18em] text-[var(--color-accent)]"
      >
        <Sparkles size={10} strokeWidth={1.75} aria-hidden />
        <span className="sr-only">Intelligence ready</span>
      </span>
    );
  }
  if (working) {
    return (
      <span
        title="Generating intelligence"
        aria-label="Generating intelligence"
        className="inline-flex items-center gap-0.5 font-mono text-[9.5px] uppercase tracking-[0.18em] text-[var(--color-ink-muted)]"
      >
        <Loader2 size={10} strokeWidth={1.75} className="animate-spin" aria-hidden />
      </span>
    );
  }
  if (failed) {
    return (
      <span
        title="Intelligence pass failed"
        aria-label="Intelligence pass failed"
        className="inline-flex items-center gap-0.5 font-mono text-[9.5px] uppercase tracking-[0.18em] text-[var(--color-danger)]"
      >
        <AlertCircle size={10} strokeWidth={1.75} aria-hidden />
      </span>
    );
  }
  return null;
}

function RenameInput({
  initialValue,
  onSave,
  onCancel,
}: {
  initialValue: string;
  onSave: (next: string) => void;
  onCancel: () => void;
}) {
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
        className="min-w-0 flex-1 bg-transparent border-0 border-b border-[var(--color-border)] focus:border-ink pb-0.5 outline-none font-serif text-sm text-ink transition-colors"
      />
      <button
        type="button"
        onClick={() => onSave(value)}
        aria-label="Save rename"
        className="text-ink opacity-80 hover:opacity-100"
      >
        <Check size={13} strokeWidth={1.5} />
      </button>
      <button
        type="button"
        onClick={onCancel}
        aria-label="Cancel rename"
        className="text-[var(--color-ink-muted)] hover:text-ink"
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
    <motion.button
      type="button"
      disabled={disabled}
      onClick={onClick}
      aria-pressed={active}
      whileHover={disabled || active ? undefined : { y: -1 }}
      whileTap={disabled ? undefined : { scale: 0.99 }}
      className={[
        "relative flex items-center gap-3 p-3.5 text-left border transition-colors overflow-hidden",
        active
          ? "border-ink bg-ink text-inverse"
          : "border-[var(--color-border)] hover:border-ink bg-surface text-ink",
        disabled ? "opacity-45 cursor-not-allowed" : "cursor-pointer",
      ].join(" ")}
      style={{ borderRadius: 10 }}
    >
      {/* Accent strip on top — visible only when not active */}
      {!active && (
        <span
          aria-hidden
          className="pointer-events-none absolute -top-px left-3.5 right-3.5 h-px"
          style={{
            background:
              "linear-gradient(to right, transparent, var(--color-accent), transparent)",
          }}
        />
      )}

      <span
        aria-hidden
        className={[
          "inline-flex items-center justify-center size-9 shrink-0 border transition-colors",
          active
            ? "border-[var(--color-ink-inverse)] bg-[var(--color-ink-inverse)] text-ink"
            : "border-[var(--color-border)] bg-[var(--color-bg-subtle)] text-[var(--color-accent)]",
        ].join(" ")}
        style={{ borderRadius: 8 }}
      >
        <Layers size={15} strokeWidth={1.5} />
      </span>
      <div className="min-w-0 flex-1">
        <p
          className={[
            "font-serif text-[14px] leading-tight",
            active ? "text-inverse" : "text-ink",
          ].join(" ")}
        >
          Search all documents
        </p>
        <p
          className={[
            "mt-1 font-mono text-[10px] uppercase tracking-[0.18em] truncate",
            active ? "text-inverse-60" : "text-[var(--color-ink-muted)]",
          ].join(" ")}
        >
          Cross-document
          <span className="mx-1.5 opacity-50">·</span>
          <span className="tabular-nums">{count}</span> indexed
        </p>
      </div>
      <span
        aria-hidden
        className={[
          "shrink-0 inline-flex items-center justify-center size-6",
          active ? "text-inverse-70" : "text-[var(--color-ink-muted)]",
        ].join(" ")}
      >
        <ArrowRight size={13} strokeWidth={1.5} />
      </span>
    </motion.button>
  );
}

function statusIcon(status: DocumentOut["status"]) {
  if (status === "ready") return FileText;
  if (status === "queued" || status === "processing") return Loader2;
  if (status === "failed") return AlertCircle;
  return FileText;
}

function statusTone(status: DocumentOut["status"]): "default" | "muted" | "danger" {
  if (status === "ready") return "default";
  if (status === "failed") return "danger";
  return "muted";
}

function documentMeta(doc: DocumentOut): string {
  if (doc.status === "queued") return "Queued for indexing";
  if (doc.status === "processing") {
    if (doc.total_chunks && doc.indexed_chunks) {
      return `${doc.indexed_chunks.toLocaleString()} / ${doc.total_chunks.toLocaleString()} chunks`;
    }
    return "Indexing in background";
  }
  if (doc.status === "failed") {
    return doc.error_message ? `Failed: ${doc.error_message}` : "Indexing failed";
  }
  const chunks = doc.chunks.toLocaleString();
  const pages = doc.page_count
    ? ` · ${doc.page_count.toLocaleString()} pages`
    : "";
  return `${chunks} chunks${pages}`;
}
