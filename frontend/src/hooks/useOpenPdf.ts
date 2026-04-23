import { useCallback, useRef } from "react";
import { fetchDocumentPdf, PdfFetchError } from "../lib/api";
import { useAuth } from "../lib/auth";
import { useToast } from "../lib/toast";

interface OpenPdfArgs {
  docId: string;
  page?: number | null;
  /** Shown in toasts when things fail. */
  label?: string;
}

/**
 * Fetches a user's PDF as a blob (with auth) and opens it in a new tab at
 * the requested page.
 *
 * Uses a synchronous `window.open` before the fetch so the click is still
 * treated as a user gesture — this avoids popup-blocker heuristics that
 * trigger when you open a tab after an `await`.
 *
 * Object URLs are revoked ~60s after open, which is enough for the PDF to
 * load but prevents unbounded memory growth in long sessions.
 */
export function useOpenPdf() {
  const { token } = useAuth();
  const toast = useToast();
  const inFlight = useRef<Set<string>>(new Set());

  return useCallback(
    async ({ docId, page, label }: OpenPdfArgs) => {
      if (!token) return;
      const key = `${docId}#${page ?? ""}`;
      if (inFlight.current.has(key)) return;
      inFlight.current.add(key);

      // Pre-open the tab synchronously so the click still counts as a user
      // gesture when the fetch resolves later. Do NOT pass "noopener" — it
      // makes window.open() return null, leaving us no handle to redirect.
      const tab = window.open("about:blank", "_blank");
      try {
        const blob = await fetchDocumentPdf(token, docId);
        const url = URL.createObjectURL(blob);
        const hash =
          typeof page === "number" && page > 0 ? `#page=${page}` : "";
        const target = `${url}${hash}`;
        if (tab && !tab.closed) {
          tab.location.replace(target);
        } else {
          // Popup was blocked — fall back to a synthetic <a> click.
          const a = document.createElement("a");
          a.href = target;
          a.target = "_blank";
          a.rel = "noopener";
          document.body.appendChild(a);
          a.click();
          a.remove();
        }
        window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
      } catch (err) {
        if (tab) tab.close();
        if (err instanceof PdfFetchError && err.status === 410) {
          toast.error(
            "Source unavailable",
            label
              ? `"${label}" was uploaded before we started keeping source PDFs. Re-upload it to enable in-chat opening.`
              : "This document was uploaded before we started keeping source PDFs. Re-upload it to enable in-chat opening."
          );
        } else {
          const msg = err instanceof Error ? err.message : "Could not open PDF";
          toast.error(
            label ? `Couldn't open ${label}` : "Couldn't open PDF",
            msg
          );
        }
      } finally {
        inFlight.current.delete(key);
      }
    },
    [token, toast]
  );
}
