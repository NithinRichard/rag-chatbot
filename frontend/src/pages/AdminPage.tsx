import { useState, type FormEvent, type ReactNode } from "react";
import { Link, Navigate } from "react-router-dom";
import {
  AlertCircle,
  ArrowLeft,
  Crown,
  FileWarning,
  Loader2,
  Search,
  ShieldCheck,
  ShieldOff,
  UserX,
} from "lucide-react";
import { motion } from "framer-motion";
import { useAuth } from "../lib/auth";
import {
  useAdminFailedDocuments,
  useAdminStats,
  useAdminUsers,
  useUpdateAdminUserMutation,
} from "../lib/queries";
import { useToast } from "../lib/toast";
import type { AdminUser } from "../lib/api";

const easeOut = [0.22, 1, 0.36, 1] as const;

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
      <header className="sticky top-0 z-10 backdrop-blur-md border-b border-[var(--color-border)] bg-[color-mix(in_srgb,var(--color-bg)_88%,transparent)] px-6 md:px-10 py-5 flex items-center justify-between gap-4">
        <div className="flex items-center gap-3 min-w-0">
          <Link
            to="/"
            aria-label="Back to app"
            className="inline-flex items-center justify-center size-7 -ml-1 text-[var(--color-ink-muted)] hover:text-ink border border-transparent hover:border-[var(--color-border)] transition-colors"
            style={{ borderRadius: 6 }}
          >
            <ArrowLeft size={15} strokeWidth={1.5} />
          </Link>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="size-1 bg-ink shrink-0" aria-hidden />
              <p className="font-mono text-[10px] uppercase tracking-[0.22em] text-[var(--color-ink-muted)]">
                Admin
              </p>
            </div>
            <h1 className="mt-1 font-serif text-xl leading-tight truncate">
              Operations console
            </h1>
          </div>
        </div>
        <Link
          to="/settings"
          className="btn-ghost inline-flex items-center gap-1.5 px-2.5 py-1.5 border border-[var(--color-border)] hover:border-ink transition-colors"
          style={{ borderRadius: 6 }}
        >
          Settings
        </Link>
      </header>

      <main className="mx-auto max-w-6xl px-6 md:px-10 py-10 flex flex-col gap-12">
        <AdminSection
          eyebrow="01 · Product health"
          title="Platform overview"
          description="Aggregate counts across all tenants."
        >
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
            <StatTile label="Users" value={stats?.total_users ?? "—"} />
            <StatTile label="Documents" value={stats?.total_documents ?? "—"} />
            <StatTile
              label="Active today"
              value={stats?.daily_active_users ?? "—"}
            />
            <StatTile
              label="Requests today"
              value={stats?.total_requests_today ?? "—"}
            />
            <StatTile
              label="Storage"
              value={stats ? formatBytes(stats.total_storage_bytes) : "—"}
            />
          </div>
        </AdminSection>

        <AdminSection
          eyebrow="02 · Users"
          title="Accounts and plans"
          description="Search by email, adjust tiers, and manage access."
        >
          <form onSubmit={onSearch} className="flex flex-wrap items-center gap-2">
            <label className="sr-only" htmlFor="admin-search">
              Search users
            </label>
            <input
              id="admin-search"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Search email…"
              className="w-full sm:w-56 bg-transparent border border-[var(--color-border)] px-3 py-2 text-sm outline-none focus:border-ink transition-colors text-ink"
              style={{ borderRadius: 6 }}
            />
            <motion.button
              type="submit"
              whileHover={{ y: -1 }}
              whileTap={{ scale: 0.97 }}
              className="btn-primary"
              style={{ padding: "9px 13px" }}
            >
              <Search size={12} strokeWidth={1.5} />
              <span>Search</span>
            </motion.button>
          </form>

          <div
            className="mt-5 overflow-x-auto border border-[var(--color-border)]"
            style={{ borderRadius: 10 }}
          >
            <table className="w-full min-w-[900px] text-left">
              <thead className="bg-[var(--color-bg-subtle)] border-b border-[var(--color-border)]">
                <tr className="font-mono text-[10px] uppercase tracking-[0.22em] text-[var(--color-ink-muted)]">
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
                    <td className="px-4 py-12 text-center" colSpan={5}>
                      <Loader2
                        className="mx-auto animate-spin text-[var(--color-ink-muted)]"
                        size={20}
                        strokeWidth={1.5}
                      />
                      <p className="mt-3 font-mono text-[10px] uppercase tracking-[0.22em] text-[var(--color-ink-muted)]">
                        Loading users…
                      </p>
                    </td>
                  </tr>
                ) : (usersPage?.users ?? []).length === 0 ? (
                  <tr>
                    <td
                      className="px-4 py-12 text-center font-serif text-sm text-[var(--color-ink-muted)]"
                      colSpan={5}
                    >
                      No users found.
                    </td>
                  </tr>
                ) : (
                  usersPage?.users.map((target) => (
                    <tr
                      key={target.id}
                      className="border-b border-[var(--color-border-soft)] align-top hover:bg-[var(--color-bg-subtle)] transition-colors"
                    >
                      <td className="px-4 py-4">
                        <p className="font-serif text-sm text-ink">{target.email}</p>
                        <p className="mt-1 font-mono text-[10px] uppercase tracking-[0.18em] text-[var(--color-ink-muted)]">
                          joined {formatDate(target.created_at)}
                        </p>
                      </td>
                      <td className="px-4 py-4">
                        <PlanPill tier={target.subscription_tier} />
                        <p className="mt-1 font-mono text-[10px] uppercase tracking-[0.18em] text-[var(--color-ink-muted)]">
                          {target.subscription_status.replace("_", " ")} · ends{" "}
                          {formatDate(target.subscription_end)}
                        </p>
                      </td>
                      <td className="px-4 py-4">
                        <p className="font-serif text-sm tabular-nums">
                          {target.document_count} docs · {formatBytes(target.storage_bytes)}
                        </p>
                        <p className="mt-1 font-mono text-[10px] uppercase tracking-[0.18em] text-[var(--color-ink-muted)]">
                          {target.monthly_requests} monthly · {target.request_count} lifetime
                        </p>
                      </td>
                      <td className="px-4 py-4">
                        <StatePill
                          active={target.is_active}
                          admin={target.is_superuser}
                        />
                      </td>
                      <td className="px-4 py-4">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <ActionButton
                            label={
                              target.subscription_tier === "pro"
                                ? "Make Free"
                                : "Give Pro"
                            }
                            icon={<Crown size={11} strokeWidth={1.5} />}
                            disabled={updateUserMut.isPending}
                            onClick={() =>
                              void updateUser(
                                target,
                                {
                                  subscription_tier:
                                    target.subscription_tier === "pro"
                                      ? "free"
                                      : "pro",
                                },
                                "Plan updated."
                              )
                            }
                          />
                          <ActionButton
                            label={target.is_active ? "Disable" : "Enable"}
                            icon={<UserX size={11} strokeWidth={1.5} />}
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
                            label={
                              target.is_superuser ? "Remove Admin" : "Make Admin"
                            }
                            icon={
                              target.is_superuser ? (
                                <ShieldOff size={11} strokeWidth={1.5} />
                              ) : (
                                <ShieldCheck size={11} strokeWidth={1.5} />
                              )
                            }
                            disabled={
                              updateUserMut.isPending || target.id === user?.id
                            }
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

          <div className="mt-4 flex items-center justify-between gap-4">
            <p className="font-mono text-[10px] uppercase tracking-[0.22em] text-[var(--color-ink-muted)] tabular-nums">
              Page {usersPage?.page ?? page} of {usersPage?.pages ?? 1}
            </p>
            <div className="flex items-center gap-2">
              <PaginationButton
                label="Previous"
                disabled={page <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
              />
              <PaginationButton
                label="Next"
                disabled={page >= (usersPage?.pages ?? 1)}
                onClick={() => setPage((p) => p + 1)}
              />
            </div>
          </div>
        </AdminSection>

        <AdminSection
          eyebrow="03 · Failed indexing"
          title="Documents needing attention"
          description="PDFs that failed during the background indexing worker."
          tone={failedDocs.length > 0 ? "danger" : "default"}
        >
          <div className="flex flex-col gap-2">
            {failedDocs.length === 0 ? (
              <div
                className="border border-[var(--color-border)] bg-[var(--color-bg-subtle)] p-5 flex items-center gap-3"
                style={{ borderRadius: 8 }}
              >
                <span
                  aria-hidden
                  className="inline-flex items-center justify-center size-9 border border-[var(--color-border)] bg-[var(--color-bg)] text-ink"
                  style={{ borderRadius: 8 }}
                >
                  <ShieldCheck size={15} strokeWidth={1.5} />
                </span>
                <p className="font-serif text-sm text-[var(--color-ink-muted)]">
                  No failed documents. The indexing queue is healthy.
                </p>
              </div>
            ) : (
              failedDocs.map((doc, idx) => (
                <motion.div
                  key={doc.id}
                  initial={{ opacity: 0, y: 6 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.3, ease: easeOut, delay: idx * 0.03 }}
                  className="border border-[color-mix(in_srgb,var(--color-danger)_35%,transparent)] bg-[color-mix(in_srgb,var(--color-danger)_5%,transparent)] p-4"
                  style={{ borderRadius: 8 }}
                >
                  <div className="flex flex-col md:flex-row md:items-start md:justify-between gap-2">
                    <div className="min-w-0 flex items-start gap-3">
                      <span
                        aria-hidden
                        className="inline-flex items-center justify-center size-8 shrink-0 border border-[color-mix(in_srgb,var(--color-danger)_40%,transparent)] text-[var(--color-danger)]"
                        style={{ borderRadius: 6 }}
                      >
                        <FileWarning size={14} strokeWidth={1.5} />
                      </span>
                      <div className="min-w-0">
                        <p className="font-serif text-sm truncate text-ink">
                          {doc.filename}
                        </p>
                        <p className="mt-1 font-mono text-[10px] uppercase tracking-[0.18em] text-[var(--color-ink-muted)]">
                          {doc.user_email ?? doc.user_id} · {formatDate(doc.created_at)}
                        </p>
                      </div>
                    </div>
                    <p className="font-mono text-[10px] uppercase tracking-[0.18em] text-[var(--color-ink-muted)] shrink-0 tabular-nums">
                      {doc.page_count ?? 0} pages · {doc.total_chunks ?? 0} chunks
                    </p>
                  </div>
                  <div className="mt-3 flex items-start gap-2 pl-11">
                    <AlertCircle
                      size={12}
                      strokeWidth={1.5}
                      className="mt-0.5 shrink-0 text-[var(--color-danger)]"
                      aria-hidden
                    />
                    <p className="font-serif text-sm text-[var(--color-danger)] leading-snug">
                      {doc.error_message ?? "Indexing failed without an error message."}
                    </p>
                  </div>
                </motion.div>
              ))
            )}
          </div>
        </AdminSection>
      </main>
    </div>
  );
}

function AdminSection({
  eyebrow,
  title,
  description,
  children,
  tone = "default",
}: {
  eyebrow: string;
  title: string;
  description?: string;
  children: ReactNode;
  tone?: "default" | "danger";
}) {
  const isDanger = tone === "danger";
  return (
    <motion.section
      initial={{ opacity: 0, y: 8 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, margin: "-80px" }}
      transition={{ duration: 0.35, ease: easeOut }}
    >
      <div className="flex items-baseline gap-3">
        <span
          aria-hidden
          className={[
            "inline-block size-1.5 translate-y-[-2px]",
            isDanger ? "bg-[var(--color-danger)]" : "bg-ink",
          ].join(" ")}
        />
        <p
          className={[
            "font-mono text-[10px] uppercase tracking-[0.22em]",
            isDanger ? "text-[var(--color-danger)]" : "text-[var(--color-ink-muted)]",
          ].join(" ")}
        >
          {eyebrow}
        </p>
        <span aria-hidden className="flex-1 h-px bg-[var(--color-border)]" />
      </div>
      <h2
        className={[
          "mt-3 font-serif text-2xl tracking-tight leading-tight",
          isDanger ? "text-[var(--color-danger)]" : "text-ink",
        ].join(" ")}
      >
        {title}
      </h2>
      {description && (
        <p className="mt-2 font-serif text-sm text-[var(--color-ink-muted)] leading-relaxed max-w-2xl">
          {description}
        </p>
      )}
      <div className="mt-6 flex flex-col gap-5">{children}</div>
    </motion.section>
  );
}

function StatTile({ label, value }: { label: string; value: string | number }) {
  return (
    <div
      className="border border-[var(--color-border)] bg-[var(--color-bg-subtle)] p-4 transition-colors hover:border-ink"
      style={{ borderRadius: 8 }}
    >
      <p className="font-mono text-[10px] uppercase tracking-[0.22em] text-[var(--color-ink-muted)]">
        {label}
      </p>
      <p className="mt-2 font-serif text-[1.75rem] leading-none tabular-nums tracking-tight">
        {value}
      </p>
    </div>
  );
}

function PlanPill({ tier }: { tier: string }) {
  const isPro = tier === "pro";
  return (
    <span
      className={[
        "inline-flex items-center gap-1 px-1.5 py-px font-mono text-[9.5px] uppercase tracking-[0.18em] border",
        isPro
          ? "border-ink bg-ink text-inverse"
          : "border-[var(--color-border)] text-[var(--color-ink-muted)]",
      ].join(" ")}
      style={{ borderRadius: 3 }}
    >
      {isPro && <Crown size={9} strokeWidth={1.75} aria-hidden />}
      {tier}
    </span>
  );
}

function StatePill({ active, admin }: { active: boolean; admin: boolean }) {
  return (
    <div className="flex flex-wrap gap-1.5">
      <span
        className={[
          "inline-flex px-1.5 py-px font-mono text-[9.5px] uppercase tracking-[0.18em] border",
          active
            ? "border-ink text-ink"
            : "border-[color-mix(in_srgb,var(--color-danger)_40%,transparent)] text-[var(--color-danger)]",
        ].join(" ")}
        style={{ borderRadius: 3 }}
      >
        {active ? "Active" : "Disabled"}
      </span>
      {admin && (
        <span
          className="inline-flex items-center gap-0.5 px-1.5 py-px font-mono text-[9.5px] uppercase tracking-[0.18em] border border-[var(--color-accent)] text-[var(--color-accent)]"
          style={{ borderRadius: 3 }}
        >
          <ShieldCheck size={9} strokeWidth={1.75} aria-hidden />
          Admin
        </span>
      )}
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
    <motion.button
      type="button"
      whileHover={disabled ? undefined : { y: -1 }}
      whileTap={disabled ? undefined : { scale: 0.97 }}
      className="inline-flex items-center gap-1 px-2 py-1 font-mono text-[10px] uppercase tracking-[0.18em] text-[var(--color-ink-muted)] border border-[var(--color-border)] hover:border-ink hover:text-ink transition-colors disabled:opacity-40"
      style={{ borderRadius: 4 }}
      disabled={disabled}
      onClick={onClick}
    >
      {icon}
      <span>{label}</span>
    </motion.button>
  );
}

function PaginationButton({
  label,
  disabled,
  onClick,
}: {
  label: string;
  disabled: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      className="px-2.5 py-1 font-mono text-[10px] uppercase tracking-[0.18em] text-[var(--color-ink-muted)] border border-[var(--color-border)] hover:border-ink hover:text-ink transition-colors disabled:opacity-40"
      style={{ borderRadius: 4 }}
      disabled={disabled}
      onClick={onClick}
    >
      {label}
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
