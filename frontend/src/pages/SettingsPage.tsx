import { useState, type FormEvent } from "react";
import { Link, Navigate, useNavigate } from "react-router-dom";
import { ArrowLeft, Copy, Loader2, LogOut, Moon, Sun, Trash2 } from "lucide-react";
import { useAuth } from "../lib/auth";
import {
  useApiKeys,
  useCreateApiKeyMutation,
  useRevokeApiKeyMutation,
  useStats,
} from "../lib/queries";
import { useTheme } from "../hooks/useTheme";
import { changePassword } from "../lib/api";
import { useToast } from "../lib/toast";

export function SettingsPage() {
  const { token, user, logout } = useAuth();
  const navigate = useNavigate();
  const { data: stats } = useStats();
  const { data: apiKeys = [] } = useApiKeys();
  const { theme, toggle: toggleTheme } = useTheme();
  const toast = useToast();
  const [next, setNext] = useState("");
  const [apiKeyName, setApiKeyName] = useState("");
  const [newApiKey, setNewApiKey] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const createApiKeyMut = useCreateApiKeyMutation();
  const revokeApiKeyMut = useRevokeApiKeyMutation();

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
          title="Your vault"
          description="Footprint across your documents and embeddings."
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
          eyebrow="04 · Password"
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
