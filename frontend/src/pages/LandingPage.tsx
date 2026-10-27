import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { motion } from "framer-motion";
import {
  ArrowRight,
  CornerDownLeft,
  Loader2,
  SearchX,
  ShieldCheck,
  Zap,
} from "lucide-react";
import { PublicPageHeader } from "../components/PublicPageHeader";
import {
  demoSearch,
  getDemoInfo,
  type DemoInfo,
  type DemoSearchResult,
} from "../lib/api";

const easeOut = [0.22, 1, 0.36, 1] as const;

/** Worded the way a support agent would describe a problem, not the way the
 *  stored tickets are titled — that difference is the whole demonstration. */
const EXAMPLES = [
  "the invoice total cannot be changed on the purchase screen",
  "bill prints in the wrong place on the pre printed paper",
  "medicine quantity in the system is less than what is on the shelf",
  "staff are not getting the verification code on their phone",
  "everything is slow in the evening when we do data entry",
  "how do I bake sourdough bread",
];

const MEASURED = [
  {
    ranker: "Keyword similarity, title only",
    note: "its best case — the query is the exact stored title",
    r1: "99.2%",
    r5: "100.0%",
    ms: "204",
    strong: false,
  },
  {
    ranker: "Keyword similarity, title + description",
    note: "the same query with context added",
    r1: "66.1%",
    r5: "83.1%",
    ms: "330",
    strong: false,
  },
  {
    ranker: "Meaning-based, title + description",
    note: "this project",
    r1: "95.2%",
    r5: "98.4%",
    ms: "257",
    strong: true,
  },
];

/**
 * Records are indexed with their title as the first line, so the chunk text
 * that comes back usually repeats the heading shown directly above it. Drop
 * that duplicate prefix rather than printing the title twice.
 */
function snippetBody(snippet: string | null, title: string | null): string {
  if (!snippet) return "";
  let body = snippet.trim();
  const head = (title ?? "").trim();
  if (head && body.toLowerCase().startsWith(head.toLowerCase())) {
    body = body.slice(head.length).trim();
  }
  return body.length > 400 ? `${body.slice(0, 400)}…` : body;
}

function ScoreBar({ value }: { value: number }) {
  // 0.40–0.90 is the band that actually occurs, so stretch it for contrast.
  const pct = Math.max(0, Math.min(100, ((value - 0.4) / 0.5) * 100));
  return (
    <div
      className="h-1 w-full bg-[var(--color-border-soft)]"
      role="presentation"
    >
      <div
        className="h-full bg-ink"
        style={{ width: `${pct}%` }}
        aria-hidden
      />
    </div>
  );
}

export function LandingPage() {
  const [info, setInfo] = useState<DemoInfo | null>(null);
  const [query, setQuery] = useState("");
  const [result, setResult] = useState<DemoSearchResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const resultRefs = useRef<(HTMLLIElement | null)[]>([]);

  useEffect(() => {
    let alive = true;
    getDemoInfo()
      .then((d) => alive && setInfo(d))
      .catch(() => alive && setInfo({ enabled: false } as DemoInfo));
    return () => {
      alive = false;
    };
  }, []);

  const run = useCallback(async (text: string) => {
    const q = text.trim();
    if (!q) return;
    setBusy(true);
    setError(null);
    try {
      setResult(await demoSearch(q, 5));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Search failed.");
      setResult(null);
    } finally {
      setBusy(false);
    }
  }, []);

  /** Auto-grow the composer to a sensible cap, then scroll inside it. */
  const resize = useCallback(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = "auto";
    const cap = Math.round(window.innerHeight * 0.3);
    el.style.height = `${Math.min(el.scrollHeight, cap)}px`;
    el.style.overflowY = el.scrollHeight > cap ? "auto" : "hidden";
  }, []);

  useEffect(resize, [query, resize]);

  const onKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    // Enter submits, Shift+Enter inserts a newline — stated on the control.
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      void run(query);
      return;
    }
    if (e.key === "Escape") {
      e.preventDefault();
      if (query) {
        setQuery("");
        setResult(null);
        setError(null);
      } else {
        inputRef.current?.blur();
      }
      return;
    }
    // Down from the composer moves into the result list.
    if (e.key === "ArrowDown" && result?.matches?.length) {
      const el = inputRef.current;
      const atEnd = el && el.selectionStart === el.value.length;
      if (atEnd) {
        e.preventDefault();
        resultRefs.current[0]?.focus();
      }
    }
  };

  const onResultKeyDown = (e: React.KeyboardEvent<HTMLLIElement>, i: number) => {
    const last = (result?.matches.length ?? 0) - 1;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      resultRefs.current[Math.min(i + 1, last)]?.focus();
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      if (i === 0) inputRef.current?.focus();
      else resultRefs.current[i - 1]?.focus();
    } else if (e.key === "Home") {
      e.preventDefault();
      resultRefs.current[0]?.focus();
    } else if (e.key === "End") {
      e.preventDefault();
      resultRefs.current[last]?.focus();
    } else if (e.key === "Escape") {
      e.preventDefault();
      inputRef.current?.focus();
    }
  };

  /** One sentence a screen reader can read out after each search. */
  const announcement = useMemo(() => {
    if (busy) return "Searching.";
    if (error) return `Search failed: ${error}`;
    if (!result) return "";
    if (result.below_threshold) {
      return `No match above the threshold. Closest score ${result.best_similarity?.toFixed(
        2
      )} against a threshold of ${result.threshold?.toFixed(2)}.`;
    }
    return `${result.matches.length} prior ticket${
      result.matches.length === 1 ? "" : "s"
    } matched, in ${result.duration_ms} milliseconds.`;
  }, [busy, error, result]);

  return (
    <div className="min-h-screen bg-[var(--color-bg)] text-ink">
      <PublicPageHeader
        cta={
          /* tabIndex -1 on the wrapper: framer-motion makes an element with
             whileTap focusable, which would otherwise insert a tab stop that
             does nothing in front of the real link. */
          <motion.span whileHover={{ y: -1 }} whileTap={{ scale: 0.97 }} tabIndex={-1}>
            <Link to="/login" className="btn-primary" style={{ padding: "8px 14px" }}>
              <span>Sign in</span>
              <ArrowRight size={12} strokeWidth={1.75} />
            </Link>
          </motion.span>
        }
      />

      <main className="mx-auto max-w-4xl px-6 md:px-10 py-14">
        {/* ---------- Hero ---------- */}
        <motion.section
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.4, ease: easeOut }}
        >
          <p className="font-mono text-[10px] uppercase tracking-[0.22em] text-[var(--color-ink-muted)]">
            Research &amp; Development · retrieval
          </p>
          <h1 className="mt-4 font-serif text-3xl md:text-4xl leading-tight max-w-2xl">
            Find the ticket that already solved this problem — even when nobody
            used the same words.
          </h1>
          <p className="mt-5 max-w-2xl text-[15px] leading-relaxed text-[var(--color-ink-muted)]">
            Search today matches characters. Type <em>net amount</em> and a
            ticket titled <em>invoice total</em> is invisible, because the two
            share almost no letters. This service compares <em>meaning</em>{" "}
            instead, so a problem described in a support agent&apos;s own words
            finds the earlier ticket that describes it differently.
          </p>
        </motion.section>

        {/* ---------- Live demo ---------- */}
        <motion.section
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.45, delay: 0.08, ease: easeOut }}
          className="mt-12"
          aria-labelledby="demo-heading"
        >
          <h2
            id="demo-heading"
            className="font-mono text-[10px] uppercase tracking-[0.22em] text-[var(--color-ink-muted)]"
          >
            Try it · no account needed
          </h2>

          {info && !info.enabled && (
            <p className="mt-4 text-sm text-[var(--color-ink-muted)]">
              The demo corpus is not configured on this deployment.
            </p>
          )}

          {info?.enabled && (
            <>
              <div className="card mt-4 p-4 md:p-5">
                <label
                  htmlFor="demo-query"
                  className="block font-mono text-[10px] uppercase tracking-[0.18em] text-[var(--color-ink-muted)]"
                >
                  Describe a problem in your own words
                </label>
                <textarea
                  id="demo-query"
                  ref={inputRef}
                  value={query}
                  rows={2}
                  onChange={(e) => setQuery(e.target.value)}
                  onKeyDown={onKeyDown}
                  placeholder="e.g. the printed bill is coming out misaligned"
                  aria-describedby="demo-hint"
                  className="mt-3 w-full resize-none bg-transparent text-[15px] leading-relaxed text-ink placeholder:text-[var(--color-ink-muted)] focus:outline-none"
                />
                <div className="mt-3 flex flex-wrap items-center justify-between gap-3 border-t border-[var(--color-border-soft)] pt-3">
                  <p
                    id="demo-hint"
                    className="font-mono text-[10px] text-[var(--color-ink-muted)]"
                  >
                    Enter to search · Shift+Enter for a new line · Esc to clear
                    · ↓ to step through results
                  </p>
                  <button
                    type="button"
                    onClick={() => void run(query)}
                    disabled={busy || !query.trim()}
                    className="btn-primary"
                    style={{ padding: "8px 14px" }}
                  >
                    <span>{busy ? "Searching" : "Search"}</span>
                    {busy ? (
                      <Loader2 size={12} strokeWidth={1.75} className="animate-spin" aria-hidden />
                    ) : (
                      <CornerDownLeft size={12} strokeWidth={1.75} aria-hidden />
                    )}
                  </button>
                </div>
              </div>

              {/* Example queries — real buttons, so they are tabbable. */}
              <div className="mt-4">
                <p className="font-mono text-[10px] uppercase tracking-[0.18em] text-[var(--color-ink-muted)]">
                  Or pick one
                </p>
                <ul className="mt-2 flex flex-wrap gap-2">
                  {EXAMPLES.map((ex) => (
                    <li key={ex}>
                      <button
                        type="button"
                        onClick={() => {
                          setQuery(ex);
                          void run(ex);
                        }}
                        className="border border-[var(--color-border)] px-2.5 py-1.5 text-left font-mono text-[11px] text-[var(--color-ink-muted)] transition-colors hover:border-ink hover:text-ink"
                        style={{ borderRadius: 6 }}
                      >
                        {ex}
                      </button>
                    </li>
                  ))}
                </ul>
              </div>

              {/* Politely announce outcomes to assistive tech. */}
              <p className="sr-only" role="status" aria-live="polite">
                {announcement}
              </p>

              {error && (
                <p className="mt-5 text-sm text-[var(--color-danger)]">{error}</p>
              )}

              {result?.below_threshold && (
                <div className="card mt-5 p-4 md:p-5">
                  <div className="flex items-start gap-3">
                    <SearchX
                      size={15}
                      strokeWidth={1.5}
                      className="mt-0.5 shrink-0 text-[var(--color-ink-muted)]"
                      aria-hidden
                    />
                    <div>
                      <p className="text-[15px]">No prior ticket matches this.</p>
                      <p className="mt-1.5 text-sm leading-relaxed text-[var(--color-ink-muted)]">
                        The closest of {result.candidates} candidates scored{" "}
                        <span className="font-mono text-ink">
                          {result.best_similarity?.toFixed(3)}
                        </span>{" "}
                        against a threshold of{" "}
                        <span className="font-mono text-ink">
                          {result.threshold?.toFixed(2)}
                        </span>
                        , so nothing is shown. Refusing on a number is the
                        feature — a ranker with no floor always returns its five
                        best rows, however bad they are.
                      </p>
                    </div>
                  </div>
                </div>
              )}

              {result && !result.below_threshold && result.matches.length > 0 && (
                <div className="mt-5">
                  <p className="font-mono text-[10px] uppercase tracking-[0.18em] text-[var(--color-ink-muted)]">
                    {result.matches.length} match
                    {result.matches.length === 1 ? "" : "es"} ·{" "}
                    {result.duration_ms} ms · threshold{" "}
                    {result.threshold?.toFixed(2)}
                  </p>
                  <ul className="mt-2 space-y-2">
                    {result.matches.map((m, i) => (
                      <li
                        key={`${m.doc_id}-${i}`}
                        ref={(el) => {
                          resultRefs.current[i] = el;
                        }}
                        tabIndex={0}
                        onKeyDown={(e) => onResultKeyDown(e, i)}
                        className="card p-4"
                      >
                        <div className="flex items-baseline justify-between gap-3">
                          <p className="text-[15px] leading-snug">{m.source}</p>
                          <span className="shrink-0 font-mono text-[11px] text-[var(--color-ink-muted)]">
                            {m.similarity.toFixed(3)}
                          </span>
                        </div>
                        <div className="mt-2">
                          <ScoreBar value={m.similarity} />
                        </div>
                        {m.external_id && (
                          <p className="mt-2 font-mono text-[10px] uppercase tracking-[0.18em] text-[var(--color-ink-muted)]">
                            {m.external_id}
                          </p>
                        )}
                        {snippetBody(m.snippet, m.source) && (
                          <p className="mt-2 text-sm leading-relaxed text-[var(--color-ink-muted)]">
                            {snippetBody(m.snippet, m.source)}
                          </p>
                        )}
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              <p className="mt-4 text-[13px] leading-relaxed text-[var(--color-ink-muted)]">
                This demo searches{" "}
                <span className="text-ink">
                  {info.record_count} fabricated hospital-software tickets
                </span>{" "}
                written for the purpose. No real customer, patient or HODO
                ticket data is in it — this page is public, so nothing
                confidential belongs here. Scores come from a{" "}
                {info.embedding_dimensions}-dimension model that runs on this
                server; no third party is called and no text leaves the box.
              </p>
            </>
          )}
        </motion.section>

        {/* ---------- Measured ---------- */}
        <section className="mt-16" aria-labelledby="measured-heading">
          <h2
            id="measured-heading"
            className="font-mono text-[10px] uppercase tracking-[0.22em] text-[var(--color-ink-muted)]"
          >
            Measured, not claimed
          </h2>
          <p className="mt-4 max-w-2xl text-[15px] leading-relaxed text-[var(--color-ink-muted)]">
            124 cases from a real ticket history, scored against ground truth.
            &ldquo;Top 1&rdquo; is how often the right prior ticket was the
            first result.
          </p>
          <div className="mt-5 overflow-x-auto">
            <table className="w-full min-w-[34rem] border-collapse text-left text-sm">
              <caption className="sr-only">
                Retrieval accuracy by ranking method
              </caption>
              <thead>
                <tr className="border-b border-[var(--color-border)]">
                  <th scope="col" className="py-2 pr-4 font-mono text-[10px] uppercase tracking-[0.18em] text-[var(--color-ink-muted)]">
                    Ranking method
                  </th>
                  <th scope="col" className="py-2 pr-4 font-mono text-[10px] uppercase tracking-[0.18em] text-[var(--color-ink-muted)]">
                    Top 1
                  </th>
                  <th scope="col" className="py-2 pr-4 font-mono text-[10px] uppercase tracking-[0.18em] text-[var(--color-ink-muted)]">
                    Top 5
                  </th>
                  <th scope="col" className="py-2 font-mono text-[10px] uppercase tracking-[0.18em] text-[var(--color-ink-muted)]">
                    Median
                  </th>
                </tr>
              </thead>
              <tbody>
                {MEASURED.map((row) => (
                  <tr
                    key={row.ranker}
                    className="border-b border-[var(--color-border-soft)]"
                  >
                    <td className="py-3 pr-4">
                      <span className={row.strong ? "text-ink" : ""}>
                        {row.ranker}
                      </span>
                      <span className="mt-0.5 block text-[12px] text-[var(--color-ink-muted)]">
                        {row.note}
                      </span>
                    </td>
                    <td className="py-3 pr-4 font-mono text-[13px]">{row.r1}</td>
                    <td className="py-3 pr-4 font-mono text-[13px]">{row.r5}</td>
                    <td className="py-3 font-mono text-[13px] text-[var(--color-ink-muted)]">
                      {row.ms} ms
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="mt-4 max-w-2xl text-[13px] leading-relaxed text-[var(--color-ink-muted)]">
            The middle row is the interesting one. Its query <em>contains</em>{" "}
            the target&apos;s exact title, and keyword matching still falls to
            66% — because a long description swamps the title inside it. A
            character metric gets <em>worse</em> as you give it more context; a
            meaning-based one gets better. With the title withheld entirely, so
            only a description in the user&apos;s own words remains, the gap is{" "}
            <span className="text-ink font-mono">90.1%</span> against{" "}
            <span className="font-mono">60.4%</span>.
          </p>
        </section>

        {/* ---------- How it plugs in ---------- */}
        <section className="mt-16" aria-labelledby="integration-heading">
          <h2
            id="integration-heading"
            className="font-mono text-[10px] uppercase tracking-[0.22em] text-[var(--color-ink-muted)]"
          >
            How it plugs into an existing system
          </h2>
          <p className="mt-4 max-w-2xl text-[15px] leading-relaxed text-[var(--color-ink-muted)]">
            It is a ranking service, not an application. It returns record ids
            and scores; the calling system re-reads those rows from its own
            database and applies its own permissions before showing anything.
          </p>
          <pre className="card mt-5 overflow-x-auto p-4 font-mono text-[11px] leading-relaxed text-[var(--color-ink-muted)]">
{`new-ticket form
   │
   ├─▶  this service          ranks the history   ──▶  ids + scores
   │
   └─▶  the host application  re-reads those ids through its own
                              permission filter, and renders them`}
          </pre>
          <div className="mt-6 grid gap-4 md:grid-cols-3">
            {[
              {
                Icon: ShieldCheck,
                title: "Ranking cannot widen access",
                body:
                  "Every field shown is re-read by the host system under its existing visibility rules. A score can never reveal a record the viewer was not already allowed to see.",
              },
              {
                Icon: Zap,
                title: "It cannot fail a request",
                body:
                  "Unconfigured, slow or down, the caller gets no opinion and falls back to the search it has today. The worst case is current behaviour.",
              },
              {
                Icon: SearchX,
                title: "It abstains on a number",
                body:
                  "Below the threshold it returns nothing and says what the best score was — so the host can show 'no prior match' honestly instead of five weak rows.",
              },
            ].map(({ Icon, title, body }) => (
              <div key={title} className="card p-4">
                <Icon
                  size={15}
                  strokeWidth={1.5}
                  className="text-[var(--color-ink-muted)]"
                  aria-hidden
                />
                <h3 className="mt-3 text-[14px] leading-snug">{title}</h3>
                <p className="mt-2 text-[13px] leading-relaxed text-[var(--color-ink-muted)]">
                  {body}
                </p>
              </div>
            ))}
          </div>
        </section>

        {/* ---------- Honest limits ---------- */}
        <section className="mt-16" aria-labelledby="limits-heading">
          <h2
            id="limits-heading"
            className="font-mono text-[10px] uppercase tracking-[0.22em] text-[var(--color-ink-muted)]"
          >
            What it does not do
          </h2>
          <ul className="mt-4 max-w-2xl space-y-3 text-[15px] leading-relaxed text-[var(--color-ink-muted)]">
            <li>
              <span className="text-ink">It does not write an answer.</span>{" "}
              The feature described above makes no call to any language model.
              It points at prior records; a person still reads them.
            </li>
            <li>
              <span className="text-ink">
                It cannot surface a fix nobody wrote down.
              </span>{" "}
              Retrieval is bounded by what is recorded. A ticket closed with the
              single word &ldquo;solved&rdquo; has no answer in it to find —
              which is an argument for capturing one line at close time, not
              against ranking.
            </li>
            <li>
              <span className="text-ink">It is not a chat assistant.</span>{" "}
              Where a person is already driving the work, an assistant that can
              read the source is the better tool. This earns its place where the
              caller is code and the cost per query has to be bounded.
            </li>
          </ul>
        </section>

        <footer className="mt-16 border-t border-[var(--color-border)] pt-6">
          <p className="font-mono text-[11px] text-[var(--color-ink-muted)]">
            Retrieval evaluation and integration notes are kept with the
            project. Sign in for document upload and the assistant interface.
          </p>
          <div className="mt-4 flex flex-wrap gap-4">
            <Link to="/login" className="btn-ghost">
              Sign in
            </Link>
            <Link to="/privacy" className="btn-ghost">
              Privacy
            </Link>
            <Link to="/terms" className="btn-ghost">
              Terms
            </Link>
          </div>
        </footer>
      </main>
    </div>
  );
}
