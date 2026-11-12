import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { AnimatePresence, motion } from "framer-motion";
import { FileText, LogOut, Menu, Moon, Plus, Search, Settings, ShieldCheck, Sun, Trash2, X } from "lucide-react";
import { DocumentList } from "../components/DocumentList";
import { DocumentIntelligencePanel } from "../components/DocumentIntelligencePanel";
import { FileUpload } from "../components/FileUpload";
import { ChatWindow, type ChatWindowHandle } from "../components/ChatWindow";
import { ConversationList } from "../components/ConversationList";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { useAuth } from "../lib/auth";
import {
  useApplyConversationTitle,
  useConversation,
  useConversations,
  useCreateConversationMutation,
  useDeleteConversationMutation,
  useDocumentIntelligence,
  useDocuments,
  useRetryDocumentIntelligenceMutation,
  useInvalidateConversation,
  useRenameConversationMutation,
  useStats,
} from "../lib/queries";
import { useChat } from "../hooks/useChat";
import { useHotkeys } from "../hooks/useHotkeys";
import { useTheme } from "../hooks/useTheme";
import { useToast } from "../lib/toast";
import { generateExecutiveBrief, apiRequestVerificationToken, type Conversation } from "../lib/api";
import { Loader2 } from "lucide-react";

export function DashboardPage() {
  // Only one hook here — the verify gate and the full dashboard live in
  // separate components so switching between them never changes hook order.
  const { user } = useAuth();
  if (user && !user.is_verified) {
    return <VerifyEmailGate />;
  }
  return <DashboardContent />;
}

function VerifyEmailGate() {
  const { user, logout, refreshUser } = useAuth();
  const toast = useToast();
  const [isResending, setIsResending] = useState(false);
  const [cooldown, setCooldown] = useState(0);

  useEffect(() => {
    if (cooldown <= 0) return;
    const timer = setTimeout(() => setCooldown(cooldown - 1), 1000);
    return () => clearTimeout(timer);
  }, [cooldown]);

  // The verification link usually opens in another tab. When the user comes
  // back to this one, refetch so the gate lifts without a manual refresh.
  useEffect(() => {
    const onFocus = () => void refreshUser();
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [refreshUser]);

  const handleResendVerification = async () => {
    if (!user?.email || cooldown > 0) return;
    setIsResending(true);
    try {
      await apiRequestVerificationToken(user.email);
      toast.success("Verification sent", "Check your inbox for the link.");
      setCooldown(60);
    } catch (err) {
      toast.error("Failed to resend", err instanceof Error ? err.message : "Error sending link.");
    } finally {
      setIsResending(false);
    }
  };

  return (
      <div className="min-h-screen w-full flex items-center justify-center p-6 bg-[var(--color-bg)]">
        <div className="absolute inset-0 grid-bg opacity-40" aria-hidden />
        <motion.div
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          className="relative w-full max-w-md p-8 rounded-2xl border border-[var(--color-border)] bg-[var(--color-bg-subtle)] shadow-xl flex flex-col items-center text-center"
        >
          <div className="size-16 rounded-full bg-ink/5 dark:bg-white/5 flex items-center justify-center mb-6">
            <ShieldCheck className="size-8 text-ink animate-pulse" />
          </div>

          <h1 className="font-serif text-3xl tracking-tight text-ink">Verify your email</h1>
          <p className="mt-4 font-serif text-sm text-[var(--color-ink-muted)] leading-relaxed">
            We've sent a verification link to <strong className="text-ink">{user?.email}</strong>. 
            Please check your inbox and click the link to activate your account.
          </p>

          <div className="w-full flex flex-col gap-3 mt-8">
            <button
              onClick={handleResendVerification}
              disabled={isResending || cooldown > 0}
              className="btn-primary w-full py-3 flex items-center justify-center gap-2"
            >
              {isResending ? (
                <>
                  <Loader2 className="size-4 animate-spin" />
                  <span>Sending…</span>
                </>
              ) : cooldown > 0 ? (
                <span>Resend available in {cooldown}s</span>
              ) : (
                <span>Resend verification email</span>
              )}
            </button>

            <button
              onClick={logout}
              className="btn-secondary w-full py-3 flex items-center justify-center gap-2"
            >
              <LogOut className="size-4" strokeWidth={1.5} />
              <span>Log out</span>
            </button>
          </div>
          
          <p className="mt-8 font-mono text-[9px] uppercase tracking-widest text-[var(--color-ink-muted)]">
            AI.Document.Search · Security
          </p>
        </motion.div>
      </div>
  );
}

function DashboardContent() {
  const { user, logout, token } = useAuth();
  const navigate = useNavigate();
  const toast = useToast();
  const [params, setParams] = useSearchParams();
  const { data: documents } = useDocuments();
  const { data: stats } = useStats();
  const { data: conversations = [], isLoading: convsLoading } = useConversations();
  const { theme, toggle: toggleTheme } = useTheme();
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState<Conversation | null>(null);
  const [briefPending, setBriefPending] = useState(false);

  const activeConvId = params.get("conv");
  const urlSearchAll = params.get("all") === "1";
  const urlDocId = urlSearchAll ? null : params.get("doc");

  const { data: activeConv } = useConversation(activeConvId);

  // Effective scope: prefer the active conversation's scope, fallback to URL.
  const scopeDocId = activeConv ? activeConv.doc_id : urlDocId;
  const scopeSearchAll = activeConv ? activeConv.search_all : urlSearchAll;

  const createConvMut = useCreateConversationMutation();
  const renameConvMut = useRenameConversationMutation();
  const deleteConvMut = useDeleteConversationMutation();
  const invalidateConv = useInvalidateConversation();
  const applyTitle = useApplyConversationTitle();

  const initialMessages = activeConv?.messages;

  const { messages, isStreaming, askQuestion, regenerate, stop } = useChat({
    conversationId: activeConvId,
    initialMessages,
    onTurnComplete: invalidateConv,
    onTitleUpdate: applyTitle,
  });

  const chatHandleRef = useRef<ChatWindowHandle | null>(null);
  const [pendingQuestion, setPendingQuestion] = useState<string | null>(null);

  const selectedDoc = useMemo(() => {
    if (!scopeDocId || !documents) return null;
    return documents.find((d) => d.id === scopeDocId) ?? null;
  }, [scopeDocId, documents]);

  const hasAny = (documents?.length ?? 0) > 0;
  const readyDocuments = documents?.filter((d) => d.status === "ready") ?? [];
  const disabled =
    !activeConvId &&
    (!scopeSearchAll || readyDocuments.length === 0) &&
    (!selectedDoc || selectedDoc.status !== "ready");

  // Document for which we should show auto-intelligence. The empty state
  // surfaces it when the user has a single doc in scope and the conversation
  // has no messages yet — exactly when "instant value" matters most.
  const intelligenceDocId = useMemo(() => {
    if (scopeSearchAll) return null;
    if (activeConv && activeConv.search_all) return null;
    return activeConv?.doc_id ?? scopeDocId ?? null;
  }, [activeConv, scopeDocId, scopeSearchAll]);
  const intelligenceDoc = useMemo(() => {
    if (!intelligenceDocId) return null;
    return documents?.find((d) => d.id === intelligenceDocId) ?? null;
  }, [documents, intelligenceDocId]);
  const { data: intelligence, isLoading: intelLoading } =
    useDocumentIntelligence(intelligenceDocId);
  const retryIntelMut = useRetryDocumentIntelligenceMutation();

  // Scope chosen by the UI (URL or active conv)
  const selectDocument = useCallback(
    (id: string) => {
      const next = new URLSearchParams(params);
      next.delete("all");
      next.delete("conv");
      next.set("doc", id);
      setParams(next, { replace: true });
      setDrawerOpen(false);
    },
    [params, setParams]
  );

  const toggleSearchAll = useCallback(() => {
    const next = new URLSearchParams(params);
    next.delete("conv");
    if (scopeSearchAll && !activeConvId) {
      next.delete("all");
    } else {
      next.set("all", "1");
      next.delete("doc");
    }
    setParams(next, { replace: true });
    setDrawerOpen(false);
  }, [params, scopeSearchAll, activeConvId, setParams]);

  const selectConversation = useCallback(
    (conv: Conversation) => {
      const next = new URLSearchParams(params);
      next.delete("doc");
      next.delete("all");
      next.set("conv", conv.id);
      setParams(next, { replace: true });
      setDrawerOpen(false);
    },
    [params, setParams]
  );

  const newChatInCurrentScope = useCallback(() => {
    const next = new URLSearchParams(params);
    next.delete("conv");
    if (scopeSearchAll) {
      next.set("all", "1");
      next.delete("doc");
    } else if (scopeDocId) {
      next.set("doc", scopeDocId);
      next.delete("all");
    }
    setParams(next, { replace: true });
  }, [params, scopeDocId, scopeSearchAll, setParams]);

  const handleSubmit = useCallback(
    async (q: string, options?: { mode?: "new" | "edit" }) => {
      const question = q.trim();
      if (!question) return;

      if (activeConvId) {
        askQuestion(question, options?.mode ? { mode: options.mode } : undefined);
        return;
      }

      // No active conv yet → create one, then ask.
      if (!scopeSearchAll && !scopeDocId) {
        toast.error(
          "Pick a scope first",
          "Choose a document or toggle Search all."
        );
        return;
      }

      try {
        const conv = await createConvMut.mutateAsync({
          doc_id: scopeSearchAll ? null : scopeDocId,
          search_all: scopeSearchAll,
        });
        setPendingQuestion(question);
        const next = new URLSearchParams(params);
        next.delete("doc");
        next.delete("all");
        next.set("conv", conv.id);
        setParams(next, { replace: true });
      } catch (err) {
        const msg = err instanceof Error ? err.message : "Could not start chat";
        toast.error("Chat failed", msg);
      }
    },
    [
      activeConvId,
      askQuestion,
      createConvMut,
      params,
      scopeDocId,
      scopeSearchAll,
      setParams,
      toast,
    ]
  );

  // Fire the queued question once the new conversation is live + hydrated.
  useEffect(() => {
    if (pendingQuestion && activeConvId && activeConv?.id === activeConvId) {
      const q = pendingQuestion;
      setPendingQuestion(null);
      askQuestion(q);
    }
  }, [pendingQuestion, activeConvId, activeConv, askQuestion]);

  const handleUploaded = useCallback(
    (newDocId: string) => selectDocument(newDocId),
    [selectDocument]
  );

  const handleDocDeleted = useCallback(
    (deletedId: string) => {
      if (scopeDocId !== deletedId && activeConv?.doc_id !== deletedId) return;
      const next = new URLSearchParams(params);
      next.delete("doc");
      next.delete("conv");
      setParams(next, { replace: true });
    },
    [scopeDocId, activeConv?.doc_id, params, setParams]
  );

  const onRenameConversation = useCallback(
    (convId: string, title: string) => {
      renameConvMut.mutate(
        { convId, title },
        {
          onError: (err) => {
            const msg = err instanceof Error ? err.message : "Rename failed";
            toast.error("Rename failed", msg);
          },
        }
      );
    },
    [renameConvMut, toast]
  );

  const onDeleteActiveConversation = useCallback(() => {
    if (!activeConvId) return;
    const conv = conversations.find((c) => c.id === activeConvId) ?? null;
    if (conv) setConfirmDelete(conv);
  }, [activeConvId, conversations]);

  const handleExecutiveBrief = useCallback(async () => {
    if (!activeConvId || !token || briefPending) return;
    setBriefPending(true);
    try {
      const b = await generateExecutiveBrief(token, activeConvId);
      navigate(`/brief/${b.id}`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Could not generate brief";
      toast.error("Brief failed", msg);
    } finally {
      setBriefPending(false);
    }
  }, [activeConvId, token, briefPending, navigate, toast]);

  const performDelete = useCallback(
    (conv: Conversation) => {
      deleteConvMut.mutate(conv.id, {
        onSuccess: () => {
          toast.success("Conversation deleted", conv.title);
          if (activeConvId === conv.id) {
            const next = new URLSearchParams(params);
            next.delete("conv");
            // Preserve scope so the user keeps context.
            if (conv.search_all) next.set("all", "1");
            else if (conv.doc_id) next.set("doc", conv.doc_id);
            setParams(next, { replace: true });
          }
        },
        onError: (err) => {
          const msg = err instanceof Error ? err.message : "Delete failed";
          toast.error("Delete failed", msg);
        },
        onSettled: () => setConfirmDelete(null),
      });
    },
    [activeConvId, deleteConvMut, params, setParams, toast]
  );

  const hotkeys = useMemo(
    () => [
      {
        key: "k",
        meta: true,
        handler: (e: KeyboardEvent) => {
          e.preventDefault();
          chatHandleRef.current?.focus();
        },
      },
      {
        key: "/",
        meta: true,
        handler: (e: KeyboardEvent) => {
          if (!hasAny) return;
          e.preventDefault();
          toggleSearchAll();
        },
      },
    ],
    [hasAny, toggleSearchAll]
  );
  useHotkeys(hotkeys);

  // Close the mobile drawer on Esc
  useEffect(() => {
    if (!drawerOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setDrawerOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [drawerOpen]);

  const title = activeConv
    ? activeConv.title
    : scopeSearchAll
      ? "Search all documents"
      : selectedDoc?.filename ?? "No document selected";
  const subtitle = activeConv
    ? activeConv.search_all
      ? `Search all · ${activeConv.message_count} messages`
      : `${activeConv.doc_filename ?? "Document"} · ${activeConv.message_count} messages`
    : scopeSearchAll
      ? `Cross-document · ${documents?.length ?? 0} indexed`
      : selectedDoc
        ? selectedDoc.status === "ready"
          ? `${selectedDoc.chunks} chunks indexed`
          : selectedDoc.status === "failed"
            ? selectedDoc.error_message ?? "Indexing failed"
            : "Indexing in background"
        : hasAny
          ? "Select a document or enable Search all"
          : "Upload a PDF to begin";
  const placeholder = disabled
    ? hasAny
      ? "Select a document first"
      : "Upload a PDF first"
    : scopeSearchAll
      ? "Ask across all your documents…"
      : "Ask a question about this document…";

  // Render the auto-intelligence panel in the chat's empty state when a
  // single document is in scope. The instant the worker finishes the second
  // pass, the SSE flips the query and this panel re-renders with content.
  const emptyStateContent = useMemo(() => {
    if (!intelligenceDoc || intelligenceDoc.status !== "ready") return undefined;
    const intelStatus = intelligence?.status ?? intelligenceDoc.intelligence_status;
    if (intelStatus === "not_started" || intelStatus === "skipped") {
      return undefined;
    }
    return (
      <div className="mx-auto max-w-3xl">
        <DocumentIntelligencePanel
          filename={intelligenceDoc.filename}
          docId={intelligenceDoc.id}
          data={intelligence}
          isLoading={intelLoading}
          onAskQuestion={(q) => void handleSubmit(q)}
          onRetry={() => {
            retryIntelMut.mutate({ docId: intelligenceDoc.id });
          }}
          isRetrying={retryIntelMut.isPending}
        />
      </div>
    );
  }, [
    intelligenceDoc,
    intelligence,
    intelLoading,
    handleSubmit,
    retryIntelMut,
  ]);

  const headerRight = (
    <div className="flex items-center gap-2">
      {(scopeDocId || scopeSearchAll) && (
        <button
          type="button"
          onClick={newChatInCurrentScope}
          className="btn-ghost inline-flex items-center gap-1.5"
          title="New chat"
        >
          <Plus size={12} strokeWidth={1.5} />
          <span>New chat</span>
        </button>
      )}
      {activeConvId && hasAny && (
        <button
          type="button"
          onClick={() => void handleExecutiveBrief()}
          disabled={
            briefPending || isStreaming || !token || createConvMut.isPending
          }
          className="btn-ghost inline-flex items-center gap-1.5"
          title="One-page brief with decisions, risks, deadlines & citations"
        >
          <FileText size={12} strokeWidth={1.5} />
          <span className="hidden sm:inline">Executive brief</span>
        </button>
      )}
      {activeConvId && (
        <button
          type="button"
          onClick={onDeleteActiveConversation}
          className="btn-ghost inline-flex items-center gap-1.5"
          title="Delete this chat"
        >
          <Trash2 size={12} strokeWidth={1.5} />
          <span>Delete</span>
        </button>
      )}
    </div>
  );

  const sidebar = (
    <>
      <div className="flex items-center justify-between px-5 py-5 border-b border-[var(--color-border)]">
        <div className="flex items-center gap-3 min-w-0">
          <div className="size-2 bg-ink shrink-0" aria-hidden />
          <div className="min-w-0">
            <p className="font-mono text-[10px] uppercase tracking-widest">
              AI.Document.Search
            </p>
            <p
              className="font-serif text-xs text-[var(--color-ink-muted)] truncate mt-0.5"
              title={user?.email}
            >
              {user?.email ?? "Signed in"}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={toggleTheme}
            aria-label={
              theme === "dark" ? "Switch to light theme" : "Switch to dark theme"
            }
            title={theme === "dark" ? "Light" : "Dark"}
            className="p-1.5 text-[var(--color-ink-muted)] hover:text-ink transition-colors"
          >
            {theme === "dark" ? (
              <Sun size={15} strokeWidth={1.5} />
            ) : (
              <Moon size={15} strokeWidth={1.5} />
            )}
          </button>
          <Link
            to="/search"
            aria-label="Prior work search"
            title="Prior work search"
            className="p-1.5 text-[var(--color-ink-muted)] hover:text-ink transition-colors"
          >
            <Search size={15} strokeWidth={1.5} />
          </Link>
          <Link
            to="/settings"
            aria-label="Settings"
            title="Settings"
            className="p-1.5 text-[var(--color-ink-muted)] hover:text-ink transition-colors"
          >
            <Settings size={15} strokeWidth={1.5} />
          </Link>
          {user?.is_superuser && (
            <Link
              to="/admin"
              aria-label="Admin"
              title="Admin"
              className="p-1.5 text-[var(--color-ink-muted)] hover:text-ink transition-colors"
            >
              <ShieldCheck size={15} strokeWidth={1.5} />
            </Link>
          )}
          <button
            onClick={logout}
            aria-label="Sign out"
            title="Sign out"
            className="p-1.5 text-[var(--color-ink-muted)] hover:text-ink transition-colors"
          >
            <LogOut size={15} strokeWidth={1.5} />
          </button>
        </div>
      </div>

      <div className="p-5 border-b border-[var(--color-border)]">
        <p className="font-mono text-[10px] uppercase tracking-widest text-[var(--color-ink-muted)] mb-3">
          01 · Upload
        </p>
        <FileUpload onUploaded={handleUploaded} />
      </div>

      <div className="p-5 border-b border-[var(--color-border)]">
        <p className="font-mono text-[10px] uppercase tracking-widest text-[var(--color-ink-muted)] mb-3">
          02 · My vault
        </p>
        <DocumentList
          selectedDocId={scopeDocId}
          searchAll={scopeSearchAll}
          onSelect={selectDocument}
          onSearchAll={toggleSearchAll}
          onDeleted={handleDocDeleted}
        />
      </div>

      <div className="flex-1 min-h-0 border-b border-[var(--color-border)]">
        <ConversationList
          conversations={conversations}
          activeId={activeConvId}
          isLoading={convsLoading}
          onSelect={selectConversation}
          onNewChat={newChatInCurrentScope}
          onRename={onRenameConversation}
          onDelete={(conv) => setConfirmDelete(conv)}
        />
      </div>

      <div className="px-5 py-4">
        <div className="flex items-center justify-between gap-3">
          <p className="font-mono text-[9px] uppercase tracking-[0.22em] text-[var(--color-ink-muted)]">
            {stats
              ? `${stats.documents} ${stats.documents === 1 ? "doc" : "docs"} · ${formatBytes(stats.bytes)}`
              : "Private vault · Citations on every answer"}
          </p>
          {stats && (
            <p className="font-mono text-[9px] uppercase tracking-[0.22em] text-[var(--color-ink-muted)]">
              {stats.chunks.toLocaleString()} chunks
            </p>
          )}
        </div>
      </div>
    </>
  );

  return (
    <div className="h-screen w-screen bg-[var(--color-bg)] flex">
      {/* Desktop sidebar */}
      <aside className="hidden md:flex flex-col w-[340px] shrink-0 border-r border-[var(--color-border)] bg-[var(--color-bg)] overflow-hidden">
        {sidebar}
      </aside>

      {/* Mobile drawer */}
      <AnimatePresence>
        {drawerOpen && (
          <>
            <motion.div
              key="drawer-backdrop"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.15 }}
              className="md:hidden fixed inset-0 z-40 bg-black/50"
              onClick={() => setDrawerOpen(false)}
              aria-hidden
            />
            <motion.aside
              key="drawer"
              initial={{ x: "-100%" }}
              animate={{ x: 0 }}
              exit={{ x: "-100%" }}
              transition={{ duration: 0.25, ease: [0.22, 1, 0.36, 1] }}
              className="md:hidden fixed inset-y-0 left-0 z-50 w-[85vw] max-w-[360px] flex flex-col border-r border-[var(--color-border)] bg-[var(--color-bg)] shadow-[8px_0_32px_rgba(0,0,0,0.25)]"
              role="dialog"
              aria-modal="true"
              aria-label="Navigation"
            >
              <button
                type="button"
                onClick={() => setDrawerOpen(false)}
                aria-label="Close navigation"
                className="absolute top-3 right-3 p-1.5 text-[var(--color-ink-muted)] hover:text-ink transition-colors"
              >
                <X size={16} strokeWidth={1.5} />
              </button>
              {sidebar}
            </motion.aside>
          </>
        )}
      </AnimatePresence>

      <main className="flex-1 min-w-0">
        <ChatWindow
          title={title}
          subtitle={subtitle}
          messages={messages}
          isStreaming={isStreaming}
          disabled={disabled || createConvMut.isPending}
          placeholder={placeholder}
          searchAll={scopeSearchAll}
          onSubmit={handleSubmit}
          onStop={stop}
          onRegenerate={activeConvId ? regenerate : undefined}
          headerRight={headerRight}
          handleRef={chatHandleRef}
          emptyStateContent={emptyStateContent}
          hasDocuments={hasAny}
          leftSlot={
            <button
              type="button"
              onClick={() => setDrawerOpen(true)}
              aria-label="Open navigation"
              className="md:hidden p-1.5 -ml-1.5 text-[var(--color-ink-muted)] hover:text-ink transition-colors"
            >
              <Menu size={18} strokeWidth={1.5} />
            </button>
          }
        />
      </main>

      <ConfirmDialog
        open={!!confirmDelete}
        title="Delete conversation"
        description={
          confirmDelete
            ? `Delete "${confirmDelete.title}"? This cannot be undone.`
            : ""
        }
        confirmLabel="Delete"
        isConfirming={deleteConvMut.isPending}
        onConfirm={() => confirmDelete && performDelete(confirmDelete)}
        onCancel={() => setConfirmDelete(null)}
      />
    </div>
  );
}

function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  if (n < 1024 * 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} MB`;
  return `${(n / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}
