import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";
import { Check, ChevronDown } from "lucide-react";

export interface ComboboxOption {
  value: string;
  label: string;
  /** Secondary line, shown muted under the label. */
  hint?: string;
}

interface Props {
  options: ComboboxOption[];
  value: string | null;
  onChange: (value: string) => void;
  /** Visible field label. Also the accessible name. */
  label: string;
  placeholder?: string;
  disabled?: boolean;
  /** Rendered under the field, muted. */
  help?: string;
}

/**
 * Recover just the characters the user typed, given the label the closed field
 * was displaying. Caret at the end is the common case; the other two branches
 * cover a caret parked at the start or somewhere inside.
 */
function stripLabel(raw: string, label: string): string {
  if (!label) return raw;
  if (raw.startsWith(label)) return raw.slice(label.length);
  if (raw.endsWith(label)) return raw.slice(0, -label.length);
  const at = raw.indexOf(label);
  return at === -1 ? raw : raw.slice(0, at) + raw.slice(at + label.length);
}

/**
 * Type-to-filter single-select picker.
 *
 * Every picker in this app uses this rather than a bare `<select>`: the option
 * list grows (collections, projects, engineers), and a native select cannot be
 * filtered by typing more than one character. Keyboard contract:
 *
 *   type        filter the list
 *   ↓ / ↑       move the highlight (wraps)
 *   Home / End  first / last match
 *   Enter       select the highlight
 *   Esc         close and restore the current selection
 *   Tab         close, leaving the selection unchanged
 *
 * The highlight is communicated to screen readers with `aria-activedescendant`
 * so focus never leaves the text field — that is what keeps typing and
 * navigating available at the same time.
 */
export function Combobox({
  options,
  value,
  onChange,
  label,
  placeholder = "Type to filter…",
  disabled = false,
  help,
}: Props) {
  const reactId = useId();
  const inputId = `cb-${reactId}`;
  const listId = `cb-list-${reactId}`;
  const optionId = (i: number) => `cb-opt-${reactId}-${i}`;

  const selected = useMemo(
    () => options.find((o) => o.value === value) ?? null,
    [options, value]
  );

  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState("");
  const [active, setActive] = useState(0);

  const wrapRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLUListElement>(null);

  // While closed the field shows the selection; while open it shows what the
  // user is typing, so the filter text is never fighting the label.
  const shown = open ? draft : selected?.label ?? "";

  const filtered = useMemo(() => {
    const q = draft.trim().toLowerCase();
    if (!open || !q) return options;
    return options.filter(
      (o) =>
        o.label.toLowerCase().includes(q) ||
        (o.hint ?? "").toLowerCase().includes(q) ||
        o.value.toLowerCase().includes(q)
    );
  }, [open, draft, options]);

  const close = useCallback(() => {
    setOpen(false);
    setDraft("");
  }, []);

  const openList = useCallback(() => {
    setOpen(true);
    setDraft("");
    const i = options.findIndex((o) => o.value === value);
    setActive(i >= 0 ? i : 0);
  }, [options, value]);

  const commit = useCallback(
    (opt: ComboboxOption | undefined) => {
      if (!opt) return;
      onChange(opt.value);
      close();
    },
    [onChange, close]
  );

  // Clicking away is a dismiss, not a selection.
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!wrapRef.current?.contains(e.target as Node)) close();
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [open, close]);

  // Keep the highlighted row inside the scroll container.
  useEffect(() => {
    if (!open) return;
    const el = listRef.current?.querySelector<HTMLElement>(
      '[data-active="true"]'
    );
    el?.scrollIntoView({ block: "nearest" });
  }, [open, active, filtered.length]);

  const onKeyDown = (e: ReactKeyboardEvent<HTMLInputElement>) => {
    const count = filtered.length;

    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (!open) {
        openList();
        return;
      }
      if (count === 0) return;
      const dir = e.key === "ArrowDown" ? 1 : -1;
      setActive((i) => (i + dir + count) % count);
      return;
    }

    if (e.key === "Home" && open) {
      e.preventDefault();
      setActive(0);
      return;
    }
    if (e.key === "End" && open) {
      e.preventDefault();
      setActive(Math.max(0, count - 1));
      return;
    }

    if (e.key === "Enter") {
      if (!open) return; // let the surrounding form handle it
      e.preventDefault();
      commit(filtered[active]);
      return;
    }

    if (e.key === "Escape") {
      if (!open) return; // let the page-level Escape handler see it
      // Closing the list is what Escape meant here, so it must not also
      // clear the search box behind us.
      e.preventDefault();
      e.stopPropagation();
      close();
      return;
    }

    if (e.key === "Tab" && open) {
      close();
    }
  };

  return (
    <div className="w-full" ref={wrapRef}>
      <label
        htmlFor={inputId}
        className="block font-mono text-[10px] uppercase tracking-[0.18em] text-[var(--color-ink-muted)] mb-1.5"
      >
        {label}
      </label>

      <div className="relative">
        <input
          id={inputId}
          ref={inputRef}
          type="text"
          role="combobox"
          aria-expanded={open}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={
            open && filtered.length ? optionId(active) : undefined
          }
          autoComplete="off"
          disabled={disabled}
          value={shown}
          placeholder={placeholder}
          onChange={(e) => {
            const raw = e.target.value;
            if (open) {
              setDraft(raw);
              setActive(0);
              return;
            }
            // The field was closed, so it was showing the selected label.
            // Typing there means "start a new filter", not "edit the label" —
            // without this the first keystroke would produce a filter of
            // `<whole label><char>`, which matches nothing.
            setOpen(true);
            setDraft(stripLabel(raw, selected?.label ?? ""));
            setActive(0);
          }}
          onMouseDown={() => {
            if (!disabled && !open) openList();
          }}
          onKeyDown={onKeyDown}
          className="w-full bg-[var(--color-bg)] border border-[var(--color-border)] focus:border-ink px-3 py-2.5 pr-9 font-serif text-sm text-ink placeholder:text-[var(--color-ink-muted)] disabled:opacity-50 transition-colors"
          style={{ borderRadius: 2 }}
        />

        <button
          type="button"
          tabIndex={-1}
          aria-hidden
          disabled={disabled}
          onMouseDown={(e) => {
            // Toggle without stealing focus from the input.
            e.preventDefault();
            if (disabled) return;
            if (open) close();
            else {
              openList();
              inputRef.current?.focus();
            }
          }}
          className="absolute right-0 top-0 h-full px-2.5 grid place-items-center text-[var(--color-ink-muted)]"
        >
          <ChevronDown
            size={14}
            strokeWidth={1.5}
            className={open ? "rotate-180 transition-transform" : "transition-transform"}
          />
        </button>

        {open && (
          <ul
            id={listId}
            ref={listRef}
            role="listbox"
            aria-label={label}
            className="absolute z-20 mt-1 w-full max-h-64 overflow-y-auto scrollbar-thin bg-[var(--color-surface)] border border-ink shadow-lg"
            style={{ borderRadius: 2 }}
          >
            {filtered.length === 0 && (
              <li
                role="option"
                aria-selected={false}
                aria-disabled
                className="px-3 py-2.5 font-mono text-[11px] text-[var(--color-ink-muted)]"
              >
                no match for “{draft.trim()}”
              </li>
            )}
            {filtered.map((o, i) => {
              const isActive = i === active;
              const isSelected = o.value === value;
              return (
                <li
                  key={o.value}
                  id={optionId(i)}
                  role="option"
                  aria-selected={isSelected}
                  data-active={isActive || undefined}
                  onMouseEnter={() => setActive(i)}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    commit(o);
                  }}
                  className={`px-3 py-2 cursor-pointer border-l-2 ${
                    isActive
                      ? "bg-[var(--color-bg-subtle)] border-l-[var(--color-accent)]"
                      : "border-l-transparent"
                  }`}
                >
                  <div className="flex items-start gap-2">
                    <span className="flex-1 min-w-0">
                      <span className="block font-serif text-sm text-ink truncate">
                        {o.label}
                      </span>
                      {o.hint && (
                        <span className="block font-mono text-[10px] text-[var(--color-ink-muted)] truncate mt-0.5">
                          {o.hint}
                        </span>
                      )}
                    </span>
                    {isSelected && (
                      <Check
                        size={13}
                        strokeWidth={2}
                        className="mt-0.5 shrink-0 text-[var(--color-accent)]"
                        aria-hidden
                      />
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {help && (
        <p className="mt-1.5 font-mono text-[10px] text-[var(--color-ink-muted)]">
          {help}
        </p>
      )}
    </div>
  );
}
