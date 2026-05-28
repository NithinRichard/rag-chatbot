import { useMemo, useState, type FormEvent } from "react";
import { Link, Navigate, useNavigate } from "react-router-dom";
import { AlertCircle, Loader2 } from "lucide-react";
import { motion } from "framer-motion";
import { AuthShell } from "../components/AuthShell";
import { AuthField } from "../components/AuthField";
import { useAuth } from "../lib/auth";

type Strength = "empty" | "weak" | "okay" | "strong";

function scorePassword(pw: string): Strength {
  if (!pw) return "empty";
  let score = 0;
  if (pw.length >= 8) score++;
  if (pw.length >= 12) score++;
  if (/[A-Z]/.test(pw) && /[a-z]/.test(pw)) score++;
  if (/\d/.test(pw)) score++;
  if (/[^A-Za-z0-9]/.test(pw)) score++;
  if (score <= 2) return "weak";
  if (score <= 3) return "okay";
  return "strong";
}

const STRENGTH_META: Record<Strength, { label: string; pct: number; tone: string }> = {
  empty: { label: "—", pct: 0, tone: "var(--color-border)" },
  weak: { label: "Weak", pct: 33, tone: "var(--color-danger)" },
  okay: { label: "Okay", pct: 66, tone: "var(--color-ink-muted)" },
  strong: { label: "Strong", pct: 100, tone: "var(--color-ink)" },
};

export function RegisterPage() {
  const { token, register } = useAuth();
  const navigate = useNavigate();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const strength = useMemo(() => scorePassword(password), [password]);
  const strengthMeta = STRENGTH_META[strength];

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
      <form onSubmit={handleSubmit} className="flex flex-col gap-5" noValidate>
        <AuthField
          label="Email"
          type="email"
          autoComplete="email"
          value={email}
          onChange={setEmail}
          placeholder="you@team.com"
        />
        <div>
          <AuthField
            label="Password"
            type="password"
            autoComplete="new-password"
            value={password}
            onChange={setPassword}
            minLength={8}
            hint="Minimum 8 characters."
          />
          {/* Animated strength meter */}
          <div className="mt-3 flex items-center gap-3">
            <div
              className="flex-1 h-[3px] bg-[var(--color-border)] overflow-hidden"
              style={{ borderRadius: 999 }}
              aria-hidden
            >
              <motion.div
                className="h-full"
                animate={{ width: `${strengthMeta.pct}%` }}
                transition={{ duration: 0.25, ease: "easeOut" }}
                style={{ backgroundColor: strengthMeta.tone }}
              />
            </div>
            <span
              className="font-mono text-[10px] uppercase tracking-[0.18em] min-w-[44px] text-right"
              style={{
                color:
                  strength === "empty"
                    ? "var(--color-ink-muted)"
                    : strengthMeta.tone,
              }}
              aria-live="polite"
            >
              {strengthMeta.label}
            </span>
          </div>
        </div>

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
              <span>Creating account…</span>
            </>
          ) : (
            <>
              <span>Create account</span>
              <span aria-hidden>→</span>
            </>
          )}
        </motion.button>

        <p className="mt-2 font-serif text-sm text-[var(--color-ink-muted)] text-center">
          Already have one?{" "}
          <Link
            to="/login"
            className="text-ink underline underline-offset-4 decoration-[var(--color-border)] hover:decoration-[var(--color-ink)] transition-colors"
          >
            Sign in
          </Link>
          .
        </p>
      </form>
    </AuthShell>
  );
}
