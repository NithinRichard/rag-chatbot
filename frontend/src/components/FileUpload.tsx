import { useCallback, useState } from "react";
import { Loader2, Upload } from "lucide-react";
import { useUploadMutation } from "../lib/queries";
import { useToast } from "../lib/toast";

const MAX_FILE_MB = 25;
const MAX_FILE_BYTES = MAX_FILE_MB * 1024 * 1024;

interface FileUploadProps {
  onUploaded: (docId: string) => void;
}

export function FileUpload({ onUploaded }: FileUploadProps) {
  const [isDragging, setIsDragging] = useState(false);
  const mutation = useUploadMutation();
  const toast = useToast();

  const handleFiles = useCallback(
    async (files: FileList | null) => {
      const file = files?.[0];
      if (!file) return;

      if (!file.name.toLowerCase().endsWith(".pdf")) {
        toast.error("Unsupported file", `${file.name} isn't a PDF.`);
        return;
      }
      if (file.size > MAX_FILE_BYTES) {
        toast.error(
          "File too large",
          `${file.name} exceeds the ${MAX_FILE_MB} MB limit.`
        );
        return;
      }

      try {
        const res = await mutation.mutateAsync(file);
        toast.success(
          "Uploaded",
          `${res.filename} · ${res.chunks} chunks indexed`
        );
        onUploaded(res.doc_id);
      } catch (err) {
        const msg = err instanceof Error ? err.message : "Upload failed";
        toast.error("Upload failed", msg);
      }
    },
    [mutation, onUploaded, toast]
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
              : `Drop a file here · up to ${MAX_FILE_MB} MB`}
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
