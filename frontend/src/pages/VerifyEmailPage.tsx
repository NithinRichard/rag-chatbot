import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { Loader2, CheckCircle2, XCircle } from "lucide-react";
import { AuthShell } from "../components/AuthShell";
import { apiVerify, apiRequestVerificationToken } from "../lib/api";
import { useAuth } from "../lib/auth";

export function VerifyEmailPage() {
  const [searchParams] = useSearchParams();
  const token = searchParams.get("token");
  const { user } = useAuth();
  
  const [status, setStatus] = useState<"verifying" | "success" | "error" | "resend_sent">("verifying");
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [emailInput, setEmailInput] = useState("");
  const [isSubmittingResend, setIsSubmittingResend] = useState(false);

  useEffect(() => {
    if (!token) {
      setStatus("error");
      setErrorMsg("No verification token was provided in the URL.");
      return;
    }

    let isMounted = true;
    
    apiVerify(token)
      .then(() => {
        if (isMounted) {
          setStatus("success");
        }
      })
      .catch((err) => {
        if (isMounted) {
          setStatus("error");
          setErrorMsg(err instanceof Error ? err.message : "Verification link is invalid or has expired.");
        }
      });

    return () => {
      isMounted = false;
    };
  }, [token]);

  const handleResend = async (e: React.FormEvent) => {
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
      setErrorMsg(err instanceof Error ? err.message : "Failed to request resend.");
    } finally {
      setIsSubmittingResend(false);
    }
  };

  const getShellText = () => {
    switch (status) {
      case "verifying":
        return { title: "Verifying your email", subtitle: "Please wait while we confirm your email." };
      case "success":
        return { title: "Email verified", subtitle: "Your account is active and verified." };
      case "error":
        return { title: "Verification failed", subtitle: "We could not verify your email address." };
      case "resend_sent":
        return { title: "Verification sent", subtitle: "Please check your inbox." };
    }
  };

  const shellText = getShellText();

  return (
    <AuthShell title={shellText.title} subtitle={shellText.subtitle}>
      <div className="flex flex-col gap-6 items-center">
        {status === "verifying" && (
          <div className="flex flex-col items-center gap-4 py-8">
            <Loader2 size={32} strokeWidth={1.5} className="animate-spin text-ink" />
            <p className="font-serif text-sm text-[var(--color-ink-muted)]">
              Confirming verification token with server…
            </p>
          </div>
        )}

        {status === "success" && (
          <div className="w-full flex flex-col items-center gap-6 py-4">
            <CheckCircle2 size={48} strokeWidth={1.5} className="text-[var(--color-success)]" />
            <p className="font-serif text-sm text-[var(--color-ink-muted)] text-center">
              Thank you! Your email has been successfully verified. You can now use the app.
            </p>
            <Link
              to="/"
              className="btn-primary w-full text-center py-3 flex items-center justify-center gap-2"
            >
              <span>Go to Dashboard</span>
              <span aria-hidden>→</span>
            </Link>
          </div>
        )}

        {status === "error" && (
          <div className="w-full flex flex-col gap-6 py-2">
            <div className="flex flex-col items-center gap-3">
              <XCircle size={48} strokeWidth={1.5} className="text-[var(--color-danger)]" />
              <p className="font-mono text-[11px] uppercase tracking-wide text-[var(--color-danger)] mt-2 text-center" role="alert">
                {errorMsg}
              </p>
            </div>

            <hr className="border-[var(--color-border)]" />

            <form onSubmit={handleResend} className="flex flex-col gap-4">
              <p className="font-serif text-sm text-[var(--color-ink-muted)]">
                Need a new verification link? Enter your email below to request one.
              </p>
              
              {!user && (
                <label className="block">
                  <span className="font-mono text-[10px] tracking-widest uppercase text-[var(--color-ink-muted)]">
                    Email Address
                  </span>
                  <input
                    type="email"
                    required
                    placeholder="name@example.com"
                    value={emailInput}
                    onChange={(e) => setEmailInput(e.target.value)}
                    className="mt-2 w-full bg-transparent border-0 border-b border-[var(--color-border)] pb-2 text-base outline-none focus:border-ink transition-colors text-ink"
                  />
                </label>
              )}

              <button
                type="submit"
                disabled={isSubmittingResend}
                className="btn-primary w-full justify-between"
              >
                {isSubmittingResend ? (
                  <>
                    <Loader2 size={12} strokeWidth={1.5} className="animate-spin" />
                    <span>Sending…</span>
                  </>
                ) : (
                  <>
                    <span>Resend Verification Email</span>
                    <span aria-hidden>→</span>
                  </>
                )}
              </button>
            </form>

            <p className="text-center font-serif text-sm text-[var(--color-ink-muted)] mt-4">
              <Link to="/login" className="text-ink underline underline-offset-4 decoration-[var(--color-border)] hover:decoration-[var(--color-ink)]">
                Back to sign in
              </Link>
            </p>
          </div>
        )}

        {status === "resend_sent" && (
          <div className="w-full flex flex-col items-center gap-6 py-4">
            <CheckCircle2 size={48} strokeWidth={1.5} className="text-ink" />
            <p className="font-serif text-sm text-[var(--color-ink-muted)] text-center">
              We have sent a new verification link to your email address. Please check your inbox (and spam folder).
            </p>
            <Link
              to="/login"
              className="btn-primary w-full text-center py-3 flex items-center justify-center gap-2"
            >
              <span>Back to sign in</span>
              <span aria-hidden>→</span>
            </Link>
          </div>
        )}
      </div>
    </AuthShell>
  );
}
