import { Link } from "react-router-dom";
import { motion } from "framer-motion";
import { ArrowRight } from "lucide-react";
import type { ReactNode } from "react";

interface PublicPageHeaderProps {
  /** Right-aligned CTA. Omit to show nothing on the right. */
  cta?: ReactNode;
}

/**
 * Shared sticky header for public / unauthenticated surfaces
 * (Privacy, Terms, SharedAnswerPage, SharedBriefPage).
 *
 * Matches the SettingsPage header: backdrop-blur strip with a wordmark
 * on the left and a right-aligned slot for either a back link or a CTA.
 */
export function PublicPageHeader({ cta }: PublicPageHeaderProps) {
  return (
    <header className="sticky top-0 z-10 backdrop-blur-md border-b border-[var(--color-border)] bg-[color-mix(in_srgb,var(--color-bg)_88%,transparent)] px-6 md:px-10 py-5 flex items-center justify-between gap-4">
      <Link to="/" className="group flex items-center gap-3 min-w-0">
        <motion.span
          aria-hidden
          whileHover={{ scale: 1.2 }}
          transition={{ duration: 0.18 }}
          className="size-2 bg-ink shrink-0"
        />
        <span className="font-mono text-[11px] uppercase tracking-[0.22em] text-[var(--color-ink-muted)] group-hover:text-ink transition-colors truncate">
          AI.Document.Search
        </span>
      </Link>
      {cta && <div className="shrink-0">{cta}</div>}
    </header>
  );
}

/**
 * Primary CTA preset used on share pages — "Get a vault" / "Create a vault".
 */
export function PublicPageCTA({
  to,
  children,
}: {
  to: string;
  children: ReactNode;
}) {
  return (
    <motion.span whileHover={{ y: -1 }} whileTap={{ scale: 0.97 }}>
      <Link
        to={to}
        className="btn-primary"
        style={{ padding: "8px 14px" }}
      >
        <span>{children}</span>
        <ArrowRight size={12} strokeWidth={1.75} />
      </Link>
    </motion.span>
  );
}
