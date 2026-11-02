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
  Check,
  CornerDownLeft,
  Keyboard,
  Loader2,
  Moon,
  Search as SearchIcon,
  SearchX,
  Sun,
  ThumbsDown,
  ThumbsUp,
  Trash2,
  UserPlus,
  Users,
} from "lucide-react";
import { Combobox, type ComboboxOption } from "../components/Combobox";
import {
  useAddMemberMutation,
  useCollectionMembers,
  useCollections,
  useFeedbackMutation,
  useRemoveMemberMutation,
  useSearchMutation,
} from "../lib/queries";
import { useAuth } from "../lib/auth";
import { useHotkeys, isMac } from "../hooks/useHotkeys";
import { useTheme } from "../hooks/useTheme";
import type { CollectionOut, SearchMatch, SearchResult } from "../lib/api";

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
  // One hit per customer site. Default ON for the same reason `dedupe_by_group`
  // is: this page's question is "has anyone else hit this", and on the ticket
  // corpus one hospital holds 32% of the records, so without the cap it
  // routinely answers with that hospital four times. Measured over 15 queries,
  // the cap lifts distinct named sites in the top five by ~10% on tickets and
  // ~9% on the work-log corpus, costs 0.0015 of mean similarity, and does not
  // shorten the list. It is a checkbox and not a hidden default because the
  // trade — a little score for a lot of spread — is the reader's to make.
  const [oneHitPerSite, setOneHitPerSite] = useState(true);
  const [showShortcuts, setShowShortcuts] = useState(false);
  const [showMembers, setShowMembers] = useState(false);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [result, setResult] = useState<SearchResult | null>(null);
  const [ranQuery, setRanQuery] = useState("");
  const [error, setError] = useState<string | null>(null);
  // Verdicts recorded in this session, keyed by the record's external id, and
  // only written once the server has confirmed. Showing a label as recorded
  // optimistically would produce the one failure that matters here — a reader
  // who believes they labelled something and did not.
  const [verdicts, setVerdicts] = useState<
    Record<string, "useful" | "not_useful">
  >({});
  const [verdictPending, setVerdictPending] = useState<string | null>(null);
  const [labelCount, setLabelCount] = useState<number | null>(null);
  const feedbackMut = useFeedbackMutation();

  const queryRef = useRef<HTMLTextAreaElement>(null);
  const resultsRef = useRef<HTMLOListElement>(null);
  const accessBtnRef = useRef<HTMLButtonElement>(null);

  /** Close the access panel and put focus back where it came from. */
  const closeMembers = useCallback(() => {
    setShowMembers(false);
    accessBtnRef.current?.focus();
  }, []);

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
        hint:
          `${c.slug} · ${c.document_count.toLocaleString()} records · floor ${c.min_similarity}` +
          // Say which corpora are someone else's. A reader who cannot find the
          // sharing controls should be able to see why.
          (c.role === "member" ? " · shared with you" : ""),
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
      // Verdicts belong to a (question, record) pair, so a new question must
      // not inherit the last one's marks — a row carrying a tick it never
      // earned would stop the reader labelling it.
      setVerdicts({});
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
          // One hit per customer site when asked for. Distinct from the above:
          // those are repeats of one task, these are different tickets that
          // happen to share a hospital — real records, but they answer a
          // question the reader did not ask.
          max_per_site: oneHitPerSite ? 1 : null,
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
    [query, collection, limit, includeNearMisses, oneHitPerSite, searchMut]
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

  const submitVerdict = useCallback(
    (match: SearchMatch, rank: number, verdict: "useful" | "not_useful") => {
      const id = match.external_id;
      // A label has to point at a record the system of record can resolve.
      // Without an external id there is nothing stable to attach it to, so the
      // control is not offered on such rows rather than storing a doc id that
      // a re-index could move.
      if (!id || !collection || !ranQuery) return;
      // Guard in code rather than by disabling the button. Disabling the
      // element that currently has focus makes the browser blur it, which
      // dumped a keyboard user back to the top of the document after every
      // verdict — they then had to Tab all the way back to label the next row.
      if (verdictPending) return;
      setVerdictPending(id);
      feedbackMut.mutate(
        {
          collection,
          query: ranQuery,
          external_id: id,
          similarity: match.similarity,
          verdict,
          threshold: activeCollection?.min_similarity ?? null,
          rank,
          query_id: result?.query_id ?? null,
        },
        {
          onSuccess: (data) => {
            setVerdicts((prev) => ({ ...prev, [id]: verdict }));
            setLabelCount(data.labels_for_collection);
            setVerdictPending(null);
          },
          onError: (err) => {
            setVerdictPending(null);
            setError(err.message || "Could not record that verdict.");
          },
        }
      );
    },
    [collection, ranQuery, activeCollection, result, verdictPending, feedbackMut]
  );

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
    // Counted separately from the repeats above, because they mean different
    // things: a folded repeat added nothing, a capped site held a real record
    // the reader is entitled to know was set aside.
    const capped =
      result.site_collapsed > 0
        ? ` · ${result.site_collapsed} more from site${
            result.site_collapsed === 1 ? "" : "s"
          } already listed, set aside`
        : "";
    return `${matches.length} of ${result.candidates} candidates above floor ${result.threshold}${folded}${capped} · ${result.duration_ms} ms`;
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
          {activeCollection?.role === "owner" && (
            <button
              type="button"
              ref={accessBtnRef}
              onClick={() => setShowMembers((s) => !s)}
              aria-expanded={showMembers}
              aria-controls="access-panel"
              title="Who can read this corpus"
              className="btn-ghost inline-flex items-center gap-1.5 px-2.5 py-1.5 border border-[var(--color-border)] hover:border-ink transition-colors"
              style={{ borderRadius: 2 }}
            >
              <Users size={13} strokeWidth={1.5} />
              <span className="hidden sm:inline">
                Access
                {activeCollection.member_count
                  ? ` · ${activeCollection.member_count}`
                  : ""}
              </span>
            </button>
          )}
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
        {showMembers && activeCollection?.role === "owner" && (
          <AccessPanel
            collection={activeCollection}
            onClose={closeMembers}
          />
        )}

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

            <label className="inline-flex items-center gap-2 font-mono text-[11px] text-[var(--color-ink-muted)] cursor-pointer">
              <input
                type="checkbox"
                checked={oneHitPerSite}
                onChange={(e) => setOneHitPerSite(e.target.checked)}
                aria-describedby="site-cap-help"
                className="size-3.5 accent-[var(--color-accent)]"
              />
              <span>one result per customer</span>
            </label>
            <span id="site-cap-help" className="sr-only">
              Shows at most one ticket per customer site, so a single hospital
              with many tickets cannot fill the list. Records with no site
              recorded are never grouped together and are always shown.
            </span>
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
                verdict={m.external_id ? verdicts[m.external_id] : undefined}
                verdictPending={
                  !!m.external_id && verdictPending === m.external_id
                }
                onVerdict={(v) => submitVerdict(m, i + 1, v)}
              />
            ))}
          </ol>
        )}

        {matches.length > 0 && (
          <p className="mt-3 font-mono text-[10px] text-[var(--color-ink-muted)] leading-relaxed">
            Marking a row useful or not calibrates the abstain floor. It is
            needed because the score alone cannot separate the two: on this
            corpus a hit worth acting on and an irrelevant one both land
            between 0.70 and 0.81.
            {labelCount !== null && (
              <span className="text-ink">
                {" "}
                · {labelCount} verdict{labelCount === 1 ? "" : "s"} recorded for
                this corpus
              </span>
            )}
          </p>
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

/**
 * Who may read this corpus, and the control to add someone.
 *
 * An inline panel rather than a dialog on purpose: this is a list plus a form,
 * it has no decision to confirm, and a modal would trap focus around something
 * the reader may want to keep open while searching.
 *
 * Owner-only — the roster is not shown to members at all, not even its size.
 */
function AccessPanel({
  collection,
  onClose,
}: {
  collection: CollectionOut;
  onClose: () => void;
}) {
  const { data: members = [], isLoading, error } = useCollectionMembers(
    collection.id
  );
  const addMut = useAddMemberMutation(collection.id);
  const removeMut = useRemoveMemberMutation(collection.id);
  const [email, setEmail] = useState("");
  const [notice, setNotice] = useState<string | null>(null);
  const emailRef = useRef<HTMLInputElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);

  // Opening the panel moves focus into it, and Escape returns the reader to
  // the control that opened it. Without both, a keyboard user who opens this
  // has to Tab through the whole header to reach the one field inside.
  useEffect(() => {
    emailRef.current?.focus();
  }, []);

  const onPanelKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (e.key === "Escape") {
      e.preventDefault();
      onClose();
    }
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const addr = email.trim();
    if (!addr) return;
    setNotice(null);
    addMut.mutate(
      { email: addr },
      {
        onSuccess: (m) => {
          setEmail("");
          // The grant exists either way; what differs is whether it can be
          // used today. Saying so is the whole point — this deployment has no
          // outbound mail, so nobody else is going to tell the owner.
          setNotice(
            m.account_status === "active"
              ? `${m.email} can search this corpus now.`
              : m.account_status === "unverified"
                ? `${m.email} has an account but it is not verified, so search will still refuse it. The grant is stored and works the moment the account is verified.`
                : `${m.email} has no account yet. The grant is stored and binds automatically when they register.`
          );
          emailRef.current?.focus();
        },
        onError: (err) => setNotice(err.message || "Could not add that person."),
      }
    );
  };

  const statusLabel = (s: string) =>
    s === "active"
      ? "can search"
      : s === "unverified"
        ? "account not verified — cannot search yet"
        : "no account yet — grant binds on sign-up";

  return (
    <div
      ref={panelRef}
      id="access-panel"
      onKeyDown={onPanelKeyDown}
      className="card mb-6 p-4"
    >
      <div className="flex items-baseline justify-between gap-3">
        <div className="min-w-0">
          <p className="font-mono text-[10px] uppercase tracking-[0.18em] text-[var(--color-ink-muted)]">
            Read access · {collection.slug}
          </p>
          <p className="mt-1.5 font-serif text-xs text-[var(--color-ink-muted)] leading-relaxed max-w-xl">
            People listed here can search this corpus and see each hit's
            provenance. They cannot rename it, move records in or out, mint an
            API key against it, or read the register of what everyone asked.
            Revoking takes effect on their next search.
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="btn-ghost font-mono text-[10px] px-2 py-1 border border-[var(--color-border)] hover:border-ink shrink-0"
          style={{ borderRadius: 2 }}
        >
          close
        </button>
      </div>

      <form onSubmit={submit} className="mt-4 flex flex-wrap items-end gap-2">
        <div className="flex-1 min-w-56">
          <label
            htmlFor="invite-email"
            className="block font-mono text-[10px] uppercase tracking-[0.18em] text-[var(--color-ink-muted)] mb-1.5"
          >
            Grant read access to
          </label>
          <input
            id="invite-email"
            ref={emailRef}
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="engineer@hodo.in"
            className="w-full bg-[var(--color-bg)] border border-[var(--color-border)] focus:border-ink px-3 py-2 font-mono text-xs text-ink placeholder:text-[var(--color-ink-muted)] transition-colors"
            style={{ borderRadius: 2 }}
          />
        </div>
        <button
          type="submit"
          disabled={addMut.isPending || !email.trim()}
          className="btn-secondary"
        >
          {addMut.isPending ? (
            <Loader2 size={13} strokeWidth={1.5} className="animate-spin" aria-hidden />
          ) : (
            <UserPlus size={13} strokeWidth={1.5} aria-hidden />
          )}
          <span>Grant</span>
        </button>
      </form>

      {notice && (
        <p
          role="status"
          aria-live="polite"
          className="mt-2 font-mono text-[10px] text-ink leading-relaxed"
        >
          {notice}
        </p>
      )}

      <div className="mt-4">
        {isLoading && (
          <p className="font-mono text-[10px] text-[var(--color-ink-muted)]">
            loading…
          </p>
        )}
        {error && (
          <p className="font-mono text-[10px] text-[var(--color-danger)]">
            {error.message}
          </p>
        )}
        {!isLoading && !error && members.length === 0 && (
          <p className="font-mono text-[10px] text-[var(--color-ink-muted)]">
            Nobody else can read this corpus yet. You are its owner.
          </p>
        )}
        {members.length > 0 && (
          <ul className="grid gap-1.5">
            {members.map((m) => (
              <li
                key={m.id}
                className="flex items-center gap-3 border border-[var(--color-border-soft)] px-3 py-2"
                style={{ borderRadius: 2 }}
              >
                <span className="min-w-0 flex-1">
                  <span className="block font-mono text-[11px] text-ink truncate">
                    {m.email}
                  </span>
                  <span
                    className={`block font-mono text-[10px] ${
                      m.account_status === "active"
                        ? "text-[var(--color-ink-muted)]"
                        : "text-ink"
                    }`}
                  >
                    {m.permission} · {statusLabel(m.account_status)}
                  </span>
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setNotice(null);
                    removeMut.mutate(
                      { memberId: m.id },
                      {
                        onSuccess: () =>
                          setNotice(`Read access revoked for ${m.email}.`),
                        onError: (err) =>
                          setNotice(err.message || "Could not revoke."),
                      }
                    );
                  }}
                  disabled={removeMut.isPending}
                  aria-label={`Revoke read access for ${m.email}`}
                  className="btn-ghost inline-flex items-center gap-1 px-2 py-1 border border-[var(--color-border)] hover:border-[var(--color-danger)] font-mono text-[10px] shrink-0 disabled:opacity-50"
                  style={{ borderRadius: 2 }}
                >
                  <Trash2 size={11} strokeWidth={1.5} aria-hidden />
                  <span>revoke</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

function ResultRow({
  match,
  rank,
  threshold,
  expanded,
  onToggle,
  verdict,
  verdictPending,
  onVerdict,
}: {
  match: SearchMatch;
  rank: number;
  threshold: number | null;
  expanded: boolean;
  onToggle: () => void;
  verdict?: "useful" | "not_useful";
  verdictPending: boolean;
  onVerdict: (v: "useful" | "not_useful") => void;
}) {
  const { project, title, person, date } = splitSource(match.source);
  const tone = scoreTone(match.similarity, threshold);
  // Siblings on the same task were folded into this row instead of taking
  // their own slots. Say so — a suppressed record the reader cannot see is
  // worse than a crowded list, because they cannot tell it happened.
  const siblings = (match.group_size ?? 1) - 1;
  // Same contract on the other axis: other records from this site that the
  // per-site cap set aside in favour of this one.
  const sameSite = (match.site_size ?? 1) - 1;
  // A label must point at something the system of record can resolve. Without
  // an external id there is nothing stable to attach one to, so the controls
  // are withheld rather than storing a doc id a re-index could move.
  const canLabel = !!match.external_id;

  return (
    <li className="card p-4 hover:border-ink transition-colors">
      {/* The expand control and the verdict controls are siblings, never
          nested: a button inside a button is invalid markup and makes the
          inner one unreachable by keyboard in several browsers. */}
      <button
        type="button"
        data-result-row
        onClick={onToggle}
        aria-expanded={expanded}
        className="w-full text-left"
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
              {sameSite > 0 && (
                <span className="text-ink">
                  {" · + "}
                  {sameSite} more from this site
                </span>
              )}
              {/* `site_size` is set only when the cap was requested, so this
                  says "the cap ran and skipped this row" — without it two rows
                  showing the same project name while "one result per customer"
                  is ticked looks like the cap is broken. It is not: that
                  project is an intake bucket holding many customers, so it is
                  deliberately never collapsed. */}
              {match.site_size !== null && !match.site_key && (
                <span className="text-[var(--color-ink-muted)]">
                  {" · site not recorded — not capped"}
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

      </button>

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

      {canLabel && (
        <div className="mt-3 pt-3 border-t border-[var(--color-border-soft)] flex items-center gap-2">
          <span className="font-mono text-[10px] text-[var(--color-ink-muted)]">
            was this useful?
          </span>
          {(
            [
              ["useful", ThumbsUp, "Mark result as useful"],
              ["not_useful", ThumbsDown, "Mark result as not useful"],
            ] as const
          ).map(([v, Icon, label]) => {
            const chosen = verdict === v;
            return (
              <button
                key={v}
                type="button"
                onClick={() => onVerdict(v)}
                // Not `disabled`: see submitVerdict. A disabled element is
                // blurred by the browser, so disabling the button the reader
                // just pressed would throw their focus to the top of the page.
                aria-busy={verdictPending}
                aria-pressed={chosen}
                aria-label={`${label} — ${title}`}
                className={`inline-flex items-center gap-1 px-2 py-1 border font-mono text-[10px] transition-colors ${
                  verdictPending ? "opacity-60" : ""
                } ${
                  chosen
                    ? "border-ink text-ink"
                    : "border-[var(--color-border)] text-[var(--color-ink-muted)] hover:border-ink hover:text-ink"
                }`}
                style={{ borderRadius: 2 }}
              >
                {verdictPending ? (
                  <Loader2 size={11} strokeWidth={1.5} className="animate-spin" aria-hidden />
                ) : (
                  <Icon size={11} strokeWidth={1.5} aria-hidden />
                )}
                <span>{v === "useful" ? "yes" : "no"}</span>
                {chosen && <Check size={10} strokeWidth={2} aria-hidden />}
              </button>
            );
          })}
          {/* Announced rather than only coloured: a tick that is invisible to
              a screen reader is a verdict the reader cannot confirm landed. */}
          <span role="status" aria-live="polite" className="sr-only">
            {verdict === "useful"
              ? "Recorded as useful"
              : verdict === "not_useful"
                ? "Recorded as not useful"
                : ""}
          </span>
        </div>
      )}
    </li>
  );
}
