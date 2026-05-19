import { useState } from "react";
import type { FormEvent, ReactNode } from "react";
import { Link, Navigate } from "react-router-dom";
import { ArrowLeft, Crown, Loader2, Search, ShieldCheck, ShieldOff, UserX } from "lucide-react";
import { useAuth } from "../lib/auth";
import {
  useAdminFailedDocuments,
  useAdminStats,
  useAdminUsers,
  useUpdateAdminUserMutation,
} from "../lib/queries";
import { useToast } from "../lib/toast";
import type { AdminUser } from "../lib/api";

export function AdminPage() {
  const { token, user } = useAuth();
  const toast = useToast();
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState("");
  const [appliedSearch, setAppliedSearch] = useState("");
  const { data: stats } = useAdminStats();
  const { data: usersPage, isLoading: usersLoading } = useAdminUsers(
    page,
    appliedSearch
  );
  const { data: failedDocs = [] } = useAdminFailedDocuments();
  const updateUserMut = useUpdateAdminUserMutation();

  if (!token) return <Navigate to="/login" replace />;
  if (user && !user.is_superuser) return <Navigate to="/" replace />;

  const onSearch = (event: FormEvent) => {
    event.preventDefault();
    setPage(1);
    setAppliedSearch(search.trim());
  };

  const updateUser = async (
    target: AdminUser,
    body: Parameters<typeof updateUserMut.mutateAsync>[0]["body"],
    success: string
  ) => {
    try {
      await updateUserMut.mutateAsync({ userId: target.id, body });
      toast.success("Admin action saved", success);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Could not update user";
      toast.error("Admin action failed", msg);
    }
  };

  return (
    <div className="min-h-screen bg-[var(--color-bg)] text-ink">
      <header className="border-b border-[var(--color-border)] px-6 md:px-10 py-5 flex items-center justify-between gap-4">
        <div className="flex items-center gap-3 min-w-0">
          <Link
            to="/"
            aria-label="Back to app"
            className="p-1.5 -ml-1.5 text-[var(--color-ink-muted)] hover:text-ink transition-colors"
          >
            <ArrowLeft size={16} strokeWidth={1.5} />
          </Link>
          <div>
            <p className="font-mono text-[10px] uppercase tracking-widest text-[var(--color-ink-muted)]">
              Admin
            </p>
            <h1 className="font-serif text-xl leading-tight truncate">
              Operations console
            </h1>
          </div>
        </div>
        <Link to="/settings" className="btn-ghost">
          Settings
        </Link>
      </header>

      <main className="mx-auto max-w-6xl px-6 md:px-10 py-10 flex flex-col gap-10">
        <section>
          <p className="font-mono text-[10px] uppercase tracking-widest text-[var(--color-ink-muted)]">
            01 / Product health
          </p>
          <div className="mt-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
            <StatTile label="Users" value={stats?.total_users ?? "..."} />
            <StatTile label="Documents" value={stats?.total_documents ?? "..."} />
            <StatTile
              label="Active today"
              value={stats?.daily_active_users ?? "..."}
            />
            <StatTile
              label="Requests today"
              value={stats?.total_requests_today ?? "..."}
            />
            <StatTile
              label="Storage"
              value={
                stats ? formatBytes(stats.total_storage_bytes) : "..."
              }
            />
          </div>
        </section>

        <section>
          <div className="flex flex-col md:flex-row md:items-end md:justify-between gap-4">
            <div>
              <p className="font-mono text-[10px] uppercase tracking-widest text-[var(--color-ink-muted)]">
                02 / Users
              </p>
              <h2 className="mt-2 font-serif text-2xl tracking-tight">
                Accounts and plans
              </h2>
            </div>
            <form onSubmit={onSearch} className="flex items-center gap-2">
              <label className="sr-only" htmlFor="admin-search">
                Search users
              </label>
              <input
                id="admin-search"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="Search email"
                className="w-56 bg-transparent border border-[var(--color-border)] px-3 py-2 text-sm outline-none focus:border-ink transition-colors"
                style={{ borderRadius: 6 }}
              />
              <button type="submit" className="btn-primary" style={{ padding: "9px 13px" }}>
                <Search size={12} strokeWidth={1.5} />
                <span>Search</span>
              </button>
            </form>
          </div>

          <div className="mt-5 overflow-x-auto border border-[var(--color-border)]" style={{ borderRadius: 8 }}>
            <table className="w-full min-w-[900px] text-left">
              <thead className="bg-[var(--color-bg-subtle)] border-b border-[var(--color-border)]">
                <tr className="font-mono text-[10px] uppercase tracking-widest text-[var(--color-ink-muted)]">
                  <th className="px-4 py-3 font-normal">Email</th>
                  <th className="px-4 py-3 font-normal">Plan</th>
                  <th className="px-4 py-3 font-normal">Usage</th>
                  <th className="px-4 py-3 font-normal">State</th>
                  <th className="px-4 py-3 font-normal">Actions</th>
                </tr>
              </thead>
              <tbody>
                {usersLoading ? (
                  <tr>
                    <td className="px-4 py-8 text-center" colSpan={5}>
                      <Loader2 className="mx-auto animate-spin" size={18} strokeWidth={1.5} />
                    </td>
                  </tr>
                ) : (usersPage?.users ?? []).length === 0 ? (
                  <tr>
                    <td className="px-4 py-8 text-center font-serif text-sm text-[var(--color-ink-muted)]" colSpan={5}>
                      No users found.
                    </td>
                  </tr>
                ) : (
                  usersPage?.users.map((target) => (
                    <tr key={target.id} className="border-b border-[var(--color-border-soft)] align-top">
                      <td className="px-4 py-4">
                        <p className="font-serif text-sm">{target.email}</p>
                        <p className="mt-1 font-mono text-[10px] uppercase tracking-widest text-[var(--color-ink-muted)]">
                          joined {formatDate(target.created_at)}
                        </p>
                      </td>
                      <td className="px-4 py-4">
                        <p className="font-serif text-sm">
                          {target.subscription_tier.toUpperCase()} / {target.subscription_status}
                        </p>
                        <p className="mt-1 font-mono text-[10px] uppercase tracking-widest text-[var(--color-ink-muted)]">
                          ends {formatDate(target.subscription_end)}
                        </p>
                      </td>
                      <td className="px-4 py-4">
                        <p className="font-serif text-sm">
                          {target.document_count} docs / {formatBytes(target.storage_bytes)}
                        </p>
                        <p className="mt-1 font-mono text-[10px] uppercase tracking-widest text-[var(--color-ink-muted)]">
                          {target.monthly_requests} monthly / {target.request_count} lifetime
                        </p>
                      </td>
                      <td className="px-4 py-4">
                        <p className="font-serif text-sm">
                          {target.is_active ? "Active" : "Disabled"}
                          {target.is_superuser ? " / Admin" : ""}
                        </p>
                      </td>
                      <td className="px-4 py-4">
                        <div className="flex flex-wrap items-center gap-2">
                          <ActionButton
                            label={target.subscription_tier === "pro" ? "Make Free" : "Give Pro"}
                            icon={<Crown size={12} strokeWidth={1.5} />}
                            disabled={updateUserMut.isPending}
                            onClick={() =>
                              void updateUser(
                                target,
                                {
                                  subscription_tier:
                                    target.subscription_tier === "pro" ? "free" : "pro",
                                },
                                "Plan updated."
                              )
                            }
                          />
                          <ActionButton
                            label={target.is_active ? "Disable" : "Enable"}
                            icon={<UserX size={12} strokeWidth={1.5} />}
                            disabled={updateUserMut.isPending}
                            onClick={() =>
                              void updateUser(
                                target,
                                { is_active: !target.is_active },
                                "Account access updated."
                              )
                            }
                          />
                          <ActionButton
                            label={target.is_superuser ? "Remove Admin" : "Make Admin"}
                            icon={
                              target.is_superuser ? (
                                <ShieldOff size={12} strokeWidth={1.5} />
                              ) : (
                                <ShieldCheck size={12} strokeWidth={1.5} />
                              )
                            }
                            disabled={updateUserMut.isPending || target.id === user?.id}
                            onClick={() =>
                              void updateUser(
                                target,
                                { is_superuser: !target.is_superuser },
                                "Admin access updated."
                              )
                            }
                          />
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          <div className="mt-4 flex items-center justify-between">
            <p className="font-mono text-[10px] uppercase tracking-widest text-[var(--color-ink-muted)]">
              Page {usersPage?.page ?? page} of {usersPage?.pages ?? 1}
            </p>
            <div className="flex items-center gap-2">
              <button
                type="button"
                className="btn-ghost"
                disabled={page <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
              >
                Previous
              </button>
              <button
                type="button"
                className="btn-ghost"
                disabled={page >= (usersPage?.pages ?? 1)}
                onClick={() => setPage((p) => p + 1)}
              >
                Next
              </button>
            </div>
          </div>
        </section>

        <section>
          <p className="font-mono text-[10px] uppercase tracking-widest text-[var(--color-ink-muted)]">
            03 / Failed indexing
          </p>
          <h2 className="mt-2 font-serif text-2xl tracking-tight">
            Documents needing attention
          </h2>
          <div className="mt-5 flex flex-col gap-2">
            {failedDocs.length === 0 ? (
              <p className="font-serif text-sm text-[var(--color-ink-muted)]">
                No failed documents.
              </p>
            ) : (
              failedDocs.map((doc) => (
                <div
                  key={doc.id}
                  className="border border-[var(--color-border)] bg-[var(--color-bg-subtle)] p-4"
                  style={{ borderRadius: 8 }}
                >
                  <div className="flex flex-col md:flex-row md:items-start md:justify-between gap-2">
                    <div className="min-w-0">
                      <p className="font-serif text-sm truncate">{doc.filename}</p>
                      <p className="mt-1 font-mono text-[10px] uppercase tracking-widest text-[var(--color-ink-muted)]">
                        {doc.user_email ?? doc.user_id} / {formatDate(doc.created_at)}
                      </p>
                    </div>
                    <p className="font-mono text-[10px] uppercase tracking-widest text-[var(--color-ink-muted)] shrink-0">
                      {doc.page_count ?? 0} pages / {doc.total_chunks ?? 0} chunks
                    </p>
                  </div>
                  <p className="mt-3 font-serif text-sm text-[var(--color-danger)]">
                    {doc.error_message ?? "Indexing failed without an error message."}
                  </p>
                </div>
              ))
            )}
          </div>
        </section>
      </main>
    </div>
  );
}

function StatTile({ label, value }: { label: string; value: string | number }) {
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

function ActionButton({
  label,
  icon,
  disabled,
  onClick,
}: {
  label: string;
  icon: ReactNode;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      className="btn-ghost inline-flex items-center gap-1.5"
      disabled={disabled}
      onClick={onClick}
    >
      {icon}
      <span>{label}</span>
    </button>
  );
}

function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  if (n < 1024 * 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} MB`;
  return `${(n / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function formatDate(value: string | null): string {
  if (!value) return "never";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "never";
  return date.toLocaleDateString();
}
