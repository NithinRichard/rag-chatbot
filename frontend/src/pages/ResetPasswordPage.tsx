import { useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { API_BASE } from "../lib/api";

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

export default function ResetPasswordPage() {
  const [searchParams] = useSearchParams();
  const token = searchParams.get("token") ?? "";
  const navigate = useNavigate();

  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [status, setStatus] = useState<"idle" | "loading" | "done" | "error">("idle");
  const [errorMsg, setErrorMsg] = useState("");

  // No token in URL — show a clear message
  if (!token) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-zinc-50 dark:bg-zinc-950 px-4">
        <div className="w-full max-w-sm rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-6 text-center">
          <p className="text-sm text-zinc-700 dark:text-zinc-300 font-medium">
            Invalid or missing reset link.
          </p>
          <Link
            to="/forgot-password"
            className="mt-4 inline-block text-sm underline underline-offset-4 text-zinc-900 dark:text-zinc-100"
          >
            Request a new one
          </Link>
        </div>
      </div>
    );
  }

  async function handleSubmit(e: React.FormEvent) {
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
    <div className="min-h-screen flex items-center justify-center bg-zinc-50 dark:bg-zinc-950 px-4">
      <div className="w-full max-w-sm">
        <div className="mb-8 text-center">
          <h1 className="text-2xl font-semibold text-zinc-900 dark:text-zinc-100">
            Set new password
          </h1>
          <p className="mt-2 text-sm text-zinc-500 dark:text-zinc-400">
            Choose a strong password for your account.
          </p>
        </div>

        {status === "done" ? (
          <div className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-6 text-center">
            <div className="text-3xl mb-3">✅</div>
            <p className="text-sm font-medium text-zinc-700 dark:text-zinc-300">
              Password updated!
            </p>
            <p className="mt-1 text-sm text-zinc-500 dark:text-zinc-400">
              Redirecting you to login…
            </p>
          </div>
        ) : (
          <form
            onSubmit={handleSubmit}
            className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-6 space-y-4"
          >
            <div>
              <label
                htmlFor="password"
                className="block text-sm font-medium text-zinc-700 dark:text-zinc-300 mb-1.5"
              >
                New password
              </label>
              <input
                id="password"
                type="password"
                required
                autoFocus
                minLength={8}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Min. 8 characters"
                className="w-full rounded-lg border border-zinc-200 dark:border-zinc-700
                           bg-zinc-50 dark:bg-zinc-800 px-3 py-2 text-sm
                           text-zinc-900 dark:text-zinc-100
                           placeholder:text-zinc-400 dark:placeholder:text-zinc-500
                           focus:outline-none focus:ring-2 focus:ring-zinc-900 dark:focus:ring-zinc-100"
              />
            </div>

            <div>
              <label
                htmlFor="confirm"
                className="block text-sm font-medium text-zinc-700 dark:text-zinc-300 mb-1.5"
              >
                Confirm password
              </label>
              <input
                id="confirm"
                type="password"
                required
                value={confirm}
                onChange={(e) => setConfirm(e.target.value)}
                placeholder="Repeat password"
                className="w-full rounded-lg border border-zinc-200 dark:border-zinc-700
                           bg-zinc-50 dark:bg-zinc-800 px-3 py-2 text-sm
                           text-zinc-900 dark:text-zinc-100
                           placeholder:text-zinc-400 dark:placeholder:text-zinc-500
                           focus:outline-none focus:ring-2 focus:ring-zinc-900 dark:focus:ring-zinc-100"
              />
            </div>

            {(errorMsg || status === "error") && (
              <p className="text-sm text-red-500">
                {errorMsg || "Something went wrong. Please try again."}
              </p>
            )}

            <button
              type="submit"
              disabled={status === "loading"}
              className="w-full rounded-lg bg-zinc-900 dark:bg-zinc-100
                         text-white dark:text-zinc-900 text-sm font-semibold
                         py-2.5 transition hover:opacity-90 disabled:opacity-50"
            >
              {status === "loading" ? "Updating…" : "Update password"}
            </button>

            <p className="text-center text-sm text-zinc-500 dark:text-zinc-400">
              <Link
                to="/forgot-password"
                className="text-zinc-900 dark:text-zinc-100 underline underline-offset-4"
              >
                Request a new link
              </Link>
            </p>
          </form>
        )}
      </div>
    </div>
  );
}
