import { useState, type FormEvent } from "react";
import { Link, Navigate, useNavigate } from "react-router-dom";
import { AlertCircle, Loader2 } from "lucide-react";
import { motion } from "framer-motion";
import { AuthShell } from "../components/AuthShell";
import { AuthField } from "../components/AuthField";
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
      <form onSubmit={handleSubmit} className="flex flex-col gap-5" noValidate>
        <AuthField
          label="Email"
          type="email"
          autoComplete="email"
          value={email}
          onChange={setEmail}
          placeholder="you@team.com"
        />
        <AuthField
          label="Password"
          type="password"
          autoComplete="current-password"
          value={password}
          onChange={setPassword}
          minLength={8}
        />

        {error && (
          <motion.div
            initial={{ opacity: 0, y: -4 }}
            animate={{ opacity: 1, y: 0 }}
            role="alert"
            className="flex items-start gap-2 border border-[color-mix(in_srgb,var(--color-danger)_40%,transparent)] bg-[color-mix(in_srgb,var(--color-danger)_8%,transparent)] px-3 py-2.5"
            style={{ borderRadius: 6 }}
          >
            <AlertCircle
              size={13}
              strokeWidth={1.5}
              className="mt-0.5 shrink-0 text-[var(--color-danger)]"
              aria-hidden
            />
            <p className="font-mono text-[11px] uppercase tracking-[0.18em] text-[var(--color-danger)] leading-snug">
              {error}
            </p>
          </motion.div>
        )}

        <motion.button
          type="submit"
          disabled={isSubmitting}
          whileHover={isSubmitting ? undefined : { y: -1 }}
          whileTap={isSubmitting ? undefined : { scale: 0.98 }}
          className="btn-primary mt-2 justify-between w-full"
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
        </motion.button>

        <div className="mt-4 flex items-center gap-3 text-[var(--color-ink-muted)]">
          <span aria-hidden className="h-px flex-1 bg-[var(--color-border)]" />
          <span className="font-mono text-[10px] tracking-[0.22em] uppercase">
            or
          </span>
          <span aria-hidden className="h-px flex-1 bg-[var(--color-border)]" />
        </div>

        <p className="text-center">
          <Link
            to="/forgot-password"
            className="font-serif text-sm text-ink underline underline-offset-4 decoration-[var(--color-border)] hover:decoration-[var(--color-ink)] transition-colors"
          >
            Forgot password?
          </Link>
        </p>

        <p className="font-serif text-sm text-[var(--color-ink-muted)] text-center">
          No account?{" "}
          <Link
            to="/register"
            className="text-ink underline underline-offset-4 decoration-[var(--color-border)] hover:decoration-[var(--color-ink)] transition-colors"
          >
            Create one
          </Link>
          .
        </p>
      </form>
    </AuthShell>
  );
}
