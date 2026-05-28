import { useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { AlertCircle, Loader2, Mail } from "lucide-react";
import { motion } from "framer-motion";
import { AuthShell } from "../components/AuthShell";
import { AuthField } from "../components/AuthField";
import { API_BASE } from "../lib/api";

const easeOut = [0.22, 1, 0.36, 1] as const;

export default function ForgotPasswordPage() {
  const [email, setEmail] = useState("");
  const [status, setStatus] = useState<"idle" | "loading" | "sent" | "error">(
    "idle"
  );

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setStatus("loading");
    try {
      const res = await fetch(`${API_BASE}/auth/forgot-password`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: email.trim() }),
      });
      if (res.ok) {
        setStatus("sent");
      } else {
        setStatus("error");
      }
    } catch {
      setStatus("error");
    }
  }

  return (
    <AuthShell
      title="Forgot password"
      subtitle="Enter your email and we'll send you a reset link."
    >
      {status === "sent" ? (
        <motion.div
          initial={{ opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.35, ease: easeOut }}
          className="flex flex-col items-center gap-5 py-2"
        >
          <span
            aria-hidden
            className="inline-flex items-center justify-center size-12 border border-[var(--color-border)] bg-[var(--color-bg-subtle)] text-ink"
            style={{ borderRadius: 10 }}
          >
            <Mail size={20} strokeWidth={1.5} />
          </span>
          <div className="text-center">
            <p className="font-serif text-[16px] text-ink leading-snug">
              Check your inbox
            </p>
            <p className="mt-2 font-serif text-sm text-[var(--color-ink-muted)] leading-relaxed">
              If that email is registered you'll receive a reset link shortly.
              The link expires in 1 hour.
            </p>
          </div>
          <Link
            to="/login"
            className="font-serif text-sm text-ink underline underline-offset-4 decoration-[var(--color-border)] hover:decoration-[var(--color-ink)] transition-colors"
          >
            Back to sign in
          </Link>
        </motion.div>
      ) : (
        <form onSubmit={handleSubmit} className="flex flex-col gap-5" noValidate>
          <AuthField
            label="Email"
            type="email"
            autoComplete="email"
            value={email}
            onChange={setEmail}
            placeholder="you@team.com"
          />

          {status === "error" && (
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
                Something went wrong. Please try again.
              </p>
            </motion.div>
          )}

          <motion.button
            type="submit"
            disabled={status === "loading"}
            whileHover={status === "loading" ? undefined : { y: -1 }}
            whileTap={status === "loading" ? undefined : { scale: 0.98 }}
            className="btn-primary mt-2 justify-between w-full"
          >
            {status === "loading" ? (
              <>
                <Loader2 size={12} strokeWidth={1.5} className="animate-spin" />
                <span>Sending…</span>
              </>
            ) : (
              <>
                <span>Send reset link</span>
                <span aria-hidden>→</span>
              </>
            )}
          </motion.button>

          <p className="font-serif text-sm text-[var(--color-ink-muted)] text-center">
            Remember it?{" "}
            <Link
              to="/login"
              className="text-ink underline underline-offset-4 decoration-[var(--color-border)] hover:decoration-[var(--color-ink)] transition-colors"
            >
              Sign in
            </Link>
            .
          </p>
        </form>
      )}
    </AuthShell>
  );
}
