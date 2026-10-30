import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";
import { Link } from "react-router-dom";
import {
  ArrowLeft,
  CornerDownLeft,
  Keyboard,
  Loader2,
  Moon,
  Search as SearchIcon,
  SearchX,
  Sun,
} from "lucide-react";
import { Combobox, type ComboboxOption } from "../components/Combobox";
import { useCollections, useSearchMutation } from "../lib/queries";
import { useAuth } from "../lib/auth";
import { useHotkeys, isMac } from "../hooks/useHotkeys";
import { useTheme } from "../hooks/useTheme";
import type { SearchMatch, SearchResult } from "../lib/api";

const LIMITS = [5, 10, 15, 20, 25];

/** Portion of the viewport the query box may grow to before it scrolls. */
const MAX_QUERY_VH = 0.4;

/**
 * Records are indexed with a provenance line the ingest script builds as
 * `project · title · person · date`. Split it back apart so the columns can be
 * read at a glance, and fall back to the raw string whenever the shape differs
 * — a corpus whose titles happen to contain the separator must still render.
 */
function splitSource(source: string | null): {
  project: string | null;
  title: string;
  person: string | null;
  date: string | null;
} {
  const raw = (source ?? "").trim();
  if (!raw) return { project: null, title: "(untitled record)", person: null, date: null };
  const parts = raw.split("·").map((p) => p.trim());
  if (parts.length === 4) {
    return { project: parts[0], title: parts[1], person: parts[2], date: parts[3] };
  }
  return { project: null, title: raw, person: null, date: null };
}

/**
 * Colour a score by where it sits relative to the floor that admitted it.
 * Same three bands as the terminal tester, so a number means the same thing
 * in both places.
 */
function scoreTone(similarity: number, threshold: number | null): string {
  if (threshold === null) return "text-ink";
  if (similarity >= threshold + 0.05) return "text-[var(--color-accent)]";
  if (similarity >= threshold) return "text-ink";
  return "text-[var(--color-ink-muted)]";
}

export function SearchPage() {
  const { user } = useAuth();
  const { theme, toggle: toggleTheme } = useTheme();
  const { data: collections = [], isLoading: collectionsLoading } = useCollections();
  const searchMut = useSearchMutation();

  const [collection, setCollection] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [limit, setLimit] = useState(5);
  const [includeNearMisses, setIncludeNearMisses] = useState(false);
  const [showShortcuts, setShowShortcuts] = useState(false);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [result, setResult] = useState<SearchResult | null>(null);
  const [ranQuery, setRanQuery] = useState("");
  const [error, setError] = useState<string | null>(null);

  const queryRef = useRef<HTMLTextAreaElement>(null);
  const resultsRef = useRef<HTMLOListElement>(null);

  const metaLabel = isMac() ? "⌘" : "Ctrl";

  // Default to the largest collection — on this deployment that is the real
  // corpus, and landing on the fabricated demo one would be misleading.
  useEffect(() => {
    if (collection || collections.length === 0) return;
    const biggest = [...collections].sort(
      (a, b) => b.document_count - a.document_count
    )[0];
    setCollection(biggest.slug);
  }, [collections, collection]);

  const activeCollection = useMemo(
    () => collections.find((c) => c.slug === collection) ?? null,
    [collections, collection]
  );

  const options: ComboboxOption[] = useMemo(
    () =>
      collections.map((c) => ({
        value: c.slug,
        label: c.name,
        hint: `${c.slug} · ${c.document_count.toLocaleString()} records · floor ${c.min_similarity}`,
      })),
    [collections]
  );

  const limitOptions: ComboboxOption[] = useMemo(
    () => LIMITS.map((n) => ({ value: String(n), label: `${n} results` })),
    []
  );

  // Auto-grow the query box up to 40% of the viewport, then let it scroll.
  useLayoutEffect(() => {
    const el = queryRef.current;
    if (!el) return;
    el.style.height = "auto";
    const max = Math.round(window.innerHeight * MAX_QUERY_VH);
    el.style.height = `${Math.min(el.scrollHeight, max)}px`;
    el.style.overflowY = el.scrollHeight > max ? "auto" : "hidden";
  }, [query]);

  const runSearch = useCallback(
    (overrides?: { nearMisses?: boolean }) => {
      const q = query.trim();
      if (!q || !collection) return;
      const near = overrides?.nearMisses ?? includeNearMisses;
      setError(null);
      setExpanded(new Set());
      setRanQuery(q);
      searchMut.mutate(
        {
          query: q,
          collection,
          limit,
          // 0 disables the floor, which is how a near-miss view is produced:
          // the same ranking, with nothing filtered out.
          min_similarity: near ? 0 : null,
          // One hit per upstream task. A task collects a work-log line per
          // engineer per day, so without this three consecutive days of one
          // engagement routinely take three of five slots — and the slots
          // they take are the other customers who hit the same problem,
          // which is the only reason this page is worth opening. Measured
          // over the 146 queries already logged: 26.8% of returned slots
          // were a repeat, and collapsing them lifted distinct customers in
          // the top five from 3.43 to 3.93.
          dedupe_by_group: true,
        },
        {
          onSuccess: (data) => setResult(data),
          onError: (err) => {
            setResult(null);
            setError(err.message || "Search failed");
          },
        }
      );
    },
    [query, collection, limit, includeNearMisses, searchMut]
  );

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    runSearch();
  };

  const onQueryKeyDown = (e: ReactKeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      runSearch();
      return;
    }
    if (e.key === "Escape" && query) {
      e.preventDefault();
      setQuery("");
    }
  };

  /** Roving arrow navigation between result rows. */
  const onResultsKeyDown = (e: ReactKeyboardEvent<HTMLOListElement>) => {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp" && e.key !== "Escape") return;
    if (e.key === "Escape") {
      e.preventDefault();
      queryRef.current?.focus();
      return;
    }
    const rows = Array.from(
      resultsRef.current?.querySelectorAll<HTMLButtonElement>(
        "button[data-result-row]"
      ) ?? []
    );
    if (rows.length === 0) return;
    const here = rows.findIndex((r) => r === document.activeElement);
    e.preventDefault();
    if (here === -1) {
      rows[0].focus();
      return;
    }
    const next = e.key === "ArrowDown" ? here + 1 : here - 1;
    if (next < 0) {
      queryRef.current?.focus();
      return;
    }
    rows[Math.min(next, rows.length - 1)].focus();
  };

  const hotkeys = useMemo(
    () => [
      {
        key: "/",
        allowInInput: false,
        handler: (e: KeyboardEvent) => {
          e.preventDefault();
          queryRef.current?.focus();
        },
      },
      {
        key: "Enter",
        meta: true,
        handler: (e: KeyboardEvent) => {
          e.preventDefault();
          runSearch();
        },
      },
      {
        key: "?",
        shift: true,
        allowInInput: false,
        handler: () => setShowShortcuts((s) => !s),
      },
      {
        key: "?",
        allowInInput: false,
        handler: () => setShowShortcuts((s) => !s),
      },
    ],
    [runSearch]
  );
  useHotkeys(hotkeys);

  const toggleExpanded = (key: string) =>
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });

  const matches = result?.matches ?? [];
  const abstained = !!result && matches.length === 0;
  const busy = searchMut.isPending;

  /** One sentence describing the outcome, for sighted users and for AT. */
  const status = (() => {
    if (busy) return "Searching…";
    if (error) return error;
    if (!result) return "";
    if (abstained) {
      const best =
        result.best_similarity === null
          ? "nothing"
          : result.best_similarity.toFixed(3);
      return `No match above the floor. Best of ${result.candidates} candidates scored ${best} against a floor of ${result.threshold}.`;
    }
    // Say what was folded away rather than let it vanish — a reader who
    // counts five rows should know how many records are behind them.
    const folded =
      result.collapsed > 0
        ? ` · ${result.collapsed} repeat${
            result.collapsed === 1 ? "" : "s"
          } of a task already shown, folded in`
        : "";
    return `${matches.length} of ${result.candidates} candidates above floor ${result.threshold}${folded} · ${result.duration_ms} ms`;
  })();

  // The box can be edited after a search, which would otherwise leave rows on
  // screen that answer a question no longer shown. Say which question they are.
  const staleFor =
    result && ranQuery && ranQuery !== query.trim() ? ranQuery : null;

  return (
    <div className="min-h-screen bg-[var(--color-bg)] text-ink">
      <header className="sticky top-0 z-10 backdrop-blur-md border-b border-[var(--color-border)] bg-[color-mix(in_srgb,var(--color-bg)_88%,transparent)] px-6 md:px-10 py-5 flex items-center justify-between gap-4">
        <div className="flex items-center gap-3 min-w-0">
          <Link
            to="/"
            aria-label="Back to app"
            className="inline-flex items-center justify-center size-7 -ml-1 text-[var(--color-ink-muted)] hover:text-ink border border-transparent hover:border-[var(--color-border)] transition-colors"
            style={{ borderRadius: 6 }}
          >
            <ArrowLeft size={15} strokeWidth={1.5} />
          </Link>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="size-1 bg-ink shrink-0" aria-hidden />
              <p className="font-mono text-[10px] uppercase tracking-[0.22em] text-[var(--color-ink-muted)]">
                Retrieval only · no answer generated
              </p>
            </div>
            <h1 className="mt-1 font-serif text-xl leading-tight truncate">
              Prior work search
            </h1>
          </div>
        </div>
        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={() => setShowShortcuts((s) => !s)}
            aria-expanded={showShortcuts}
            aria-controls="shortcut-sheet"
            title="Keyboard shortcuts (?)"
            className="btn-ghost inline-flex items-center gap-1.5 px-2.5 py-1.5 border border-[var(--color-border)] hover:border-ink transition-colors"
            style={{ borderRadius: 2 }}
          >
            <Keyboard size={13} strokeWidth={1.5} />
            <span className="hidden sm:inline">Shortcuts</span>
          </button>
          <button
            type="button"
            onClick={toggleTheme}
            aria-label={
              theme === "dark" ? "Switch to light theme" : "Switch to dark theme"
            }
            className="p-1.5 ml-1 text-[var(--color-ink-muted)] hover:text-ink transition-colors"
          >
            {theme === "dark" ? (
              <Sun size={15} strokeWidth={1.5} />
            ) : (
              <Moon size={15} strokeWidth={1.5} />
            )}
          </button>
        </div>
      </header>

      <main className="px-6 md:px-10 py-8 max-w-4xl mx-auto">
        {showShortcuts && (
          <div
            id="shortcut-sheet"
            className="card mb-6 p-4 grid gap-2 sm:grid-cols-2"
          >
            {[
              ["/", "focus the question box"],
              ["Enter", "search"],
              ["Shift + Enter", "newline inside the question"],
              [`${metaLabel} + Enter`, "search from anywhere"],
              ["↓ / ↑", "move between results"],
              ["Enter / Space", "expand the highlighted record"],
              ["Esc", "clear the box · leave the result list"],
              ["?", "show or hide this panel"],
            ].map(([k, what]) => (
              <div key={k} className="flex items-baseline gap-3">
                <kbd
                  className="font-mono text-[10px] px-1.5 py-0.5 border border-[var(--color-border)] text-ink shrink-0"
                  style={{ borderRadius: 2 }}
                >
                  {k}
                </kbd>
                <span className="font-serif text-xs text-[var(--color-ink-muted)]">
                  {what}
                </span>
              </div>
            ))}
          </div>
        )}

        <form onSubmit={onSubmit} className="grid gap-4">
          <div className="grid gap-4 sm:grid-cols-[1fr_auto] sm:items-start">
            <Combobox
              label="Corpus"
              options={options}
              value={collection}
              onChange={(v) => {
                setCollection(v);
                setResult(null);
                setError(null);
              }}
              disabled={collectionsLoading || options.length === 0}
              placeholder={
                collectionsLoading ? "loading…" : "Type to filter corpora…"
              }
              help={
                activeCollection
                  ? `${activeCollection.document_count.toLocaleString()} records · ${activeCollection.chunk_count.toLocaleString()} chunks · abstain floor ${activeCollection.min_similarity}`
                  : undefined
              }
            />
            <div className="sm:w-44">
              <Combobox
                label="Show"
                options={limitOptions}
                value={String(limit)}
                onChange={(v) => setLimit(Number(v))}
                placeholder="Type a number…"
              />
            </div>
          </div>

          <div>
            <label
              htmlFor="query"
              className="block font-mono text-[10px] uppercase tracking-[0.18em] text-[var(--color-ink-muted)] mb-1.5"
            >
              Describe the problem in your own words
            </label>
            <textarea
              id="query"
              ref={queryRef}
              rows={2}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={onQueryKeyDown}
              placeholder="analyser results are not reaching the lab software"
              aria-describedby="query-help"
              className="w-full resize-none bg-[var(--color-bg)] border border-[var(--color-border)] focus:border-ink px-3 py-2.5 font-serif text-sm leading-relaxed text-ink placeholder:text-[var(--color-ink-muted)] scrollbar-thin transition-colors"
              style={{ borderRadius: 2 }}
            />
            <p
              id="query-help"
              className="mt-1.5 font-mono text-[10px] text-[var(--color-ink-muted)]"
            >
              Enter searches · Shift+Enter adds a line · matches meaning, so it
              finds records that share no words with what you typed · at most
              one result per source record
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <button
              type="submit"
              disabled={busy || !query.trim() || !collection}
              className="btn-primary"
            >
              {busy ? (
                <Loader2 size={13} strokeWidth={1.5} className="animate-spin" aria-hidden />
              ) : (
                <SearchIcon size={13} strokeWidth={1.5} aria-hidden />
              )}
              <span>{busy ? "Searching…" : "Search"}</span>
            </button>

            <label className="inline-flex items-center gap-2 font-mono text-[11px] text-[var(--color-ink-muted)] cursor-pointer">
              <input
                type="checkbox"
                checked={includeNearMisses}
                onChange={(e) => setIncludeNearMisses(e.target.checked)}
                className="size-3.5 accent-[var(--color-accent)]"
              />
              <span>
                ignore the floor (show near misses)
              </span>
            </label>
          </div>
        </form>

        {/* Outcome line. Announced politely so a screen-reader user hears the
            count, or the refusal, without moving focus. */}
        <p
          role="status"
          aria-live="polite"
          className="mt-6 font-mono text-[11px] text-[var(--color-ink-muted)] min-h-4"
        >
          {status}
          {staleFor && (
            <span className="text-ink"> · showing results for “{staleFor}”</span>
          )}
        </p>

        {error && (
          <div
            className="card mt-2 p-4 border-[var(--color-danger)]"
            style={{ borderRadius: 2 }}
          >
            <p className="font-mono text-[11px] text-[var(--color-danger)]">
              {error}
            </p>
          </div>
        )}

        {abstained && !error && (
          <div className="card mt-2 p-5">
            <div className="flex items-start gap-3">
              <SearchX
                size={16}
                strokeWidth={1.5}
                className="mt-0.5 shrink-0 text-[var(--color-ink-muted)]"
                aria-hidden
              />
              <div className="min-w-0">
                <p className="font-serif text-sm text-ink">
                  Nothing in this corpus matched — the index is saying it does
                  not know.
                </p>
                <p className="mt-1.5 font-mono text-[11px] text-[var(--color-ink-muted)]">
                  Best of {result?.candidates} candidates scored{" "}
                  <span className="text-ink">
                    {result?.best_similarity === null ||
                    result?.best_similarity === undefined
                      ? "n/a"
                      : result.best_similarity.toFixed(3)}
                  </span>{" "}
                  against a floor of{" "}
                  <span className="text-ink">{result?.threshold}</span>. A
                  refusal is a result: it is recorded as a gap, so what the
                  corpus is missing comes from what people actually asked.
                </p>
                {!includeNearMisses && (
                  <button
                    type="button"
                    onClick={() => {
                      setIncludeNearMisses(true);
                      runSearch({ nearMisses: true });
                    }}
                    className="btn-secondary mt-3"
                  >
                    <span>Show what was near-miss anyway</span>
                  </button>
                )}
              </div>
            </div>
          </div>
        )}

        {matches.length > 0 && (
          <ol
            ref={resultsRef}
            onKeyDown={onResultsKeyDown}
            className="mt-2 grid gap-2"
          >
            {matches.map((m, i) => (
              <ResultRow
                key={m.external_id ?? m.doc_id ?? `row-${i}`}
                match={m}
                rank={i + 1}
                // Colour against the corpus's real floor, never the overridden
                // one: in the near-miss view the returned threshold is 0, and
                // tinting every row "strong" would hide exactly what the view
                // exists to show — that these fell short.
                threshold={
                  includeNearMisses
                    ? activeCollection?.min_similarity ?? null
                    : result?.threshold ?? null
                }
                expanded={expanded.has(m.external_id ?? m.doc_id ?? `row-${i}`)}
                onToggle={() =>
                  toggleExpanded(m.external_id ?? m.doc_id ?? `row-${i}`)
                }
              />
            ))}
          </ol>
        )}

        {!result && !busy && !error && (
          <div className="card mt-2 p-6 grid-bg">
            <p className="font-serif text-sm text-ink">
              Type a problem above and press{" "}
              <kbd
                className="font-mono text-[10px] px-1.5 py-0.5 border border-[var(--color-border)]"
                style={{ borderRadius: 2 }}
              >
                Enter
              </kbd>
              .
            </p>
            <p className="mt-2 font-serif text-xs text-[var(--color-ink-muted)] max-w-xl leading-relaxed">
              This ranks work that has already been done against what you
              describe. It tells you <em>who</em> hit the problem before and
              where — it does not tell you what fixed it, because the stored
              lines usually record what was touched rather than the fix. No
              answer is generated and nothing indexed leaves this box.
            </p>
          </div>
        )}

        <footer className="mt-10 pt-5 border-t border-[var(--color-border-soft)] flex flex-wrap items-center justify-between gap-2">
          <p className="font-mono text-[10px] text-[var(--color-ink-muted)]">
            {user?.email ? `signed in as ${user.email}` : "signed in"} · every
            query is logged with its score
          </p>
          <p className="font-mono text-[10px] text-[var(--color-ink-muted)]">
            Drafted by{" "}
            <a
              href="https://imagine.fadafad.com"
              className="underline hover:text-ink transition-colors"
            >
              Imagine.fadafad.com
            </a>
          </p>
        </footer>
      </main>
    </div>
  );
}

function ResultRow({
  match,
  rank,
  threshold,
  expanded,
  onToggle,
}: {
  match: SearchMatch;
  rank: number;
  threshold: number | null;
  expanded: boolean;
  onToggle: () => void;
}) {
  const { project, title, person, date } = splitSource(match.source);
  const tone = scoreTone(match.similarity, threshold);
  // Siblings on the same task were folded into this row instead of taking
  // their own slots. Say so — a suppressed record the reader cannot see is
  // worse than a crowded list, because they cannot tell it happened.
  const siblings = (match.group_size ?? 1) - 1;

  return (
    <li>
      <button
        type="button"
        data-result-row
        onClick={onToggle}
        aria-expanded={expanded}
        className="w-full text-left card p-4 hover:border-ink transition-colors"
      >
        <div className="flex items-baseline gap-3">
          <span
            className="font-mono text-[10px] text-[var(--color-ink-muted)] w-4 shrink-0 tabular-nums"
            aria-hidden
          >
            {rank}
          </span>
          <span
            className={`font-mono text-xs shrink-0 tabular-nums ${tone}`}
            aria-label={`similarity ${match.similarity.toFixed(3)}`}
          >
            {match.similarity.toFixed(3)}
          </span>
          <span className="min-w-0 flex-1">
            <span className="block font-serif text-sm text-ink">{title}</span>
            <span className="block mt-1 font-mono text-[10px] text-[var(--color-ink-muted)] truncate">
              {[project, person, date].filter(Boolean).join(" · ")}
              {siblings > 0 && (
                // The separator is part of the text, not a margin: read aloud,
                // "2025-04-08 + 3 more" must not run together as one token.
                <span className="text-ink">
                  {" · + "}
                  {siblings} more entr{siblings === 1 ? "y" : "ies"} on this
                  task
                </span>
              )}
            </span>
          </span>
          <CornerDownLeft
            size={12}
            strokeWidth={1.5}
            className={`shrink-0 mt-1 text-[var(--color-ink-muted)] ${
              expanded ? "rotate-180" : ""
            }`}
            aria-hidden
          />
        </div>

        {expanded && (
          <div className="mt-3 pt-3 border-t border-[var(--color-border-soft)]">
            <p className="font-serif text-xs leading-relaxed text-ink whitespace-pre-wrap">
              {match.snippet?.trim() || "(no text stored for this record)"}
            </p>
            {match.external_id && (
              <p className="mt-2 font-mono text-[10px] text-[var(--color-ink-muted)] break-all">
                {match.external_id}
              </p>
            )}
          </div>
        )}
      </button>
    </li>
  );
}
