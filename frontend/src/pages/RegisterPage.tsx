import { useState, type FormEvent } from "react";
import { Link, Navigate, useNavigate } from "react-router-dom";
import { Loader2 } from "lucide-react";
import { AuthShell } from "../components/AuthShell";
import { useAuth } from "../lib/auth";

export function RegisterPage() {
  const { token, register } = useAuth();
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
      await register(email.trim(), password);
      navigate("/", { replace: true });
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Registration failed";
      setError(
        msg.includes("REGISTER_USER_ALREADY_EXISTS")
          ? "An account with this email already exists."
          : msg
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <AuthShell
      title="Create your vault"
      subtitle="Your documents stay private to your account."
    >
      <form onSubmit={handleSubmit} className="flex flex-col gap-5">
        <Field
          label="Email"
          type="email"
          autoComplete="email"
          value={email}
          onChange={setEmail}
        />
        <Field
          label="Password (min 8 chars)"
          type="password"
          autoComplete="new-password"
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
              <span>Creating account…</span>
            </>
          ) : (
            <>
              <span>Create account</span>
              <span aria-hidden>→</span>
            </>
          )}
        </button>

        <p className="mt-2 font-serif text-sm text-[var(--color-ink-muted)]">
          Already have one?{" "}
          <Link
            to="/login"
            className="text-ink underline underline-offset-4 decoration-[var(--color-border)] hover:decoration-[var(--color-ink)]"
          >
            Sign in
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
