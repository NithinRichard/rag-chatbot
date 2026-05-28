import { Link } from "react-router-dom";
import { ArrowLeft, FileText, Receipt, ShieldAlert, ShieldCheck } from "lucide-react";
import { motion } from "framer-motion";
import { PublicPageHeader } from "../components/PublicPageHeader";

const easeOut = [0.22, 1, 0.36, 1] as const;

interface TermsSection {
  eyebrow: string;
  title: string;
  Icon: typeof FileText;
  body: string;
}

const SECTIONS: TermsSection[] = [
  {
    eyebrow: "01 · Use of service",
    title: "Provided as-is",
    Icon: FileText,
    body: "This product is provided as-is for document search and assistant workflows. You are responsible for ensuring uploaded data complies with applicable laws and contracts, including any rights to share the underlying documents with a language model.",
  },
  {
    eyebrow: "02 · Acceptable use",
    title: "No abuse or bypass",
    Icon: ShieldAlert,
    body: "Abuse, unauthorized scraping, attempts to extract embeddings at scale, and attempts to bypass quota or access controls are not permitted. Repeated violations may result in suspension.",
  },
  {
    eyebrow: "03 · Billing",
    title: "Renewals and refunds",
    Icon: Receipt,
    body: "Billing subscriptions renew automatically unless canceled through the billing portal. Cancellations take effect at the end of the current paid period; partial-period refunds are handled case-by-case.",
  },
  {
    eyebrow: "04 · Liability",
    title: "Limits",
    Icon: ShieldCheck,
    body: "Outputs from the assistant are model-generated and may be inaccurate. Always verify against the cited source before acting on critical decisions. The product is offered without warranty of fitness for a particular purpose.",
  },
];

export function TermsPage() {
  return (
    <div className="min-h-screen bg-[var(--color-bg)] text-ink">
      <PublicPageHeader
        cta={
          <Link
            to="/"
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 font-mono text-[10px] uppercase tracking-[0.22em] text-[var(--color-ink-muted)] hover:text-ink border border-[var(--color-border)] hover:border-ink transition-colors"
            style={{ borderRadius: 6 }}
          >
            <ArrowLeft size={11} strokeWidth={1.5} />
            <span>Back</span>
          </Link>
        }
      />

      <main className="mx-auto max-w-3xl px-6 md:px-10 py-14">
        <motion.div
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.4, ease: easeOut }}
        >
          <span className="inline-flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-[0.22em] text-[var(--color-ink-muted)] border border-[var(--color-border)] px-1.5 py-0.5">
            Legal
          </span>
          <h1 className="mt-5 font-serif text-4xl md:text-5xl leading-[1.05] tracking-tight">
            Terms of Service
          </h1>
          <p className="mt-4 font-mono text-[10px] uppercase tracking-[0.22em] text-[var(--color-ink-muted)]">
            Last updated · 2026-04-27
          </p>
          <p className="mt-6 font-serif text-[17px] leading-relaxed text-[var(--color-ink-muted)] max-w-2xl">
            The everyday rules for using this product. Most of it is common
            sense: don't try to break it, verify model outputs against the
            cited source, and keep your subscription tidy.
          </p>
        </motion.div>

        <div className="mt-12 flex flex-col gap-10">
          {SECTIONS.map((s, idx) => (
            <LegalSection key={s.eyebrow} section={s} index={idx} />
          ))}
        </div>

        <footer className="mt-16 border-t border-[var(--color-border)] pt-6 flex items-center justify-between gap-4">
          <p className="font-serif text-sm text-[var(--color-ink-muted)]">
            See also our{" "}
            <Link
              to="/privacy"
              className="text-ink underline underline-offset-4 decoration-[var(--color-border)] hover:decoration-[var(--color-ink)] transition-colors"
            >
              Privacy Policy
            </Link>
            .
          </p>
          <Link
            to="/"
            className="font-mono text-[10px] uppercase tracking-[0.22em] text-[var(--color-ink-muted)] hover:text-ink transition-colors"
          >
            ← Back to app
          </Link>
        </footer>
      </main>
    </div>
  );
}

function LegalSection({
  section,
  index,
}: {
  section: TermsSection;
  index: number;
}) {
  const { eyebrow, title, Icon, body } = section;
  return (
    <motion.section
      initial={{ opacity: 0, y: 10 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, margin: "-80px" }}
      transition={{ duration: 0.4, ease: easeOut, delay: index * 0.04 }}
    >
      <div className="flex items-baseline gap-3">
        <span aria-hidden className="size-1.5 bg-ink shrink-0 translate-y-[-2px]" />
        <p className="font-mono text-[10px] uppercase tracking-[0.22em] text-[var(--color-ink-muted)]">
          {eyebrow}
        </p>
        <span aria-hidden className="flex-1 h-px bg-[var(--color-border)]" />
      </div>
      <div className="mt-4 flex items-start gap-4">
        <span
          aria-hidden
          className="hidden sm:inline-flex shrink-0 items-center justify-center size-10 border border-[var(--color-border)] bg-[var(--color-bg-subtle)] text-ink"
          style={{ borderRadius: 8 }}
        >
          <Icon size={15} strokeWidth={1.5} />
        </span>
        <div className="min-w-0 flex-1">
          <h2 className="font-serif text-2xl tracking-tight leading-tight">
            {title}
          </h2>
          <p className="mt-3 font-serif text-[15.5px] leading-7 text-ink">
            {body}
          </p>
        </div>
      </div>
    </motion.section>
  );
}
