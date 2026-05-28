import { motion } from "framer-motion";
import {
  AlertTriangle,
  ArrowUpRight,
  Building2,
  Calendar,
  ClipboardCheck,
  Coins,
  FileSearch,
  Loader2,
  MapPin,
  Quote,
  RefreshCw,
  Sparkles,
  Users,
} from "lucide-react";
import type {
  DocumentIntelligenceOut,
  DocumentIntelligencePayload,
  RiskCategory,
  RiskFlag,
  RiskSeverity,
} from "../lib/api";

interface DocumentIntelligencePanelProps {
  filename: string;
  docId: string;
  data?: DocumentIntelligenceOut;
  isLoading: boolean;
  onAskQuestion: (q: string) => void;
  onRetry?: () => void;
  isRetrying?: boolean;
}

/**
 * Auto-generated "instant intelligence" panel shown when a single document
 * is selected and the conversation is empty. Built so the user gets value
 * the moment indexing finishes — before they type anything.
 */
export function DocumentIntelligencePanel({
  filename,
  docId: _docId,
  data,
  isLoading,
  onAskQuestion,
  onRetry,
  isRetrying = false,
}: DocumentIntelligencePanelProps) {
  // docId is accepted by the panel so callers can pass it explicitly (used by
  // parent components to wire retry mutations) — the panel itself doesn't need
  // to read it because the retry handler is already bound to that doc.
  void _docId;
  const status = data?.status ?? (isLoading ? "pending" : "pending");
  const payload = data?.payload ?? null;

  if (status === "pending" || status === "processing" || isLoading) {
    return <PendingState filename={filename} status={status} />;
  }

  if (status === "failed") {
    return (
      <FailedState
        filename={filename}
        message={
          data?.error_message ??
          "We couldn't read enough text from this document to generate intelligence."
        }
        onRetry={onRetry}
        isRetrying={isRetrying}
      />
    );
  }

  if (!payload || isPayloadEmpty(payload)) {
    return <EmptyPayloadState filename={filename} />;
  }

  return <ReadyState filename={filename} payload={payload} onAskQuestion={onAskQuestion} />;
}

// ── Motion presets ───────────────────────────────────────────────────────────

const easeOut = [0.22, 1, 0.36, 1] as const;

const stagger = {
  initial: { opacity: 0 },
  animate: {
    opacity: 1,
    transition: { staggerChildren: 0.06, delayChildren: 0.05 },
  },
};

const fadeUp = {
  initial: { opacity: 0, y: 10 },
  animate: { opacity: 1, y: 0, transition: { duration: 0.45, ease: easeOut } },
};

// ── Ready ────────────────────────────────────────────────────────────────────

function ReadyState({
  filename,
  payload,
  onAskQuestion,
}: {
  filename: string;
  payload: DocumentIntelligencePayload;
  onAskQuestion: (q: string) => void;
}) {
  const entityCount = Object.values(payload.entities ?? {}).reduce(
    (sum, arr) => sum + (Array.isArray(arr) ? arr.length : 0),
    0
  );
  const hasEntities = entityCount > 0;
  const hasRisks = (payload.risks ?? []).length > 0;
  const hasQs = (payload.suggested_questions ?? []).length > 0;

  return (
    <motion.section
      variants={stagger}
      initial="initial"
      animate="animate"
      className="mx-auto max-w-3xl flex flex-col gap-12"
      aria-label="Document intelligence"
    >
      <ReadyHeader
        filename={filename}
        documentType={payload.document_type}
        summary={payload.summary}
        entityCount={entityCount}
        riskCount={(payload.risks ?? []).length}
        questionCount={(payload.suggested_questions ?? []).length}
      />

      {hasEntities && (
        <motion.div variants={fadeUp}>
          <SectionShell number="01" label="Key entities" accent={`${entityCount} extracted`}>
            <EntitiesGrid entities={payload.entities} />
          </SectionShell>
        </motion.div>
      )}

      {hasRisks && (
        <motion.div variants={fadeUp}>
          <SectionShell
            number="02"
            label="Flagged risk phrases"
            accent={`${payload.risks.length} found`}
          >
            <ul className="flex flex-col gap-2">
              {payload.risks.map((r, i) => (
                <RiskRow key={i} risk={r} />
              ))}
            </ul>
          </SectionShell>
        </motion.div>
      )}

      {hasQs && (
        <motion.div variants={fadeUp}>
          <SectionShell number="03" label="Suggested first questions" accent="Click to ask">
            <motion.div
              variants={stagger}
              initial="initial"
              animate="animate"
              className="grid grid-cols-1 sm:grid-cols-2 gap-2"
            >
              {payload.suggested_questions.map((q, i) => (
                <SuggestedQuestion key={q} index={i} q={q} onAsk={onAskQuestion} />
              ))}
            </motion.div>
          </SectionShell>
        </motion.div>
      )}
    </motion.section>
  );
}

// ── Ready header ─────────────────────────────────────────────────────────────

function ReadyHeader({
  filename,
  documentType,
  summary,
  entityCount,
  riskCount,
  questionCount,
}: {
  filename: string;
  documentType: string | null;
  summary: string;
  entityCount: number;
  riskCount: number;
  questionCount: number;
}) {
  return (
    <motion.header variants={fadeUp} className="flex flex-col gap-5 relative">
      {/* Soft radial glow behind the badge — subtle "ready" celebration */}
      <div
        aria-hidden
        className="pointer-events-none absolute -top-10 -left-6 size-40 rounded-full opacity-60 blur-3xl"
        style={{
          background:
            "radial-gradient(circle, color-mix(in srgb, var(--color-accent) 18%, transparent), transparent 70%)",
        }}
      />

      <div className="relative flex flex-wrap items-center gap-2">
        <span className="inline-flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-[0.22em] text-[var(--color-accent)] border border-[color-mix(in_srgb,var(--color-accent)_30%,transparent)] bg-[color-mix(in_srgb,var(--color-accent)_8%,transparent)] px-2 py-1">
          <Sparkles size={11} strokeWidth={1.5} aria-hidden />
          Auto-intelligence
        </span>
        {documentType && (
          <span className="inline-flex items-center font-mono text-[10px] uppercase tracking-[0.22em] text-ink border border-ink px-2 py-1">
            {documentType}
          </span>
        )}
        <span className="font-mono text-[10px] uppercase tracking-[0.22em] text-[var(--color-ink-muted)]">
          Ready before you ask
        </span>
      </div>

      <h2 className="relative font-serif text-3xl md:text-4xl leading-[1.15] tracking-tight text-ink">
        {filename}
      </h2>

      {summary && (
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
          <p className="font-serif text-[15.5px] leading-relaxed text-ink">{summary}</p>
        </div>
      )}

      {(entityCount > 0 || riskCount > 0 || questionCount > 0) && (
        <dl className="relative grid grid-cols-3 gap-px bg-[var(--color-border)] border border-[var(--color-border)]">
          <StatTile label="Entities" value={entityCount} />
          <StatTile label="Risks" value={riskCount} tone={riskCount ? "danger" : "neutral"} />
          <StatTile label="Questions" value={questionCount} />
        </dl>
      )}
    </motion.header>
  );
}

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
          tone === "danger" && value > 0 ? "text-[var(--color-danger)]" : "text-ink",
        ].join(" ")}
      >
        {value}
      </dd>
    </div>
  );
}

// ── Section shell ────────────────────────────────────────────────────────────

function SectionShell({
  number,
  label,
  accent,
  children,
}: {
  number: string;
  label: string;
  accent?: string;
  children: React.ReactNode;
}) {
  return (
    <section>
      <div className="flex items-center gap-3 mb-4">
        <span className="font-mono text-[10px] uppercase tracking-[0.22em] text-[var(--color-ink-muted)] tabular-nums">
          {number}
        </span>
        <span className="size-1 bg-ink shrink-0" aria-hidden />
        <h3 className="font-mono text-[10px] uppercase tracking-[0.22em] text-ink">
          {label}
        </h3>
        <div className="flex-1 h-px bg-[var(--color-border)]" aria-hidden />
        {accent && (
          <span className="font-mono text-[10px] uppercase tracking-[0.22em] text-[var(--color-ink-muted)]">
            {accent}
          </span>
        )}
      </div>
      {children}
    </section>
  );
}

// ── Entities ─────────────────────────────────────────────────────────────────

const ENTITY_META: Array<{
  key: keyof DocumentIntelligencePayload["entities"];
  label: string;
  Icon: typeof Calendar;
}> = [
  { key: "dates", label: "Dates & deadlines", Icon: Calendar },
  { key: "people", label: "People", Icon: Users },
  { key: "organizations", label: "Organizations", Icon: Building2 },
  { key: "amounts", label: "Amounts", Icon: Coins },
  { key: "locations", label: "Locations", Icon: MapPin },
  { key: "obligations", label: "Obligations", Icon: ClipboardCheck },
];

function EntitiesGrid({
  entities,
}: {
  entities: DocumentIntelligencePayload["entities"];
}) {
  return (
    <motion.div
      variants={stagger}
      initial="initial"
      animate="animate"
      className="grid grid-cols-1 sm:grid-cols-2 gap-3"
    >
      {ENTITY_META.map(({ key, label, Icon }) => {
        const items = entities?.[key] ?? [];
        if (!items.length) return null;
        return (
          <motion.div
            key={key}
            variants={fadeUp}
            whileHover={{ y: -1 }}
            transition={{ duration: 0.15 }}
            className="group border border-[var(--color-border)] bg-[var(--color-bg-subtle)] p-4 hover:border-ink hover:bg-[var(--color-surface)] transition-colors"
            style={{ borderRadius: 8 }}
          >
            <div className="flex items-center gap-2 mb-3">
              <span
                aria-hidden
                className="inline-flex items-center justify-center size-6 border border-[var(--color-border)] bg-[var(--color-bg)] group-hover:border-ink transition-colors"
                style={{ borderRadius: 6 }}
              >
                <Icon
                  size={12}
                  strokeWidth={1.5}
                  className="text-ink"
                />
              </span>
              <p className="font-mono text-[10px] uppercase tracking-[0.18em] text-ink">
                {label}
              </p>
              <span className="ml-auto font-mono text-[10px] tabular-nums text-[var(--color-ink-muted)]">
                {items.length}
              </span>
            </div>
            <ul className="flex flex-col gap-1.5">
              {items.slice(0, 8).map((item, i) => (
                <li
                  key={i}
                  className="font-serif text-[13.5px] leading-snug text-ink before:content-['—'] before:mr-2 before:text-[var(--color-ink-muted)]"
                >
                  {item}
                </li>
              ))}
              {items.length > 8 && (
                <li className="font-mono text-[10px] text-[var(--color-ink-muted)] uppercase tracking-wider mt-1">
                  +{items.length - 8} more
                </li>
              )}
            </ul>
          </motion.div>
        );
      })}
    </motion.div>
  );
}

// ── Risks ────────────────────────────────────────────────────────────────────

const SEVERITY_META: Record<
  RiskSeverity,
  { dot: string; label: string; ring: string; tint: string }
> = {
  low: {
    dot: "bg-[var(--color-ink-muted)]",
    label: "Low",
    ring: "border-[var(--color-border)]",
    tint: "bg-[var(--color-bg-subtle)]",
  },
  medium: {
    dot: "bg-ink",
    label: "Medium",
    ring: "border-[var(--color-border)]",
    tint: "bg-[var(--color-bg-subtle)]",
  },
  high: {
    dot: "bg-[var(--color-danger)]",
    label: "High",
    ring: "border-[color-mix(in_srgb,var(--color-danger)_45%,var(--color-border))]",
    tint: "bg-[color-mix(in_srgb,var(--color-danger)_5%,var(--color-bg-subtle))]",
  },
};

const CATEGORY_LABEL: Record<RiskCategory, string> = {
  liability: "Liability",
  termination: "Termination",
  penalty: "Penalty",
  confidentiality: "Confidentiality",
  indemnity: "Indemnity",
  compliance: "Compliance",
  financial: "Financial",
  other: "Other",
};

function RiskRow({ risk }: { risk: RiskFlag }) {
  const sev = SEVERITY_META[risk.severity];
  return (
    <motion.li
      variants={fadeUp}
      initial="initial"
      animate="animate"
      className={`relative flex items-start gap-3 border ${sev.ring} ${sev.tint} p-3.5 pl-4`}
      style={{ borderRadius: 8 }}
    >
      {/* Severity strip on the left edge */}
      <span
        aria-hidden
        className={`absolute left-0 top-2 bottom-2 w-[3px] ${sev.dot}`}
        style={{ borderTopRightRadius: 3, borderBottomRightRadius: 3 }}
      />
      <AlertTriangle
        size={14}
        strokeWidth={1.75}
        className={[
          "shrink-0 mt-0.5",
          risk.severity === "high"
            ? "text-[var(--color-danger)]"
            : risk.severity === "medium"
              ? "text-ink"
              : "text-[var(--color-ink-muted)]",
        ].join(" ")}
        aria-hidden
      />
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-serif text-[14px] text-ink leading-snug">
            {risk.phrase}
          </span>
          <span className="inline-flex items-center font-mono text-[9px] uppercase tracking-[0.18em] text-[var(--color-ink-muted)] border border-[var(--color-border)] bg-[var(--color-bg)] px-1.5 py-0.5">
            {CATEGORY_LABEL[risk.category]}
          </span>
          <span className="inline-flex items-center gap-1 font-mono text-[9px] uppercase tracking-[0.18em] text-[var(--color-ink-muted)]">
            <span className={`inline-block size-1.5 ${sev.dot}`} aria-hidden />
            {sev.label}
          </span>
          {typeof risk.page === "number" && (
            <span className="ml-auto font-mono text-[10px] text-[var(--color-ink-muted)] tabular-nums">
              p.{risk.page}
            </span>
          )}
        </div>
        {risk.context && (
          <p className="mt-1.5 font-serif text-[12.5px] leading-snug text-[var(--color-ink-muted)] italic">
            “{risk.context}”
          </p>
        )}
      </div>
    </motion.li>
  );
}

// ── Suggested questions ──────────────────────────────────────────────────────

function SuggestedQuestion({
  q,
  index,
  onAsk,
}: {
  q: string;
  index: number;
  onAsk: (q: string) => void;
}) {
  return (
    <motion.button
      type="button"
      onClick={() => onAsk(q)}
      variants={fadeUp}
      whileHover={{ y: -1 }}
      whileTap={{ scale: 0.985 }}
      className="group relative text-left border border-[var(--color-border)] bg-[var(--color-bg-subtle)] px-4 py-3 font-serif text-[14px] leading-snug text-ink hover:border-ink hover:bg-[var(--color-surface)] transition-colors flex items-start gap-3"
      style={{ borderRadius: 8 }}
      aria-label={`Ask: ${q}`}
    >
      <span
        aria-hidden
        className="font-mono text-[9px] uppercase tracking-[0.18em] text-[var(--color-ink-muted)] group-hover:text-ink transition-colors tabular-nums mt-0.5"
      >
        Q{String(index + 1).padStart(2, "0")}
      </span>
      <span className="flex-1">{q}</span>
      <span
        aria-hidden
        className="shrink-0 inline-flex items-center justify-center size-6 border border-[var(--color-border)] bg-[var(--color-bg)] group-hover:bg-ink group-hover:border-ink transition-colors"
        style={{ borderRadius: 6 }}
      >
        <ArrowUpRight
          size={12}
          strokeWidth={1.75}
          className="text-[var(--color-ink-muted)] group-hover:text-[var(--color-ink-inverse)] transition-colors"
        />
      </span>
    </motion.button>
  );
}

// ── Pending / failed / empty states ──────────────────────────────────────────

function PendingState({
  filename,
  status,
}: {
  filename: string;
  status: string;
}) {
  const label =
    status === "processing" ? "Reading your document" : "Queued for analysis";
  const sub =
    status === "processing"
      ? "Generating summary, entities, risk flags, and suggested questions."
      : "Indexing first, then auto-intelligence runs in the background.";

  return (
    <motion.section
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      className="mx-auto max-w-3xl flex flex-col gap-8 relative"
      aria-busy="true"
      aria-label="Generating document intelligence"
    >
      <div
        aria-hidden
        className="pointer-events-none absolute -top-8 -left-6 size-40 rounded-full opacity-50 blur-3xl"
        style={{
          background:
            "radial-gradient(circle, color-mix(in srgb, var(--color-accent) 18%, transparent), transparent 70%)",
        }}
      />

      <header className="relative flex flex-col gap-3">
        <span className="inline-flex items-center gap-1.5 self-start font-mono text-[10px] uppercase tracking-[0.22em] text-[var(--color-accent)] border border-[color-mix(in_srgb,var(--color-accent)_30%,transparent)] bg-[color-mix(in_srgb,var(--color-accent)_8%,transparent)] px-2 py-1">
          <Loader2 size={11} strokeWidth={1.75} className="animate-spin" aria-hidden />
          Auto-intelligence · {label}
        </span>
        <h2 className="font-serif text-3xl md:text-4xl leading-[1.15] tracking-tight text-ink">
          {filename}
        </h2>
        <p className="font-serif text-[15px] text-[var(--color-ink-muted)] leading-relaxed">
          {sub}
        </p>
      </header>

      <div className="flex flex-col gap-6 relative" aria-hidden>
        <Skeleton h={96} />
        <div className="grid grid-cols-3 gap-px bg-[var(--color-border)] border border-[var(--color-border)]">
          <Skeleton h={72} embedded />
          <Skeleton h={72} embedded />
          <Skeleton h={72} embedded />
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <Skeleton h={120} />
          <Skeleton h={120} />
          <Skeleton h={120} />
          <Skeleton h={120} />
        </div>
        <Skeleton h={56} />
        <Skeleton h={56} />
      </div>
    </motion.section>
  );
}

function Skeleton({ h, embedded = false }: { h: number; embedded?: boolean }) {
  return (
    <div
      className={[
        "animate-pulse",
        embedded
          ? "bg-[var(--color-bg-subtle)]"
          : "border border-[var(--color-border)] bg-[var(--color-bg-subtle)]",
      ].join(" ")}
      style={{ height: h, borderRadius: embedded ? 0 : 8 }}
    />
  );
}

function FailedState({
  filename,
  message,
  onRetry,
  isRetrying,
}: {
  filename: string;
  message: string;
  onRetry?: () => void;
  isRetrying?: boolean;
}) {
  return (
    <section
      className="mx-auto max-w-3xl flex flex-col gap-4"
      aria-label="Document intelligence unavailable"
    >
      <span className="inline-flex items-center gap-1.5 self-start font-mono text-[10px] uppercase tracking-[0.22em] text-[var(--color-danger)] border border-[color-mix(in_srgb,var(--color-danger)_30%,transparent)] bg-[color-mix(in_srgb,var(--color-danger)_8%,transparent)] px-2 py-1">
        <AlertTriangle size={11} strokeWidth={1.75} aria-hidden />
        Auto-intelligence · Unavailable
      </span>
      <h2 className="font-serif text-3xl md:text-4xl leading-[1.15] tracking-tight text-ink">
        {filename}
      </h2>
      <p className="font-serif text-[15px] text-[var(--color-ink-muted)] leading-relaxed">
        {message} You can still ask questions about this document below.
      </p>
      {onRetry && (
        <div className="flex flex-wrap items-center gap-3 pt-1">
          <motion.button
            type="button"
            onClick={onRetry}
            disabled={isRetrying}
            whileHover={isRetrying ? undefined : { y: -1 }}
            whileTap={isRetrying ? undefined : { scale: 0.97 }}
            className="inline-flex items-center gap-2 px-3 py-2 font-mono text-[11px] uppercase tracking-[0.18em] border border-ink hover:bg-ink hover:text-inverse transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
            style={{ borderRadius: 6 }}
          >
            {isRetrying ? (
              <Loader2 size={12} strokeWidth={1.75} className="animate-spin" aria-hidden />
            ) : (
              <RefreshCw size={12} strokeWidth={1.75} aria-hidden />
            )}
            <span>{isRetrying ? "Retrying…" : "Retry intelligence"}</span>
          </motion.button>
          <span className="font-mono text-[10px] uppercase tracking-[0.18em] text-[var(--color-ink-muted)]">
            No re-upload needed
          </span>
        </div>
      )}
    </section>
  );
}

function EmptyPayloadState({ filename }: { filename: string }) {
  return (
    <section
      className="mx-auto max-w-3xl flex flex-col gap-4"
      aria-label="No intelligence available"
    >
      <span className="inline-flex items-center gap-1.5 self-start font-mono text-[10px] uppercase tracking-[0.22em] text-[var(--color-ink-muted)] border border-[var(--color-border)] bg-[var(--color-bg-subtle)] px-2 py-1">
        <FileSearch size={11} strokeWidth={1.5} aria-hidden />
        Auto-intelligence · No findings
      </span>
      <h2 className="font-serif text-3xl md:text-4xl leading-[1.15] tracking-tight text-ink">
        {filename}
      </h2>
      <p className="font-serif text-[15px] text-[var(--color-ink-muted)] leading-relaxed">
        Nothing notable surfaced from the document yet. Ask a question below to
        explore it.
      </p>
    </section>
  );
}

// ── helpers ──────────────────────────────────────────────────────────────────

function isPayloadEmpty(p: DocumentIntelligencePayload): boolean {
  const ents = p.entities ?? {
    dates: [],
    people: [],
    organizations: [],
    amounts: [],
    locations: [],
    obligations: [],
  };
  const anyEntity = Object.values(ents).some((v) => Array.isArray(v) && v.length);
  return (
    !p.summary?.trim() &&
    !anyEntity &&
    !(p.risks ?? []).length &&
    !(p.suggested_questions ?? []).length
  );
}
