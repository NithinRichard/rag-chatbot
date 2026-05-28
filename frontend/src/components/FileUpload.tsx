import { useCallback, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { FileText, Loader2, Plus, Upload } from "lucide-react";
import { useStats, useUploadMutation } from "../lib/queries";
import { useToast } from "../lib/toast";

interface FileUploadProps {
  onUploaded: (docId: string) => void;
}

export function FileUpload({ onUploaded }: FileUploadProps) {
  const [isDragging, setIsDragging] = useState(false);
  const mutation = useUploadMutation();
  const { data: stats } = useStats();
  const toast = useToast();
  const maxFileBytes = stats?.max_upload_bytes ?? 25 * 1024 * 1024;
  const maxFileLabel = formatBytes(maxFileBytes);
  const isPending = mutation.isPending;

  const handleFiles = useCallback(
    async (files: FileList | null) => {
      const file = files?.[0];
      if (!file) return;

      if (!file.name.toLowerCase().endsWith(".pdf")) {
        toast.error("Unsupported file", `${file.name} isn't a PDF.`);
        return;
      }
      if (file.size > maxFileBytes) {
        toast.error(
          "File too large",
          `${file.name} exceeds the ${maxFileLabel} limit for your plan.`
        );
        return;
      }

      try {
        const res = await mutation.mutateAsync(file);
        toast.success(
          "Upload queued",
          `${res.filename} is indexing in the background.`
        );
        onUploaded(res.doc_id);
      } catch (err) {
        const msg = err instanceof Error ? err.message : "Upload failed";
        toast.error("Upload failed", msg);
      }
    },
    [maxFileBytes, maxFileLabel, mutation, onUploaded, toast]
  );

  return (
    <motion.label
      htmlFor="pdf-input"
      onDragOver={(e) => {
        e.preventDefault();
        if (!isDragging) setIsDragging(true);
      }}
      onDragLeave={(e) => {
        // Only flip off when we actually leave the label, not when entering a child.
        if (e.currentTarget.contains(e.relatedTarget as Node)) return;
        setIsDragging(false);
      }}
      onDrop={(e) => {
        e.preventDefault();
        setIsDragging(false);
        if (isPending) return;
        handleFiles(e.dataTransfer.files);
      }}
      animate={{
        scale: isDragging ? 1.01 : 1,
      }}
      transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
      className={[
        "relative block select-none border transition-colors overflow-hidden",
        isPending ? "cursor-progress" : "cursor-pointer",
        isDragging
          ? "border-ink bg-[color-mix(in_srgb,var(--color-accent)_8%,var(--color-bg-subtle))]"
          : "border-[var(--color-border)] hover:border-ink bg-[var(--color-bg)]",
      ].join(" ")}
      style={{ borderRadius: 12 }}
      aria-busy={isPending}
    >
      {/* Soft accent glow when dragging — radiates from the cursor area */}
      <AnimatePresence>
        {isDragging && (
          <motion.div
            key="drag-glow"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.18 }}
            aria-hidden
            className="pointer-events-none absolute inset-0"
            style={{
              background:
                "radial-gradient(circle at 30% 50%, color-mix(in srgb, var(--color-accent) 22%, transparent), transparent 70%)",
            }}
          />
        )}
      </AnimatePresence>

      {/* Indexing shimmer — only while the upload mutation is in flight */}
      {isPending && (
        <motion.div
          aria-hidden
          className="absolute inset-0 pointer-events-none"
          initial={{ x: "-100%" }}
          animate={{ x: "100%" }}
          transition={{
            duration: 1.6,
            repeat: Infinity,
            ease: "linear",
          }}
          style={{
            background:
              "linear-gradient(90deg, transparent 0%, color-mix(in srgb, var(--color-accent) 14%, transparent) 50%, transparent 100%)",
          }}
        />
      )}

      <div className="relative flex items-center gap-3 p-3">
        <motion.div
          animate={{
            scale: isDragging ? 1.08 : 1,
            rotate: isDragging ? -4 : 0,
          }}
          transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
          className="size-9 bg-ink text-inverse grid place-items-center shrink-0 relative"
          style={{ borderRadius: 8 }}
        >
          <AnimatePresence mode="wait">
            {isPending ? (
              <motion.span
                key="pending"
                initial={{ opacity: 0, scale: 0.7 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.7 }}
                transition={{ duration: 0.15 }}
              >
                <Loader2 size={15} strokeWidth={1.5} className="animate-spin" />
              </motion.span>
            ) : isDragging ? (
              <motion.span
                key="drop"
                initial={{ opacity: 0, y: 4 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -4 }}
                transition={{ duration: 0.15 }}
              >
                <FileText size={15} strokeWidth={1.5} />
              </motion.span>
            ) : (
              <motion.span
                key="idle"
                initial={{ opacity: 0, y: -4 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: 4 }}
                transition={{ duration: 0.15 }}
              >
                <Upload size={15} strokeWidth={1.5} />
              </motion.span>
            )}
          </AnimatePresence>
        </motion.div>

        <div className="min-w-0 flex-1">
          <p className="font-mono text-[11px] uppercase tracking-[0.18em] text-ink">
            {isPending
              ? "Processing"
              : isDragging
                ? "Drop to upload"
                : "Upload PDF"}
          </p>
          <p className="font-serif text-xs text-[var(--color-ink-muted)] mt-0.5 truncate">
            {isPending
              ? "Indexing chunks · auto-intelligence next"
              : isDragging
                ? "Release to start indexing"
                : `Drop a file here · up to ${maxFileLabel}`}
          </p>
        </div>

        <motion.span
          aria-hidden
          animate={{
            rotate: isDragging ? 45 : 0,
            color: isDragging
              ? "var(--color-accent)"
              : "var(--color-ink-muted)",
          }}
          transition={{ duration: 0.18 }}
          className="font-mono text-base leading-none"
        >
          <Plus size={16} strokeWidth={1.75} />
        </motion.span>
      </div>

      <input
        id="pdf-input"
        type="file"
        accept="application/pdf"
        className="sr-only"
        onChange={(e) => handleFiles(e.target.files)}
        disabled={isPending}
      />
    </motion.label>
  );
}

function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  if (n < 1024 * 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(0)} MB`;
  return `${(n / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}
