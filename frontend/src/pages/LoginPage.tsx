import { useState, type FormEvent } from "react";
import { Link, Navigate, useNavigate } from "react-router-dom";
import { Loader2 } from "lucide-react";
import { AuthShell } from "../components/AuthShell";
import { useAuth } from "../lib/auth";

export function LoginPage() {
  const { token, login } = useAuth();
  const navigate = useNavigate();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  if (token) return <Navigate to="/" replace />;

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (isSubmitting) return;
    setError(null);
    setIsSubmitting(true);
    try {
      await login(email.trim(), password);
      navigate("/", { replace: true });
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Login failed";
      setError(msg === "LOGIN_BAD_CREDENTIALS" ? "Wrong email or password." : msg);
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <AuthShell title="Sign in" subtitle="Continue to your document vault.">
      <form onSubmit={handleSubmit} className="flex flex-col gap-5">
        <Field
          label="Email"
          type="email"
          autoComplete="email"
          value={email}
          onChange={setEmail}
        />
        <Field
          label="Password"
          type="password"
          autoComplete="current-password"
          value={password}
          onChange={setPassword}
          minLength={8}
        />

        {error && (
          <p
            className="font-mono text-[11px] uppercase tracking-wide text-[var(--color-danger)]"
            role="alert"
          >
            {error}
          </p>
        )}

        <button
          type="submit"
          disabled={isSubmitting}
          className="btn-primary mt-2 justify-between"
        >
          {isSubmitting ? (
            <>
              <Loader2 size={12} strokeWidth={1.5} className="animate-spin" />
              <span>Signing in…</span>
            </>
          ) : (
            <>
              <span>Sign in</span>
              <span aria-hidden>→</span>
            </>
          )}
        </button>

        <p className="mt-5 text-center">
          <Link
            to="/forgot-password"
            className="font-serif text-sm text-ink underline underline-offset-4 decoration-[var(--color-border)] hover:decoration-[var(--color-ink)]"
          >
            Forgot password?
          </Link>
        </p>

        <p className="mt-3 font-serif text-sm text-[var(--color-ink-muted)] text-center">
          No account?{" "}
          <Link
            to="/register"
            className="text-ink underline underline-offset-4 decoration-[var(--color-border)] hover:decoration-[var(--color-ink)]"
          >
            Create one
          </Link>
          .
        </p>
      </form>
    </AuthShell>
  );
}

interface FieldProps {
  label: string;
  type: string;
  autoComplete?: string;
  value: string;
  onChange: (v: string) => void;
  minLength?: number;
}

function Field({
  label,
  type,
  autoComplete,
  value,
  onChange,
  minLength,
}: FieldProps) {
  return (
    <label className="block">
      <span className="font-mono text-[10px] tracking-widest uppercase text-[var(--color-ink-muted)]">
        {label}
      </span>
      <input
        type={type}
        required
        autoComplete={autoComplete}
        minLength={minLength}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="mt-2 w-full bg-transparent border-0 border-b border-[var(--color-border)] pb-2 text-base outline-none focus:border-ink transition-colors text-ink"
      />
    </label>
  );
}
