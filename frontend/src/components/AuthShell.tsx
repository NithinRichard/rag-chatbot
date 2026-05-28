import { motion } from "framer-motion";
import { FileText, Lock, ScanSearch, Sparkles, Zap } from "lucide-react";
import type { ReactNode } from "react";

interface AuthShellProps {
  title: string;
  subtitle: string;
  children: ReactNode;
}

const easeOut = [0.22, 1, 0.36, 1] as const;
const stagger = {
  initial: { opacity: 0 },
  animate: {
    opacity: 1,
    transition: { staggerChildren: 0.08, delayChildren: 0.1 },
  },
};
const fadeUp = {
  initial: { opacity: 0, y: 12 },
  animate: { opacity: 1, y: 0, transition: { duration: 0.45, ease: easeOut } },
};

const FEATURES: Array<{ Icon: typeof FileText; label: string; sub: string }> = [
  {
    Icon: Lock,
    label: "Private vault",
    sub: "Self-hosted. Your PDFs never leave your server.",
  },
  {
    Icon: Sparkles,
    label: "Auto-intelligence",
    sub: "Summary, entities, and risk flags on every upload.",
  },
  {
    Icon: ScanSearch,
    label: "Cited answers",
    sub: "Every claim points to filename and page number.",
  },
  {
    Icon: Zap,
    label: "Streaming UX",
    sub: "Tokens render in real time over SSE.",
  },
];

export function AuthShell({ title, subtitle, children }: AuthShellProps) {
  return (
    <div className="min-h-screen w-full grid lg:grid-cols-[1.05fr_1fr] bg-[var(--color-bg)]">
      {/* ── Left — editorial brand side ───────────────────────────────────────── */}
      <aside className="relative hidden lg:flex flex-col justify-between p-10 xl:p-12 border-r border-[var(--color-border)] bg-[var(--color-bg-subtle)] overflow-hidden">
        <div
          className="absolute inset-0 grid-bg opacity-50"
          aria-hidden
        />
        {/* Accent radial orb */}
        <div
          aria-hidden
          className="pointer-events-none absolute -top-32 -left-24 size-[28rem] rounded-full opacity-60 blur-3xl"
          style={{
            background:
              "radial-gradient(circle, color-mix(in srgb, var(--color-accent) 22%, transparent), transparent 65%)",
          }}
        />
        {/* Second smaller orb bottom-right for depth */}
        <div
          aria-hidden
          className="pointer-events-none absolute -bottom-24 -right-16 size-[20rem] rounded-full opacity-40 blur-3xl"
          style={{
            background:
              "radial-gradient(circle, color-mix(in srgb, var(--color-accent) 14%, transparent), transparent 70%)",
          }}
        />

        <motion.div
          variants={stagger}
          initial="initial"
          animate="animate"
          className="relative flex flex-col justify-between h-full"
        >
          <motion.div variants={fadeUp} className="flex items-center gap-3">
            <div className="size-2 bg-ink" aria-hidden />
            <span className="font-mono text-xs tracking-[0.22em] uppercase text-ink">
              AI.Document.Search
            </span>
            <span className="ml-2 font-mono text-[10px] tracking-[0.22em] uppercase text-[var(--color-ink-muted)] border border-[var(--color-border)] px-1.5 py-0.5">
              v0.2
            </span>
          </motion.div>

          <div className="flex flex-col gap-10">
            <motion.div variants={fadeUp}>
              <h1 className="font-serif text-5xl xl:text-[3.5rem] leading-[1.02] tracking-tight text-ink">
                Every document.
                <br />
                <span className="text-[var(--color-ink-muted)]">
                  One conversation.
                </span>
              </h1>
              <p className="mt-6 font-serif text-[17px] text-[var(--color-ink-muted)] leading-relaxed max-w-md">
                Upload your PDFs. Ask anything across all of them. Every answer
                is grounded in the source, with a filename and page citation.
              </p>
            </motion.div>

            <motion.ul
              variants={stagger}
              className="grid grid-cols-2 gap-3 max-w-md"
            >
              {FEATURES.map(({ Icon, label, sub }) => (
                <motion.li
                  key={label}
                  variants={fadeUp}
                  className="border border-[var(--color-border)] bg-[var(--color-bg)] p-3.5 flex flex-col gap-2"
                  style={{ borderRadius: 8 }}
                >
                  <span
                    aria-hidden
                    className="inline-flex items-center justify-center size-7 bg-ink text-inverse"
                    style={{ borderRadius: 6 }}
                  >
                    <Icon size={13} strokeWidth={1.5} />
                  </span>
                  <p className="font-mono text-[10px] uppercase tracking-[0.18em] text-ink">
                    {label}
                  </p>
                  <p className="font-serif text-[12.5px] leading-snug text-[var(--color-ink-muted)]">
                    {sub}
                  </p>
                </motion.li>
              ))}
            </motion.ul>
          </div>

          <motion.div
            variants={fadeUp}
            className="flex items-center gap-3 font-mono text-[10px] tracking-[0.22em] uppercase text-[var(--color-ink-muted)]"
          >
            <span>Self-hosted</span>
            <span aria-hidden>·</span>
            <span>Pgvector</span>
            <span aria-hidden>·</span>
            <span>Groq · Ollama</span>
          </motion.div>
        </motion.div>
      </aside>

      {/* ── Right — form side ─────────────────────────────────────────────────── */}
      <main className="relative flex items-center justify-center px-6 py-10">
        <motion.div
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.35, ease: easeOut }}
          className="relative w-full max-w-sm"
        >
          {/* Mobile-only brand row */}
          <div className="lg:hidden flex items-center gap-3 mb-10">
            <div className="size-2 bg-ink" aria-hidden />
            <span className="font-mono text-[11px] tracking-[0.22em] uppercase">
              AI.Document.Search
            </span>
          </div>

          <span className="inline-flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-[0.22em] text-[var(--color-accent)] border border-[color-mix(in_srgb,var(--color-accent)_30%,transparent)] bg-[color-mix(in_srgb,var(--color-accent)_8%,transparent)] px-2 py-1">
            <Sparkles size={11} strokeWidth={1.5} aria-hidden />
            Welcome
          </span>
          <h2 className="mt-5 font-serif text-3xl md:text-[2rem] leading-[1.15] tracking-tight">
            {title}
          </h2>
          <p className="mt-3 font-serif text-[15px] text-[var(--color-ink-muted)] leading-relaxed">
            {subtitle}
          </p>

          <div className="mt-8">{children}</div>
        </motion.div>
      </main>
    </div>
  );
}
