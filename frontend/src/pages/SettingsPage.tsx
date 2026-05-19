import { useEffect, useState, type FormEvent } from "react";
import { Link, Navigate, useNavigate, useSearchParams } from "react-router-dom";
import { ArrowLeft, Check, Copy, Crown, Loader2, LogOut, Moon, Sun, Trash2 } from "lucide-react";
import { useAuth } from "../lib/auth";
import {
  useApiKeys,
  useBillingPayments,
  useBillingStatus,
  useCancelBillingMutation,
  useConfirmBillingMutation,
  useCreateApiKeyMutation,
  useDeleteAccountMutation,
  useRevokeShareMutation,
  useRevokeApiKeyMutation,
  useShares,
  useStartCheckoutMutation,
  useStats,
} from "../lib/queries";
import { useTheme } from "../hooks/useTheme";
import { changePassword } from "../lib/api";
import { useToast } from "../lib/toast";

/** Dedupe Razorpay return handling under React Strict Mode */
const billingConfirmInFlight = new Set<string>();

export function SettingsPage() {
  const { token, user, logout } = useAuth();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const { data: stats } = useStats();
  const { data: apiKeys = [] } = useApiKeys();
  const { data: billing } = useBillingStatus();
  const { data: billingPayments = [] } = useBillingPayments();
  const { data: shares = [] } = useShares();
  const { theme, toggle: toggleTheme } = useTheme();
  const toast = useToast();
  const [next, setNext] = useState("");
  const [apiKeyName, setApiKeyName] = useState("");
  const [newApiKey, setNewApiKey] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const createApiKeyMut = useCreateApiKeyMutation();
  const revokeApiKeyMut = useRevokeApiKeyMutation();
  const checkoutMut = useStartCheckoutMutation();
  const cancelBillingMut = useCancelBillingMutation();
  const confirmBillingMut = useConfirmBillingMutation();
  const revokeShareMut = useRevokeShareMutation();
  const deleteAccountMut = useDeleteAccountMutation();

  const razorpayPaymentId = searchParams.get("razorpay_payment_id");

  useEffect(() => {
    if (!token || !razorpayPaymentId) return;
    if (billingConfirmInFlight.has(razorpayPaymentId)) return;
    billingConfirmInFlight.add(razorpayPaymentId);

    const stripRedirectParams = () => {
      setSearchParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          next.delete("razorpay_payment_id");
          next.delete("razorpay_payment_link_id");
          next.delete("razorpay_payment_link_status");
          next.delete("razorpay_signature");
          return next;
        },
        { replace: true }
      );
    };

    confirmBillingMut
      .mutateAsync({ razorpayPaymentId })
      .then(() => {
        toast.success("Pro activated", "Your subscription is now active.");
        stripRedirectParams();
      })
      .catch((err) => {
        billingConfirmInFlight.delete(razorpayPaymentId);
        const msg =
          err instanceof Error ? err.message : "Could not confirm payment";
        toast.error("Confirmation failed", msg);
      });
  }, [token, razorpayPaymentId, confirmBillingMut, toast, setSearchParams]);

  if (!token) return <Navigate to="/login" replace />;

  const onChangePassword = async (e: FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    if (next.length < 8) {
      toast.error("Password too short", "Use at least 8 characters.");
      return;
    }
    setSubmitting(true);
    try {
      await changePassword(token, next);
      setNext("");
      toast.success("Password updated", "Your credentials have been changed.");
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Could not update";
      toast.error("Update failed", msg);
    } finally {
      setSubmitting(false);
    }
  };

  const onCreateApiKey = async (e: FormEvent) => {
    e.preventDefault();
    if (createApiKeyMut.isPending) return;
    const name = apiKeyName.trim();
    if (!name) {
      toast.error("Name required", "Give your API key a descriptive label.");
      return;
    }
    try {
      const result = await createApiKeyMut.mutateAsync({ name });
      setApiKeyName("");
      setNewApiKey(result.key);
      toast.success("API key created", "Copy it now. You won't see it again.");
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Could not create key";
      toast.error("Create failed", msg);
    }
  };

  const onRevokeApiKey = async (keyId: string) => {
    if (revokeApiKeyMut.isPending) return;
    try {
      await revokeApiKeyMut.mutateAsync({ keyId });
      toast.success("API key revoked", "The key can no longer be used.");
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Could not revoke key";
      toast.error("Revoke failed", msg);
    }
  };

  const copyToClipboard = async (value: string, label: string) => {
    try {
      await navigator.clipboard.writeText(value);
      toast.success("Copied", `${label} copied to clipboard.`);
    } catch {
      toast.error("Copy failed", "Your browser blocked clipboard access.");
    }
  };

  const onUpgrade = async () => {
    try {
      const { url } = await checkoutMut.mutateAsync();
      window.location.href = url;
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Could not start checkout";
      toast.error("Checkout failed", msg);
    }
  };

  const onCancelPlan = async () => {
    const ok = window.confirm(
      "Stop renewal for this Pro period? Your current paid access remains until the period end."
    );
    if (!ok) return;
    try {
      await cancelBillingMut.mutateAsync();
      toast.success("Renewal stopped", "Your Pro access remains until period end.");
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Could not cancel billing";
      toast.error("Cancel failed", msg);
    }
  };

  const onRevokeShare = async (shareId: string) => {
    try {
      await revokeShareMut.mutateAsync({ shareId });
      toast.success("Share revoked", "The public link no longer works.");
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Could not revoke share";
      toast.error("Revoke failed", msg);
    }
  };

  const onDeleteAccount = async () => {
    const ok = window.confirm(
      'Delete your account and all data permanently? Type confirmation is handled automatically. This cannot be undone.'
    );
    if (!ok) return;
    try {
      await deleteAccountMut.mutateAsync();
      logout();
      navigate("/register", { replace: true });
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Could not delete account";
      toast.error("Delete failed", msg);
    }
  };

  return (
    <div className="min-h-screen bg-[var(--color-bg)] text-ink">
      <header className="border-b border-[var(--color-border)] px-6 md:px-10 py-5 flex items-center justify-between gap-4">
        <div className="flex items-center gap-3 min-w-0">
          <Link
            to="/"
            aria-label="Back to chat"
            className="p-1.5 -ml-1.5 text-[var(--color-ink-muted)] hover:text-ink transition-colors"
          >
            <ArrowLeft size={16} strokeWidth={1.5} />
          </Link>
          <div>
            <p className="font-mono text-[10px] uppercase tracking-widest text-[var(--color-ink-muted)]">
              Settings
            </p>
            <h1 className="font-serif text-xl leading-tight truncate">
              {user?.email ?? "Account"}
            </h1>
          </div>
        </div>
        <button
          onClick={() => {
            logout();
            navigate("/login", { replace: true });
          }}
          className="btn-ghost inline-flex items-center gap-1.5"
        >
          <LogOut size={13} strokeWidth={1.5} />
          <span>Sign out</span>
        </button>
      </header>

      <main className="mx-auto max-w-3xl px-6 md:px-10 py-10 flex flex-col gap-10">
        <Section
          eyebrow="01 · Usage"
          title="Plan usage"
          description="Current limits for documents, storage, uploads, and AI requests."
        >
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <StatTile label="Documents" value={stats?.documents ?? "—"} />
            <StatTile
              label="Chunks indexed"
              value={stats ? stats.chunks.toLocaleString() : "—"}
            />
            <StatTile
              label="Storage"
              value={stats ? formatBytes(stats.bytes) : "—"}
            />
          </div>
          <div className="mt-4 grid grid-cols-1 sm:grid-cols-2 gap-3">
            <UsageMeter
              label="AI requests"
              value={stats?.requests_used ?? 0}
              limit={stats?.request_limit ?? 0}
              valueLabel={
                stats
                  ? `${stats.requests_used.toLocaleString()} / ${stats.request_limit.toLocaleString()}`
                  : "—"
              }
            />
            <UsageMeter
              label="Document slots"
              value={stats?.documents ?? 0}
              limit={stats?.document_limit ?? 0}
              valueLabel={
                stats
                  ? `${stats.documents.toLocaleString()} / ${stats.document_limit.toLocaleString()}`
                  : "—"
              }
            />
            <UsageMeter
              label="Storage"
              value={stats?.bytes ?? 0}
              limit={stats?.storage_limit_bytes ?? 0}
              valueLabel={
                stats
                  ? `${formatBytes(stats.bytes)} / ${formatBytes(stats.storage_limit_bytes)}`
                  : "—"
              }
            />
            <StatTile
              label="Max PDF upload"
              value={stats ? formatBytes(stats.max_upload_bytes) : "—"}
            />
          </div>
          <div className="mt-3 grid grid-cols-1 sm:grid-cols-2 gap-3">
            <StatTile
              label="Current plan"
              value={(stats?.tier ?? billing?.tier ?? "free").toUpperCase()}
            />
            <StatTile
              label="Quota reset"
              value={formatDate(stats?.quota_reset_at ?? null)}
            />
          </div>
        </Section>

        <Section
          eyebrow="02 · Appearance"
          title="Theme"
          description="Switch between light and dark editorial palettes."
        >
          <button
            type="button"
            onClick={toggleTheme}
            className="inline-flex items-center gap-2 border border-[var(--color-border)] hover:border-ink bg-[var(--color-bg-subtle)] px-3 py-2 font-mono text-[11px] uppercase tracking-widest transition-colors"
            style={{ borderRadius: 6 }}
          >
            {theme === "dark" ? (
              <Sun size={13} strokeWidth={1.5} />
            ) : (
              <Moon size={13} strokeWidth={1.5} />
            )}
            <span>
              {theme === "dark" ? "Use light theme" : "Use dark theme"}
            </span>
          </button>
        </Section>

        <Section
          eyebrow="03 · API access"
          title="API keys"
          description="Create and revoke keys for server-to-server access."
        >
          <form onSubmit={onCreateApiKey} className="flex flex-col gap-4 max-w-xl">
            <label className="block">
              <span className="font-mono text-[10px] tracking-widest uppercase text-[var(--color-ink-muted)]">
                Key name
              </span>
              <input
                type="text"
                value={apiKeyName}
                onChange={(e) => setApiKeyName(e.target.value)}
                placeholder="Backend integration"
                maxLength={100}
                className="mt-2 w-full bg-transparent border-0 border-b border-[var(--color-border)] pb-2 text-base outline-none focus:border-ink transition-colors text-ink"
              />
            </label>
            <button
              type="submit"
              disabled={createApiKeyMut.isPending || !apiKeyName.trim()}
              className="btn-primary self-start"
              style={{ padding: "10px 16px" }}
            >
              {createApiKeyMut.isPending ? (
                <>
                  <Loader2 size={12} strokeWidth={1.5} className="animate-spin" />
                  <span>Creating…</span>
                </>
              ) : (
                <>
                  <span>Create API key</span>
                  <span aria-hidden>→</span>
                </>
              )}
            </button>
          </form>

          {newApiKey && (
            <div
              className="mt-4 border border-[var(--color-border)] bg-[var(--color-bg-subtle)] p-4"
              style={{ borderRadius: 8 }}
            >
              <p className="font-mono text-[10px] uppercase tracking-widest text-[var(--color-ink-muted)]">
                New key (shown once)
              </p>
              <div className="mt-2 flex items-start justify-between gap-3">
                <code className="text-xs break-all">{newApiKey}</code>
                <button
                  type="button"
                  onClick={() => void copyToClipboard(newApiKey, "API key")}
                  className="btn-ghost inline-flex items-center gap-1.5"
                >
                  <Copy size={12} strokeWidth={1.5} />
                  <span>Copy</span>
                </button>
              </div>
            </div>
          )}

          <div className="mt-5 flex flex-col gap-2">
            {apiKeys.length === 0 ? (
              <p className="font-serif text-sm text-[var(--color-ink-muted)]">
                No API keys yet.
              </p>
            ) : (
              apiKeys.map((k) => (
                <div
                  key={k.id}
                  className="border border-[var(--color-border)] bg-[var(--color-bg-subtle)] p-4 flex items-center justify-between gap-3"
                  style={{ borderRadius: 8 }}
                >
                  <div className="min-w-0">
                    <p className="font-serif text-sm truncate">{k.name}</p>
                    <p className="font-mono text-[10px] uppercase tracking-widest text-[var(--color-ink-muted)] mt-1">
                      {k.key_prefix}... · {k.is_active ? "active" : "revoked"} ·
                      {" "}last used {formatDateTime(k.last_used_at)}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void onRevokeApiKey(k.id)}
                    disabled={revokeApiKeyMut.isPending || !k.is_active}
                    className="btn-ghost inline-flex items-center gap-1.5"
                  >
                    <Trash2 size={12} strokeWidth={1.5} />
                    <span>Revoke</span>
                  </button>
                </div>
              ))
            )}
          </div>

          <div
            className="mt-5 border border-[var(--color-border)] bg-[var(--color-bg-subtle)] p-4"
            style={{ borderRadius: 8 }}
          >
            <p className="font-mono text-[10px] uppercase tracking-widest text-[var(--color-ink-muted)]">
              Quick test
            </p>
            <p className="mt-2 font-serif text-xs text-[var(--color-ink-muted)]">
              Use your key in the <code>X-API-Key</code> header.
            </p>
            <pre className="mt-3 overflow-x-auto text-xs leading-relaxed">
{`curl -X GET "http://localhost:8000/api/documents" \\
  -H "X-API-Key: ragk_live_your_key_here"`}
            </pre>
          </div>
        </Section>

        <Section
          eyebrow="04 · Billing"
          title="Plan and subscription"
          description="Manage your subscription tier with Razorpay checkout."
        >
          <PlanComparison currentTier={billing?.tier ?? stats?.tier ?? "free"} />
          <div className="border border-[var(--color-border)] bg-[var(--color-bg-subtle)] p-4" style={{ borderRadius: 8 }}>
            <p className="font-mono text-[10px] uppercase tracking-widest text-[var(--color-ink-muted)]">
              Current plan
            </p>
            <p className="mt-2 font-serif text-lg">
              {(billing?.tier ?? "free").toUpperCase()} · {(billing?.subscription_status ?? "inactive").replace("_", " ")}
            </p>
            <p className="mt-1 font-serif text-xs text-[var(--color-ink-muted)]">
              Period end: {formatDateTime(billing?.subscription_end ?? null)}
            </p>
            <p className="mt-1 font-serif text-xs text-[var(--color-ink-muted)]">
              Razorpay Payment Links do not provide a hosted customer portal in this build.
            </p>
            <p className="mt-1 font-serif text-xs text-[var(--color-ink-muted)]">
              After payment, Pro activates from the verified redirect or webhook. Cancel stops pending payment links and marks active Pro to end at the current period end.
            </p>
            <div className="mt-4 flex items-center gap-2">
              <button
                type="button"
                className="btn-primary"
                onClick={() => void onUpgrade()}
                disabled={checkoutMut.isPending || (billing?.tier ?? "free") === "pro"}
              >
                {checkoutMut.isPending ? "Starting..." : "Upgrade to Pro"}
              </button>
              {(billing?.tier ?? "free") === "pro" && (
                <button
                  type="button"
                  className="btn-ghost"
                  onClick={() => void onCancelPlan()}
                  disabled={cancelBillingMut.isPending || !billing}
                >
                  {cancelBillingMut.isPending ? "Canceling..." : "Stop renewal"}
                </button>
              )}
            </div>
          </div>
          <div className="mt-4 flex flex-col gap-2">
            {billingPayments.length === 0 ? (
              <p className="font-serif text-sm text-[var(--color-ink-muted)]">
                No billing payments yet.
              </p>
            ) : (
              billingPayments.map((p) => (
                <div
                  key={p.id}
                  className="border border-[var(--color-border)] bg-[var(--color-bg-subtle)] p-4 flex items-center justify-between gap-3"
                  style={{ borderRadius: 8 }}
                >
                  <div className="min-w-0">
                    <p className="font-serif text-sm">
                      {formatMoney(p.amount, p.currency)} · {p.status.replace("_", " ")}
                    </p>
                    <p className="font-mono text-[10px] uppercase tracking-widest text-[var(--color-ink-muted)] mt-1">
                      created {formatDateTime(p.created_at)} · period {formatDateTime(p.period_start)} to {formatDateTime(p.period_end)}
                    </p>
                  </div>
                  <p className="font-mono text-[10px] uppercase tracking-widest text-[var(--color-ink-muted)] shrink-0">
                    {p.provider}
                  </p>
                </div>
              ))
            )}
          </div>
        </Section>

        <Section
          eyebrow="05 · Shared links"
          title="Share controls"
          description="Revoke old links and monitor expiry windows."
        >
          <div className="flex flex-col gap-2">
            {shares.length === 0 ? (
              <p className="font-serif text-sm text-[var(--color-ink-muted)]">
                No shared answers yet.
              </p>
            ) : (
              shares.slice(0, 20).map((s) => (
                <div
                  key={s.id}
                  className="border border-[var(--color-border)] bg-[var(--color-bg-subtle)] p-4 flex items-center justify-between gap-3"
                  style={{ borderRadius: 8 }}
                >
                  <div className="min-w-0">
                    <p className="font-serif text-sm truncate">{s.question}</p>
                    <p className="font-mono text-[10px] uppercase tracking-widest text-[var(--color-ink-muted)] mt-1">
                      created {formatDateTime(s.created_at)} · expires {formatDateTime(s.expires_at)} ·{" "}
                      {s.revoked_at ? "revoked" : "active"}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void onRevokeShare(s.id)}
                    disabled={revokeShareMut.isPending || !!s.revoked_at}
                    className="btn-ghost inline-flex items-center gap-1.5"
                  >
                    <Trash2 size={12} strokeWidth={1.5} />
                    <span>Revoke</span>
                  </button>
                </div>
              ))
            )}
          </div>
        </Section>

        <Section
          eyebrow="06 · Password"
          title="Change password"
          description="You'll remain signed in on this device after updating."
        >
          <form
            onSubmit={onChangePassword}
            className="flex flex-col gap-4 max-w-md"
          >
            <Field
              label="New password"
              value={next}
              onChange={setNext}
              autoComplete="new-password"
              minLength={8}
            />
            <button
              type="submit"
              disabled={submitting || next.length < 8}
              className="btn-primary self-start"
              style={{ padding: "10px 16px" }}
            >
              {submitting ? (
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
            </button>
            <p className="font-serif text-xs text-[var(--color-ink-muted)]">
              Minimum 8 characters. You'll stay signed in on this device.
            </p>
          </form>
        </Section>

        <Section
          eyebrow="07 · Legal"
          title="Privacy and terms"
          description="Review policies before sharing data with your team."
        >
          <div className="flex items-center gap-3">
            <Link className="btn-ghost" to="/privacy">Privacy policy</Link>
            <Link className="btn-ghost" to="/terms">Terms of service</Link>
          </div>
        </Section>

        <Section
          eyebrow="08 · Danger zone"
          title="Delete account"
          description="Permanently remove your account, documents, chats, and shared links."
        >
          <button
            type="button"
            onClick={() => void onDeleteAccount()}
            disabled={deleteAccountMut.isPending}
            className="btn-ghost inline-flex items-center gap-1.5 text-[var(--color-danger)]"
          >
            <Trash2 size={13} strokeWidth={1.5} />
            <span>{deleteAccountMut.isPending ? "Deleting..." : "Delete account"}</span>
          </button>
        </Section>
      </main>
    </div>
  );
}

function Section({
  eyebrow,
  title,
  description,
  children,
}: {
  eyebrow: string;
  title: string;
  description?: string;
  children: React.ReactNode;
}) {
  return (
    <section>
      <p className="font-mono text-[10px] uppercase tracking-widest text-[var(--color-ink-muted)]">
        {eyebrow}
      </p>
      <h2 className="mt-2 font-serif text-2xl tracking-tight">{title}</h2>
      {description && (
        <p className="mt-2 font-serif text-sm text-[var(--color-ink-muted)]">
          {description}
        </p>
      )}
      <div className="mt-5">{children}</div>
    </section>
  );
}

function UsageMeter({
  label,
  value,
  limit,
  valueLabel,
}: {
  label: string;
  value: number;
  limit: number;
  valueLabel: string;
}) {
  const pct = limit > 0 ? Math.min(100, Math.round((value / limit) * 100)) : 0;
  return (
    <div
      className="border border-[var(--color-border)] bg-[var(--color-bg-subtle)] p-4"
      style={{ borderRadius: 8 }}
    >
      <div className="flex items-center justify-between gap-3">
        <p className="font-mono text-[10px] uppercase tracking-widest text-[var(--color-ink-muted)]">
          {label}
        </p>
        <p className="font-mono text-[10px] uppercase tracking-widest text-[var(--color-ink-muted)]">
          {valueLabel}
        </p>
      </div>
      <div className="mt-3 h-1.5 bg-[var(--color-border)] overflow-hidden" style={{ borderRadius: 999 }}>
        <div className="h-full bg-ink" style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}

function PlanComparison({ currentTier }: { currentTier: string }) {
  const plans = [
    {
      tier: "free",
      name: "Free",
      price: "INR 0",
      benefits: ["100 AI requests / 30 days", "10 documents", "100 MB storage", "25 MB PDFs"],
    },
    {
      tier: "pro",
      name: "Pro",
      price: "INR 999 / 30 days",
      benefits: ["1,000 AI requests / 30 days", "100 documents", "5 GB storage", "100 MB PDFs"],
    },
  ];

  return (
    <div className="mb-4 grid grid-cols-1 sm:grid-cols-2 gap-3">
      {plans.map((plan) => {
        const active = currentTier === plan.tier;
        return (
          <div
            key={plan.tier}
            className="border border-[var(--color-border)] bg-[var(--color-bg-subtle)] p-4"
            style={{ borderRadius: 8 }}
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="font-serif text-lg leading-tight">{plan.name}</p>
                <p className="mt-1 font-mono text-[10px] uppercase tracking-widest text-[var(--color-ink-muted)]">
                  {plan.price}
                </p>
              </div>
              {active ? (
                <span className="inline-flex items-center gap-1 font-mono text-[10px] uppercase tracking-widest">
                  <Check size={12} strokeWidth={1.5} />
                  Current
                </span>
              ) : plan.tier === "pro" ? (
                <Crown size={15} strokeWidth={1.5} />
              ) : null}
            </div>
            <div className="mt-4 flex flex-col gap-2">
              {plan.benefits.map((benefit) => (
                <p
                  key={benefit}
                  className="font-serif text-sm text-[var(--color-ink-muted)]"
                >
                  {benefit}
                </p>
              ))}
            </div>
          </div>
        );
      })}
    </div>
  );
}

function StatTile({
  label,
  value,
}: {
  label: string;
  value: string | number;
}) {
  return (
    <div
      className="border border-[var(--color-border)] bg-[var(--color-bg-subtle)] p-4"
      style={{ borderRadius: 8 }}
    >
      <p className="font-mono text-[10px] uppercase tracking-widest text-[var(--color-ink-muted)]">
        {label}
      </p>
      <p className="mt-2 font-serif text-2xl leading-none">{value}</p>
    </div>
  );
}

function Field({
  label,
  value,
  onChange,
  autoComplete,
  minLength,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  autoComplete?: string;
  minLength?: number;
}) {
  return (
    <label className="block">
      <span className="font-mono text-[10px] tracking-widest uppercase text-[var(--color-ink-muted)]">
        {label}
      </span>
      <input
        type="password"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        autoComplete={autoComplete}
        minLength={minLength}
        className="mt-2 w-full bg-transparent border-0 border-b border-[var(--color-border)] pb-2 text-base outline-none focus:border-ink transition-colors text-ink"
      />
    </label>
  );
}

function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  if (n < 1024 * 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} MB`;
  return `${(n / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function formatDateTime(value: string | null): string {
  if (!value) return "never";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "never";
  return date.toLocaleString();
}

function formatDate(value: string | null): string {
  if (!value) return "not started";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "not started";
  const reset = new Date(date);
  reset.setDate(reset.getDate() + 30);
  return reset.toLocaleDateString();
}

function formatMoney(amountMinor: number, currency: string): string {
  try {
    return new Intl.NumberFormat(undefined, {
      style: "currency",
      currency,
    }).format(amountMinor / 100);
  } catch {
    return `${currency} ${(amountMinor / 100).toFixed(2)}`;
  }
}
