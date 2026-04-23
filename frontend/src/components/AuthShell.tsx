import { motion } from "framer-motion";
import type { ReactNode } from "react";

interface AuthShellProps {
  title: string;
  subtitle: string;
  children: ReactNode;
}

export function AuthShell({ title, subtitle, children }: AuthShellProps) {
  return (
    <div className="min-h-screen w-full grid lg:grid-cols-2 bg-[var(--color-bg)]">
      {/* Left — editorial brand side */}
      <aside className="relative hidden lg:flex flex-col justify-between p-10 border-r border-[var(--color-border)] bg-[var(--color-bg-subtle)] overflow-hidden">
        <div className="absolute inset-0 grid-bg opacity-60" aria-hidden />
        <div className="relative flex items-center gap-3">
          <div className="size-2 bg-ink" />
          <span className="font-mono text-xs tracking-widest uppercase">
            AI.Document.Search
          </span>
        </div>
        <div className="relative">
          <h1 className="font-serif text-5xl leading-[1.05] tracking-tight">
            Every document.
            <br />
            One conversation.
          </h1>
          <p className="mt-5 font-serif text-lg text-[var(--color-ink-muted)] max-w-md">
            Upload your PDFs. Ask anything across all of them. Every answer is
            grounded in the source, with a filename and page citation.
          </p>
        </div>
        <div className="relative font-mono text-[10px] tracking-widest uppercase text-[var(--color-ink-muted)]">
          v0.2 · private vault · groq · faiss
        </div>
      </aside>

      {/* Right — form side */}
      <main className="flex items-center justify-center px-6 py-10">
        <motion.div
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.25, ease: "easeOut" }}
          className="w-full max-w-sm"
        >
          <div className="lg:hidden flex items-center gap-3 mb-10">
            <div className="size-2 bg-ink" />
            <span className="font-mono text-[11px] tracking-widest uppercase">
              AI.Document.Search
            </span>
          </div>
          <h2 className="font-serif text-3xl tracking-tight">{title}</h2>
          <p className="mt-2 font-serif text-base text-[var(--color-ink-muted)]">
            {subtitle}
          </p>

          <div className="mt-8">{children}</div>
        </motion.div>
      </main>
    </div>
  );
}
