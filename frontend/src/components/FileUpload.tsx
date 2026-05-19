import { useCallback, useState } from "react";
import { Loader2, Upload } from "lucide-react";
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
    <label
      htmlFor="pdf-input"
      onDragOver={(e) => {
        e.preventDefault();
        setIsDragging(true);
      }}
      onDragLeave={() => setIsDragging(false)}
      onDrop={(e) => {
        e.preventDefault();
        setIsDragging(false);
        handleFiles(e.dataTransfer.files);
      }}
      className={[
        "block cursor-pointer select-none border transition-colors",
        isDragging
          ? "border-ink bg-[var(--color-bg-subtle)]"
          : "border-[var(--color-border)] hover:border-ink bg-[var(--color-bg)]",
      ].join(" ")}
      style={{ borderRadius: 12 }}
    >
      <div className="flex items-center gap-3 p-3">
        <div className="size-8 bg-ink text-inverse grid place-items-center shrink-0">
          {mutation.isPending ? (
            <Loader2 size={14} strokeWidth={1.5} className="animate-spin" />
          ) : (
            <Upload size={14} strokeWidth={1.5} />
          )}
        </div>
        <div className="min-w-0 flex-1">
          <p className="font-mono text-[11px] uppercase tracking-wider">
            {mutation.isPending ? "Processing" : "Upload PDF"}
          </p>
          <p className="font-serif text-xs text-[var(--color-ink-muted)] mt-0.5">
            {mutation.isPending
              ? "Extracting text · embedding chunks"
              : `Drop a file here · up to ${maxFileLabel}`}
          </p>
        </div>
        <span
          aria-hidden
          className="font-mono text-sm text-[var(--color-ink-muted)]"
        >
          +
        </span>
      </div>
      <input
        id="pdf-input"
        type="file"
        accept="application/pdf"
        className="sr-only"
        onChange={(e) => handleFiles(e.target.files)}
        disabled={mutation.isPending}
      />
    </label>
  );
}

function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  if (n < 1024 * 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(0)} MB`;
  return `${(n / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}
