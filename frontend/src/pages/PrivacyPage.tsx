import { Link } from "react-router-dom";
import { ArrowLeft, Lock, Mail, Share2, Trash2 } from "lucide-react";
import { motion } from "framer-motion";
import { PublicPageHeader } from "../components/PublicPageHeader";

const easeOut = [0.22, 1, 0.36, 1] as const;

interface PrivacySection {
  eyebrow: string;
  title: string;
  Icon: typeof Lock;
  body: string;
}

const SECTIONS: PrivacySection[] = [
  {
    eyebrow: "01 · What we store",
    title: "Account, documents, and chat history",
    Icon: Lock,
    body: "We store your account profile, uploaded documents, generated embeddings, and chat history to provide retrieval and assistant responses. Embeddings stay on your server; we do not ship them to third parties.",
  },
  {
    eyebrow: "02 · Shared links",
    title: "Public links are public",
    Icon: Share2,
    body: "Shared links are public by URL and should be treated as externally accessible until revoked or expired. Do not share confidential data through public links unless your organization approves it.",
  },
  {
    eyebrow: "03 · Deletion",
    title: "You stay in control",
    Icon: Trash2,
    body: "You can delete your account from Settings. Deletion removes account data, uploaded PDFs, FAISS indexes, embeddings, conversations, and shared links from active storage.",
  },
  {
    eyebrow: "04 · Contact",
    title: "Questions, takedowns, exports",
    Icon: Mail,
    body: "If you need a data export, a takedown of a specific shared link, or have a privacy question, reach out from your account email so we can verify ownership.",
  },
];

export function PrivacyPage() {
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
            Privacy Policy
          </h1>
          <p className="mt-4 font-mono text-[10px] uppercase tracking-[0.22em] text-[var(--color-ink-muted)]">
            Last updated · 2026-04-27
          </p>
          <p className="mt-6 font-serif text-[17px] leading-relaxed text-[var(--color-ink-muted)] max-w-2xl">
            A short, plain-English summary of what we store, how it's used, and
            how to remove it. This is a self-hosted product, so your data
            ultimately stays on the infrastructure you control.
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
              to="/terms"
              className="text-ink underline underline-offset-4 decoration-[var(--color-border)] hover:decoration-[var(--color-ink)] transition-colors"
            >
              Terms of Service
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
  section: PrivacySection;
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
