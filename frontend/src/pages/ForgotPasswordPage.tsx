import { useState } from "react";
import { Link } from "react-router-dom";
import { API_BASE } from "../lib/api";

export default function ForgotPasswordPage() {
  const [email, setEmail] = useState("");
  const [status, setStatus] = useState<"idle" | "loading" | "sent" | "error">("idle");

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setStatus("loading");
    try {
      const res = await fetch(`${API_BASE}/auth/forgot-password`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email }),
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
    <div className="min-h-screen flex items-center justify-center bg-zinc-50 dark:bg-zinc-950 px-4">
      <div className="w-full max-w-sm">
        <div className="mb-8 text-center">
          <h1 className="text-2xl font-semibold text-zinc-900 dark:text-zinc-100">
            Forgot password
          </h1>
          <p className="mt-2 text-sm text-zinc-500 dark:text-zinc-400">
            Enter your email and we'll send you a reset link.
          </p>
        </div>

        {status === "sent" ? (
          <div className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-6 text-center">
            <div className="text-3xl mb-3">📬</div>
            <p className="text-sm text-zinc-700 dark:text-zinc-300 font-medium">
              Check your inbox
            </p>
            <p className="mt-1 text-sm text-zinc-500 dark:text-zinc-400">
              If that email is registered you'll receive a reset link shortly.
              The link expires in 1 hour.
            </p>
            <Link
              to="/login"
              className="mt-4 inline-block text-sm text-zinc-900 dark:text-zinc-100 underline underline-offset-4"
            >
              Back to login
            </Link>
          </div>
        ) : (
          <form
            onSubmit={handleSubmit}
            className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-6 space-y-4"
          >
            <div>
              <label
                htmlFor="email"
                className="block text-sm font-medium text-zinc-700 dark:text-zinc-300 mb-1.5"
              >
                Email address
              </label>
              <input
                id="email"
                type="email"
                required
                autoFocus
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@example.com"
                className="w-full rounded-lg border border-zinc-200 dark:border-zinc-700
                           bg-zinc-50 dark:bg-zinc-800 px-3 py-2 text-sm
                           text-zinc-900 dark:text-zinc-100
                           placeholder:text-zinc-400 dark:placeholder:text-zinc-500
                           focus:outline-none focus:ring-2 focus:ring-zinc-900 dark:focus:ring-zinc-100"
              />
            </div>

            {status === "error" && (
              <p className="text-sm text-red-500">
                Something went wrong. Please try again.
              </p>
            )}

            <button
              type="submit"
              disabled={status === "loading"}
              className="w-full rounded-lg bg-zinc-900 dark:bg-zinc-100
                         text-white dark:text-zinc-900 text-sm font-semibold
                         py-2.5 transition hover:opacity-90 disabled:opacity-50"
            >
              {status === "loading" ? "Sending…" : "Send reset link"}
            </button>

            <p className="text-center text-sm text-zinc-500 dark:text-zinc-400">
              Remember it?{" "}
              <Link
                to="/login"
                className="text-zinc-900 dark:text-zinc-100 underline underline-offset-4"
              >
                Log in
              </Link>
            </p>
          </form>
        )}
      </div>
    </div>
  );
}
