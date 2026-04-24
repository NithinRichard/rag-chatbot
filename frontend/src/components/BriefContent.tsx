import type { ChatSource, ExecutiveBriefPayload } from "../lib/api";

function Section({
  label,
  items,
}: {
  label: string;
  items: string[];
}) {
  if (!items?.length) return null;
  return (
    <section>
      <h2 className="font-mono text-[10px] uppercase tracking-widest text-[var(--color-ink-muted)]">
        {label}
      </h2>
      <ul className="mt-3 list-none flex flex-col gap-2.5">
        {items.map((t, i) => (
          <li
            key={i}
            className="font-serif text-[15px] leading-relaxed pl-3 border-l-2 border-[var(--color-border)]"
          >
            {t}
          </li>
        ))}
      </ul>
    </section>
  );
}

export function BriefContent({
  title,
  createdAt,
  payload,
  sources,
  subline = "Executive brief",
}: {
  title: string;
  createdAt: string;
  payload: ExecutiveBriefPayload;
  sources?: ChatSource[];
  subline?: string;
}) {
  return (
    <article className="flex flex-col gap-10">
      <header>
        <p className="font-mono text-[10px] uppercase tracking-widest text-[var(--color-ink-muted)]">
          {subline} · {formatDate(createdAt)}
        </p>
        <h1 className="mt-4 font-serif text-3xl md:text-4xl leading-tight tracking-tight">
          {title}
        </h1>
      </header>

      <section>
        <h2 className="font-mono text-[10px] uppercase tracking-widest text-[var(--color-ink-muted)]">
          Summary
        </h2>
        <p className="mt-3 font-serif text-[15px] leading-relaxed text-ink">
          {payload.summary || "—"}
        </p>
      </section>

      <div className="h-px bg-[var(--color-border)]" aria-hidden />

      <Section label="Key decisions" items={payload.key_decisions || []} />
      <Section
        label="Risks & blockers"
        items={payload.risks_and_blockers || []}
      />
      <Section
        label="Deadlines & action items"
        items={payload.deadlines_and_action_items || []}
      />
      <Section
        label="Open questions"
        items={payload.open_questions || []}
      />
      <Section
        label="Key takeaways"
        items={payload.key_takeaways || []}
      />

      {((sources && sources.length > 0) ||
        (payload.retrieval_sources && payload.retrieval_sources.length > 0)) && (
        <section>
          <h2 className="font-mono text-[10px] uppercase tracking-widest text-[var(--color-ink-muted)]">
            Source citations
          </h2>
          <ul className="mt-3 flex flex-wrap gap-2">
            {(sources || payload.retrieval_sources || []).map((src, i) => (
              <li
                key={i}
                className="inline-flex items-center gap-1 border border-[var(--color-border)] bg-[var(--color-bg-subtle)] px-2 py-0.5 font-mono text-[10px] uppercase tracking-wider text-[var(--color-ink-muted)]"
              >
                {(src.source ?? "document") +
                  (typeof src.page === "number" ? ` · p.${src.page}` : "")}
              </li>
            ))}
          </ul>
        </section>
      )}
    </article>
  );
}

function formatDate(iso: string): string {
  try {
    return new Date(iso).toLocaleString(undefined, {
      dateStyle: "medium",
      timeStyle: "short",
    });
  } catch {
    return iso;
  }
}
