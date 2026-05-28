import { motion } from "framer-motion";
import {
  AlertOctagon,
  CalendarCheck,
  ExternalLink,
  HelpCircle,
  Quote,
  Sparkles,
  Star,
  Target,
} from "lucide-react";
import type { ChatSource, ExecutiveBriefPayload } from "../lib/api";

interface BriefContentProps {
  title: string;
  createdAt: string;
  payload: ExecutiveBriefPayload;
  sources?: ChatSource[];
  subline?: string;
}

const easeOut = [0.22, 1, 0.36, 1] as const;
const fadeUp = {
  initial: { opacity: 0, y: 10 },
  animate: { opacity: 1, y: 0, transition: { duration: 0.45, ease: easeOut } },
};
const stagger = {
  initial: { opacity: 0 },
  animate: {
    opacity: 1,
    transition: { staggerChildren: 0.06, delayChildren: 0.05 },
  },
};

export function BriefContent({
  title,
  createdAt,
  payload,
  sources,
  subline = "Executive brief",
}: BriefContentProps) {
  const sections: Array<{
    Icon: typeof Target;
    label: string;
    items: string[];
    tone?: "danger" | "neutral";
  }> = [
    { Icon: Target, label: "Key decisions", items: payload.key_decisions || [] },
    {
      Icon: AlertOctagon,
      label: "Risks & blockers",
      items: payload.risks_and_blockers || [],
      tone: "danger",
    },
    {
      Icon: CalendarCheck,
      label: "Deadlines & action items",
      items: payload.deadlines_and_action_items || [],
    },
    {
      Icon: HelpCircle,
      label: "Open questions",
      items: payload.open_questions || [],
    },
    { Icon: Star, label: "Key takeaways", items: payload.key_takeaways || [] },
  ];

  const totalItems = sections.reduce((sum, s) => sum + s.items.length, 0);
  const decisionCount = payload.key_decisions?.length ?? 0;
  const riskCount = payload.risks_and_blockers?.length ?? 0;
  const deadlineCount = payload.deadlines_and_action_items?.length ?? 0;
  const finalSources = sources ?? payload.retrieval_sources ?? [];

  return (
    <motion.article
      variants={stagger}
      initial="initial"
      animate="animate"
      className="flex flex-col gap-12"
    >
      <motion.header variants={fadeUp} className="flex flex-col gap-5 relative">
        <div
          aria-hidden
          className="pointer-events-none absolute -top-10 -left-6 size-44 rounded-full opacity-60 blur-3xl"
          style={{
            background:
              "radial-gradient(circle, color-mix(in srgb, var(--color-accent) 18%, transparent), transparent 70%)",
          }}
        />

        <div className="relative flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-[0.22em] text-[var(--color-accent)] border border-[color-mix(in_srgb,var(--color-accent)_30%,transparent)] bg-[color-mix(in_srgb,var(--color-accent)_8%,transparent)] px-2 py-1">
            <Sparkles size={11} strokeWidth={1.5} aria-hidden />
            {subline}
          </span>
          <span className="font-mono text-[10px] uppercase tracking-[0.22em] text-[var(--color-ink-muted)]">
            {formatDate(createdAt)}
          </span>
        </div>

        <h1 className="relative font-serif text-3xl md:text-4xl leading-[1.12] tracking-tight text-ink">
          {title}
        </h1>

        {payload.summary && (
          <div
            className="relative border-l-2 border-[var(--color-accent)] pl-4 pr-2 py-1"
            aria-label="Executive summary"
          >
            <Quote
              size={14}
              strokeWidth={1.5}
              aria-hidden
              className="float-left mr-1.5 mt-1 text-[var(--color-ink-muted)]"
            />
            <p className="font-serif text-[15.5px] leading-relaxed text-ink">
              {payload.summary}
            </p>
          </div>
        )}

        {totalItems > 0 && (
          <dl className="relative grid grid-cols-3 gap-px bg-[var(--color-border)] border border-[var(--color-border)]">
            <StatTile label="Decisions" value={decisionCount} />
            <StatTile
              label="Risks"
              value={riskCount}
              tone={riskCount ? "danger" : "neutral"}
            />
            <StatTile label="Deadlines" value={deadlineCount} />
          </dl>
        )}
      </motion.header>

      {sections.map((s, i) => (
        <BriefSection
          key={s.label}
          number={String(i + 1).padStart(2, "0")}
          label={s.label}
          items={s.items}
          Icon={s.Icon}
          tone={s.tone}
        />
      ))}

      {finalSources.length > 0 && (
        <motion.section variants={fadeUp}>
          <SectionHeader
            number={String(sections.length + 1).padStart(2, "0")}
            label="Source citations"
            accent={`${finalSources.length} cited`}
          />
          <ul className="flex flex-wrap gap-2">
            {finalSources.map((src, i) => (
              <li
                key={i}
                className="inline-flex items-center gap-1.5 border border-[var(--color-border)] bg-[var(--color-bg-subtle)] pl-1.5 pr-2 py-1 font-mono text-[10px] uppercase tracking-wider text-[var(--color-ink-muted)]"
                style={{ borderRadius: 4 }}
              >
                <span className="tabular-nums">
                  {String(i + 1).padStart(2, "0")}
                </span>
                <ExternalLink
                  size={10}
                  strokeWidth={1.75}
                  aria-hidden
                  className="text-[var(--color-ink-muted)]"
                />
                <span className="font-serif normal-case text-[12px] tracking-normal text-ink leading-none">
                  {src.source ?? "document"}
                </span>
                {typeof src.page === "number" && (
                  <span className="border-l border-[var(--color-border)] pl-1.5 ml-0.5 tabular-nums">
                    p.{src.page}
                  </span>
                )}
              </li>
            ))}
          </ul>
        </motion.section>
      )}
    </motion.article>
  );
}

// ── Section ──────────────────────────────────────────────────────────────────

function BriefSection({
  number,
  label,
  items,
  Icon,
  tone = "neutral",
}: {
  number: string;
  label: string;
  items: string[];
  Icon: typeof Target;
  tone?: "danger" | "neutral";
}) {
  if (!items.length) return null;
  const isDanger = tone === "danger" && items.length > 0;
  return (
    <motion.section variants={fadeUp}>
      <SectionHeader
        number={number}
        label={label}
        Icon={Icon}
        accent={`${items.length} item${items.length === 1 ? "" : "s"}`}
        tone={tone}
      />
      <motion.ul
        variants={stagger}
        initial="initial"
        animate="animate"
        className="flex flex-col gap-2.5"
      >
        {items.map((t, i) => (
          <motion.li
            key={i}
            variants={fadeUp}
            className={[
              "relative font-serif text-[15px] leading-relaxed pl-4 pr-2 py-1 border-l-2",
              isDanger
                ? "border-[var(--color-danger)]"
                : "border-[var(--color-border)]",
            ].join(" ")}
          >
            {t}
          </motion.li>
        ))}
      </motion.ul>
    </motion.section>
  );
}

function SectionHeader({
  number,
  label,
  Icon,
  accent,
  tone = "neutral",
}: {
  number: string;
  label: string;
  Icon?: typeof Target;
  accent?: string;
  tone?: "danger" | "neutral";
}) {
  return (
    <div className="flex items-center gap-3 mb-4">
      <span className="font-mono text-[10px] uppercase tracking-[0.22em] text-[var(--color-ink-muted)] tabular-nums">
        {number}
      </span>
      <span
        aria-hidden
        className={[
          "size-1 shrink-0",
          tone === "danger" ? "bg-[var(--color-danger)]" : "bg-ink",
        ].join(" ")}
      />
      {Icon && (
        <Icon
          size={12}
          strokeWidth={1.5}
          aria-hidden
          className={
            tone === "danger" ? "text-[var(--color-danger)]" : "text-ink"
          }
        />
      )}
      <h2 className="font-mono text-[10px] uppercase tracking-[0.22em] text-ink">
        {label}
      </h2>
      <div className="flex-1 h-px bg-[var(--color-border)]" aria-hidden />
      {accent && (
        <span className="font-mono text-[10px] uppercase tracking-[0.22em] text-[var(--color-ink-muted)]">
          {accent}
        </span>
      )}
    </div>
  );
}

// ── Stat tile ────────────────────────────────────────────────────────────────

function StatTile({
  label,
  value,
  tone = "neutral",
}: {
  label: string;
  value: number;
  tone?: "neutral" | "danger";
}) {
  return (
    <div className="bg-[var(--color-bg)] px-4 py-3 flex flex-col gap-1">
      <dt className="font-mono text-[9px] uppercase tracking-[0.22em] text-[var(--color-ink-muted)]">
        {label}
      </dt>
      <dd
        className={[
          "font-serif text-2xl leading-none tabular-nums",
          tone === "danger" && value > 0
            ? "text-[var(--color-danger)]"
            : "text-ink",
        ].join(" ")}
      >
        {value}
      </dd>
    </div>
  );
}

// ── helpers ──────────────────────────────────────────────────────────────────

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
