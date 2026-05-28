import { useMemo, useState, type FormEvent } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { AlertCircle, CheckCircle2, Loader2 } from "lucide-react";
import { motion } from "framer-motion";
import { AuthShell } from "../components/AuthShell";
import { AuthField } from "../components/AuthField";
import { API_BASE } from "../lib/api";

const easeOut = [0.22, 1, 0.36, 1] as const;

function extractDetail(data: unknown): string {
  if (data && typeof data === "object" && "detail" in data) {
    const d = (data as { detail: unknown }).detail;
    if (typeof d === "string") return d;
    if (Array.isArray(d)) {
      return d
        .map((e) =>
          e && typeof e === "object" && "msg" in e
            ? String((e as { msg: unknown }).msg)
            : String(e)
        )
        .join("; ");
    }
  }
  return "Something went wrong. The link may have expired.";
}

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

export default function ResetPasswordPage() {
  const [searchParams] = useSearchParams();
  const token = searchParams.get("token") ?? "";
  const navigate = useNavigate();

  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [status, setStatus] = useState<"idle" | "loading" | "done" | "error">(
    "idle"
  );
  const [errorMsg, setErrorMsg] = useState("");

  const strength = useMemo(() => scorePassword(password), [password]);
  const strengthMeta = STRENGTH_META[strength];

  if (!token) {
    return (
      <AuthShell
        title="Invalid link"
        subtitle="This reset link is missing or malformed."
      >
        <motion.div
          initial={{ opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.35, ease: easeOut }}
          className="flex flex-col items-center gap-5 py-2"
          role="alert"
        >
          <AlertCircle
            size={40}
            strokeWidth={1.5}
            className="text-[var(--color-danger)]"
            aria-hidden
          />
          <p className="font-serif text-sm text-[var(--color-ink-muted)] text-center leading-relaxed">
            Request a fresh reset link from your email.
          </p>
          <Link
            to="/forgot-password"
            className="btn-primary w-full justify-between"
          >
            <span>Request new link</span>
            <span aria-hidden>→</span>
          </Link>
        </motion.div>
      </AuthShell>
    );
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setErrorMsg("");

    if (password.length < 8) {
      setErrorMsg("Password must be at least 8 characters.");
      return;
    }
    if (password !== confirm) {
      setErrorMsg("Passwords do not match.");
      return;
    }

    setStatus("loading");
    try {
      const res = await fetch(`${API_BASE}/auth/reset-password`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token, password }),
      });
      const data: unknown = await res.json().catch(() => ({}));
      if (res.ok) {
        setStatus("done");
        setTimeout(() => navigate("/login"), 2500);
      } else {
        setErrorMsg(extractDetail(data));
        setStatus("error");
      }
    } catch {
      setErrorMsg("Network error. Please try again.");
      setStatus("error");
    }
  }

  return (
    <AuthShell
      title="Set new password"
      subtitle="Choose a strong password for your account."
    >
      {status === "done" ? (
        <motion.div
          initial={{ opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.35, ease: easeOut }}
          className="flex flex-col items-center gap-5 py-2"
        >
          <CheckCircle2
            size={44}
            strokeWidth={1.5}
            className="text-[var(--color-accent)]"
            aria-hidden
          />
          <div className="text-center">
            <p className="font-serif text-[16px] text-ink">Password updated</p>
            <p className="mt-2 font-serif text-sm text-[var(--color-ink-muted)]">
              Redirecting you to sign in…
            </p>
          </div>
        </motion.div>
      ) : (
        <form onSubmit={handleSubmit} className="flex flex-col gap-5" noValidate>
          <div>
            <AuthField
              label="New password"
              type="password"
              autoComplete="new-password"
              value={password}
              onChange={setPassword}
              minLength={8}
              hint="Minimum 8 characters."
            />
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

          <AuthField
            label="Confirm password"
            type="password"
            autoComplete="new-password"
            value={confirm}
            onChange={setConfirm}
            minLength={8}
          />

          {(errorMsg || status === "error") && (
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
                {errorMsg || "Something went wrong. Please try again."}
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
                <span>Updating…</span>
              </>
            ) : (
              <>
                <span>Update password</span>
                <span aria-hidden>→</span>
              </>
            )}
          </motion.button>

          <p className="font-serif text-sm text-[var(--color-ink-muted)] text-center">
            <Link
              to="/forgot-password"
              className="text-ink underline underline-offset-4 decoration-[var(--color-border)] hover:decoration-[var(--color-ink)] transition-colors"
            >
              Request a new link
            </Link>
          </p>
        </form>
      )}
    </AuthShell>
  );
}
