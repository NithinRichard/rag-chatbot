import { useId, useState } from "react";
import { Eye, EyeOff } from "lucide-react";

interface AuthFieldProps {
  label: string;
  type: "email" | "password" | "text";
  value: string;
  onChange: (v: string) => void;
  autoComplete?: string;
  minLength?: number;
  placeholder?: string;
  required?: boolean;
  hint?: string;
}

/**
 * Shared form field for auth + settings flows.
 *
 * Visuals:
 *  - Mono micro-label sits above the input
 *  - Underline focus rule animates from --color-border to --color-ink
 *  - Password fields get a built-in show/hide toggle
 */
export function AuthField({
  label,
  type,
  value,
  onChange,
  autoComplete,
  minLength,
  placeholder,
  required = true,
  hint,
}: AuthFieldProps) {
  const id = useId();
  const [revealed, setRevealed] = useState(false);

  const isPassword = type === "password";
  const inputType = isPassword && revealed ? "text" : type;

  return (
    <label htmlFor={id} className="block group">
      <span className="font-mono text-[10px] tracking-[0.22em] uppercase text-[var(--color-ink-muted)] group-focus-within:text-ink transition-colors">
        {label}
      </span>

      <div className="relative mt-2">
        <input
          id={id}
          type={inputType}
          required={required}
          autoComplete={autoComplete}
          minLength={minLength}
          placeholder={placeholder}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          className={[
            "w-full bg-transparent border-0 border-b border-[var(--color-border)] pb-2",
            "text-base outline-none text-ink",
            "focus:border-ink transition-colors",
            isPassword ? "pr-9" : "",
          ].join(" ")}
        />
        {/* Animated underline accent that grows on focus */}
        <span
          aria-hidden
          className="pointer-events-none absolute left-0 -bottom-px h-px bg-ink origin-left scale-x-0 group-focus-within:scale-x-100 transition-transform duration-300 ease-out"
          style={{ width: "100%" }}
        />

        {isPassword && (
          <button
            type="button"
            onClick={() => setRevealed((v) => !v)}
            aria-label={revealed ? "Hide password" : "Show password"}
            aria-pressed={revealed}
            className="absolute right-0 bottom-2 text-[var(--color-ink-muted)] hover:text-ink transition-colors"
          >
            {revealed ? (
              <EyeOff size={14} strokeWidth={1.5} />
            ) : (
              <Eye size={14} strokeWidth={1.5} />
            )}
          </button>
        )}
      </div>

      {hint && (
        <span className="mt-1.5 block font-mono text-[10px] tracking-[0.18em] uppercase text-[var(--color-ink-muted)]">
          {hint}
        </span>
      )}
    </label>
  );
}
