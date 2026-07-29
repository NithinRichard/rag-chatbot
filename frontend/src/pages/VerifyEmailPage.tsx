import { useEffect, useRef, useState, type FormEvent } from "react";
import { Link, useSearchParams } from "react-router-dom";
import {
  AlertCircle,
  CheckCircle2,
  Loader2,
  Mail,
  XCircle,
} from "lucide-react";
import { motion } from "framer-motion";
import { AuthShell } from "../components/AuthShell";
import { AuthField } from "../components/AuthField";
import { apiVerify, apiRequestVerificationToken } from "../lib/api";
import { useAuth } from "../lib/auth";

const easeOut = [0.22, 1, 0.36, 1] as const;

type VerifyStatus = "verifying" | "success" | "error" | "resend_sent";

export function VerifyEmailPage() {
  const [searchParams] = useSearchParams();
  const token = searchParams.get("token");
  const { user, refreshUser } = useAuth();

  const [status, setStatus] = useState<VerifyStatus>("verifying");
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [emailInput, setEmailInput] = useState("");
  const [isSubmittingResend, setIsSubmittingResend] = useState(false);

  // Keep the latest refreshUser without re-running verification when the
  // auth token changes (refreshUser is recreated whenever it does).
  const refreshUserRef = useRef(refreshUser);
  refreshUserRef.current = refreshUser;

  useEffect(() => {
    if (!token) {
      setStatus("error");
      setErrorMsg("No verification token was provided in the URL.");
      return;
    }

    let isMounted = true;

    apiVerify(token)
      .then(() => {
        if (!isMounted) return;
        setStatus("success");
        // Refetch /users/me so is_verified flips and the dashboard unlocks
        // without a hard refresh.
        void refreshUserRef.current();
      })
      .catch((err) => {
        if (isMounted) {
          setStatus("error");
          setErrorMsg(
            err instanceof Error
              ? err.message
              : "Verification link is invalid or has expired."
          );
        }
      });

    return () => {
      isMounted = false;
    };
  }, [token]);

  const handleResend = async (e: FormEvent) => {
    e.preventDefault();
    if (isSubmittingResend) return;

    setErrorMsg(null);
    setIsSubmittingResend(true);
    try {
      const email = emailInput.trim() || user?.email;
      if (!email) {
        throw new Error("Please enter your email address.");
      }
      await apiRequestVerificationToken(email);
      setStatus("resend_sent");
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "Failed to request resend."
      );
    } finally {
      setIsSubmittingResend(false);
    }
  };

  const shellText = getShellText(status);

  return (
    <AuthShell title={shellText.title} subtitle={shellText.subtitle}>
      <motion.div
        key={status}
        initial={{ opacity: 0, y: 6 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.35, ease: easeOut }}
        className="flex flex-col gap-6"
      >
        {status === "verifying" && <VerifyingState />}
        {status === "success" && <SuccessState />}
        {status === "error" && (
          <ErrorState
            errorMsg={errorMsg}
            showEmailField={!user}
            emailInput={emailInput}
            onEmailChange={setEmailInput}
            isSubmittingResend={isSubmittingResend}
            onResend={handleResend}
          />
        )}
        {status === "resend_sent" && <ResendSentState />}
      </motion.div>
    </AuthShell>
  );
}

function VerifyingState() {
  return (
    <div
      className="flex flex-col items-center gap-5 py-6"
      aria-busy="true"
      aria-live="polite"
    >
      <Loader2
        size={32}
        strokeWidth={1.5}
        className="animate-spin text-ink"
        aria-hidden
      />
      <p className="font-mono text-[10px] uppercase tracking-[0.22em] text-[var(--color-ink-muted)]">
        Confirming token…
      </p>
      <p className="font-serif text-sm text-[var(--color-ink-muted)] text-center leading-relaxed">
        Please wait while we verify your email with the server.
      </p>
    </div>
  );
}

function SuccessState() {
  return (
    <div className="flex flex-col items-center gap-5 py-2">
      <span
        aria-hidden
        className="inline-flex items-center justify-center size-12 border border-[color-mix(in_srgb,var(--color-accent)_35%,transparent)] bg-[color-mix(in_srgb,var(--color-accent)_10%,transparent)] text-[var(--color-accent)]"
        style={{ borderRadius: 10 }}
      >
        <CheckCircle2 size={22} strokeWidth={1.5} />
      </span>
      <p className="font-serif text-sm text-[var(--color-ink-muted)] text-center leading-relaxed">
        Thank you! Your email has been verified. You can now use the full app.
      </p>
      <Link
        to="/"
        className="btn-primary w-full justify-between"
      >
        <span>Go to dashboard</span>
        <span aria-hidden>→</span>
      </Link>
    </div>
  );
}

function ResendSentState() {
  return (
    <div className="flex flex-col items-center gap-5 py-2">
      <span
        aria-hidden
        className="inline-flex items-center justify-center size-12 border border-[var(--color-border)] bg-[var(--color-bg-subtle)] text-ink"
        style={{ borderRadius: 10 }}
      >
        <Mail size={20} strokeWidth={1.5} />
      </span>
      <p className="font-serif text-sm text-[var(--color-ink-muted)] text-center leading-relaxed">
        We sent a new verification link. Check your inbox and spam folder.
      </p>
      <Link
        to="/login"
        className="btn-primary w-full justify-between"
      >
        <span>Back to sign in</span>
        <span aria-hidden>→</span>
      </Link>
    </div>
  );
}

function ErrorState({
  errorMsg,
  showEmailField,
  emailInput,
  onEmailChange,
  isSubmittingResend,
  onResend,
}: {
  errorMsg: string | null;
  showEmailField: boolean;
  emailInput: string;
  onEmailChange: (v: string) => void;
  isSubmittingResend: boolean;
  onResend: (e: FormEvent) => void;
}) {
  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col items-center gap-3">
        <XCircle
          size={40}
          strokeWidth={1.5}
          className="text-[var(--color-danger)]"
          aria-hidden
        />
        {errorMsg && (
          <div
            role="alert"
            className="w-full flex items-start gap-2 border border-[color-mix(in_srgb,var(--color-danger)_40%,transparent)] bg-[color-mix(in_srgb,var(--color-danger)_8%,transparent)] px-3 py-2.5"
            style={{ borderRadius: 6 }}
          >
            <AlertCircle
              size={13}
              strokeWidth={1.5}
              className="mt-0.5 shrink-0 text-[var(--color-danger)]"
              aria-hidden
            />
            <p className="font-mono text-[11px] uppercase tracking-[0.18em] text-[var(--color-danger)] leading-snug">
              {errorMsg}
            </p>
          </div>
        )}
      </div>

      <div className="flex items-center gap-3">
        <span aria-hidden className="size-1 bg-ink shrink-0" />
        <p className="font-mono text-[10px] uppercase tracking-[0.22em] text-[var(--color-ink-muted)]">
          Request new link
        </p>
        <span aria-hidden className="flex-1 h-px bg-[var(--color-border)]" />
      </div>

      <form onSubmit={onResend} className="flex flex-col gap-4">
        <p className="font-serif text-sm text-[var(--color-ink-muted)] leading-relaxed">
          Enter your email below and we'll send a fresh verification link.
        </p>

        {showEmailField && (
          <AuthField
            label="Email"
            type="email"
            autoComplete="email"
            value={emailInput}
            onChange={onEmailChange}
            placeholder="you@team.com"
          />
        )}

        <motion.button
          type="submit"
          disabled={isSubmittingResend}
          whileHover={isSubmittingResend ? undefined : { y: -1 }}
          whileTap={isSubmittingResend ? undefined : { scale: 0.98 }}
          className="btn-primary w-full justify-between"
        >
          {isSubmittingResend ? (
            <>
              <Loader2 size={12} strokeWidth={1.5} className="animate-spin" />
              <span>Sending…</span>
            </>
          ) : (
            <>
              <span>Resend verification email</span>
              <span aria-hidden>→</span>
            </>
          )}
        </motion.button>
      </form>

      <p className="text-center font-serif text-sm text-[var(--color-ink-muted)]">
        <Link
          to="/login"
          className="text-ink underline underline-offset-4 decoration-[var(--color-border)] hover:decoration-[var(--color-ink)] transition-colors"
        >
          Back to sign in
        </Link>
      </p>
    </div>
  );
}

function getShellText(status: VerifyStatus): { title: string; subtitle: string } {
  switch (status) {
    case "verifying":
      return {
        title: "Verifying your email",
        subtitle: "Please wait while we confirm your address.",
      };
    case "success":
      return {
        title: "Email verified",
        subtitle: "Your account is active and ready to use.",
      };
    case "error":
      return {
        title: "Verification failed",
        subtitle: "We could not verify your email address.",
      };
    case "resend_sent":
      return {
        title: "Verification sent",
        subtitle: "Check your inbox for the new link.",
      };
  }
}
