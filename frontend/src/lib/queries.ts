import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  cancelBilling,
  confirmBillingPayment,
  addCollectionMember,
  createApiKey,
  createCheckout,
  createConversation,
  deleteConversation,
  deleteAccount,
  deleteDocument,
  getBillingStatus,
  getAdminStats,
  getConversation,
  getDocumentIntelligence,
  retryDocumentIntelligence,
  getStats,
  listAdminFailedDocuments,
  listAdminUsers,
  listBillingPayments,
  listApiKeys,
  listCollectionMembers,
  listCollections,
  listConversations,
  listDocuments,
  listShares,
  removeCollectionMember,
  searchCollection,
  sendFeedback,
  renameConversation,
  revokeShare,
  revokeApiKey,
  updateDocument,
  updateAdminUser,
  uploadPdf,
  type AdminFailedDocument,
  type AdminStats,
  type AdminUser,
  type AdminUsersPage,
  type ApiKeyCreateResponse,
  type ApiKeyListItem,
  type BillingPayment,
  type BillingStatus,
  type CollectionMember,
  type CollectionOut,
  type FeedbackBody,
  type FeedbackResult,
  type SearchBody,
  type SearchResult,
  type Conversation,
  type ConversationDetail,
  type DocumentIntelligenceOut,
  type DocumentOut,
  type ShareListItem,
  type StatsOut,
  type UploadResponse,
  API_BASE,
} from "./api";
import { useAuth } from "./auth";
import { fetchEventSource } from "@microsoft/fetch-event-source";

const DOCS_KEY = ["documents"] as const;
const STATS_KEY = ["stats"] as const;
const CONVS_KEY = ["conversations"] as const;
const intelKey = (docId: string) => ["document-intelligence", docId] as const;
const API_KEYS_KEY = ["api-keys"] as const;
const COLLECTIONS_KEY = ["collections"] as const;
const membersKey = (id: string) => ["collection-members", id] as const;
const BILLING_KEY = ["billing-status"] as const;
const BILLING_PAYMENTS_KEY = ["billing-payments"] as const;
const SHARES_KEY = ["shares"] as const;
const ADMIN_STATS_KEY = ["admin", "stats"] as const;
const ADMIN_USERS_KEY = ["admin", "users"] as const;
const ADMIN_FAILED_DOCS_KEY = ["admin", "failed-documents"] as const;
const convKey = (id: string) => ["conversation", id] as const;

// ── SSE helper ───────────────────────────────────────────────────────────────

/**
 * Opens an SSE stream for a single document's processing status.
 * Returns a cleanup function — call it to abort the stream.
 *
 * The backend pushes updates whenever either indexing status OR auto-
 * intelligence status changes, and closes the stream once both reach a
 * terminal state (or indexing failed).
 */
function streamDocumentStatus(
  token: string,
  docId: string,
  onUpdate: (data: Partial<DocumentOut>) => void,
  onDone: () => void,
): () => void {
  const controller = new AbortController();
  let closed = false;

  const close = () => {
    if (!closed) {
      closed = true;
      controller.abort();
    }
  };

  fetchEventSource(`${API_BASE}/documents/${docId}/status/stream`, {
    headers: { Authorization: `Bearer ${token}` },
    signal: controller.signal,

    onmessage(ev) {
      if (!ev.data || ev.data.startsWith(":")) return; // skip SSE comments
      try {
        const payload = JSON.parse(ev.data) as Partial<DocumentOut> & {
          error?: string;
        };
        onUpdate(payload);
      } catch {
        // skip malformed frames
      }
    },

    onerror() {
      onDone();
      close();
      throw new Error("SSE closed"); // prevents fetchEventSource auto-retry
    },

    onclose() {
      onDone();
      close();
    },
  });

  return close;
}

// ── Documents ────────────────────────────────────────────────────────────────

/**
 * Lists all documents for the current user.
 * No polling — status updates are pushed via SSE when a file is uploading.
 * A one-time refetch happens when an SSE stream closes (doc ready/failed).
 */
export function useDocuments() {
  const { token } = useAuth();
  return useQuery<DocumentOut[]>({
    queryKey: DOCS_KEY,
    queryFn: () => listDocuments(token!),
    enabled: !!token,
    refetchInterval: false, // no polling
    staleTime: 30_000,
  });
}

export function useUploadMutation() {
  const { token } = useAuth();
  const qc = useQueryClient();

  return useMutation<UploadResponse, Error, File>({
    mutationFn: (file) => uploadPdf(token!, file),

    onSuccess: (res) => {
      // 1. Optimistically insert the new doc as "queued" so the UI updates
      //    immediately without waiting for a refetch.
      qc.setQueryData<DocumentOut[]>(DOCS_KEY, (prev) =>
        prev
          ? [
              ...prev,
              {
                id: res.doc_id,
                filename: res.filename,
                status: "queued" as const,
                chunks: 0,
                indexed_chunks: 0,
                total_chunks: null,
                page_count: null,
                char_count: null,
                intelligence_status: "pending" as const,
                error_message: null,
                created_at: new Date().toISOString(),
              },
            ]
          : prev
      );
      qc.invalidateQueries({ queryKey: STATS_KEY });

      let lastIntelStatus: string | undefined;

      // 2. Open an SSE stream for this document only.
      //    The backend pushes status changes; we patch the cache in-place.
      const cleanup = streamDocumentStatus(
        token!,
        res.doc_id,

        (data) => {
          qc.setQueryData<DocumentOut[]>(DOCS_KEY, (prev) =>
            prev?.map((d) => (d.id === res.doc_id ? { ...d, ...data } : d))
          );

          // Refresh the auto-intelligence query whenever its status changes.
          // We don't ship the payload on the SSE — small wire format and the
          // UI fetches it on demand once status flips to "ready".
          if (
            data.intelligence_status &&
            data.intelligence_status !== lastIntelStatus
          ) {
            lastIntelStatus = data.intelligence_status;
            qc.invalidateQueries({ queryKey: intelKey(res.doc_id) });
          }
        },

        () => {
          qc.invalidateQueries({ queryKey: DOCS_KEY });
          qc.invalidateQueries({ queryKey: STATS_KEY });
          qc.invalidateQueries({ queryKey: intelKey(res.doc_id) });
          cleanup();
        }
      );
    },
  });
}

export function useDeleteMutation() {
  const { token } = useAuth();
  const qc = useQueryClient();
  return useMutation<void, Error, string>({
    mutationFn: (docId) => deleteDocument(token!, docId),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: DOCS_KEY });
      qc.invalidateQueries({ queryKey: STATS_KEY });
      qc.invalidateQueries({ queryKey: CONVS_KEY });
    },
  });
}

// ── Conversations ─────────────────────────────────────────────────────────────

export function useConversations() {
  const { token } = useAuth();
  return useQuery<Conversation[]>({
    queryKey: CONVS_KEY,
    queryFn: () => listConversations(token!),
    enabled: !!token,
    staleTime: 10_000,
  });
}

export function useConversation(convId: string | null) {
  const { token } = useAuth();
  return useQuery<ConversationDetail>({
    queryKey: convId ? convKey(convId) : ["conversation", "__none__"],
    queryFn: () => getConversation(token!, convId!),
    enabled: !!token && !!convId,
    staleTime: 5_000,
  });
}

export function useCreateConversationMutation() {
  const { token } = useAuth();
  const qc = useQueryClient();
  return useMutation<
    Conversation,
    Error,
    { doc_id?: string | null; search_all?: boolean }
  >({
    mutationFn: (body) => createConversation(token!, body),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: CONVS_KEY });
    },
  });
}

export function useRenameConversationMutation() {
  const { token } = useAuth();
  const qc = useQueryClient();
  return useMutation<
    Conversation,
    Error,
    { convId: string; title: string },
    { previous: Conversation[] | undefined }
  >({
    mutationFn: ({ convId, title }) => renameConversation(token!, convId, title),
    onMutate: async ({ convId, title }) => {
      await qc.cancelQueries({ queryKey: CONVS_KEY });
      const previous = qc.getQueryData<Conversation[]>(CONVS_KEY);
      if (previous) {
        qc.setQueryData<Conversation[]>(
          CONVS_KEY,
          previous.map((c) => (c.id === convId ? { ...c, title } : c))
        );
      }
      return { previous };
    },
    onError: (_err, _vars, ctx) => {
      if (ctx?.previous) qc.setQueryData(CONVS_KEY, ctx.previous);
    },
    onSettled: (_data, _err, { convId }) => {
      qc.invalidateQueries({ queryKey: CONVS_KEY });
      qc.invalidateQueries({ queryKey: convKey(convId) });
    },
  });
}

export function useDeleteConversationMutation() {
  const { token } = useAuth();
  const qc = useQueryClient();
  return useMutation<void, Error, string>({
    mutationFn: (convId) => deleteConversation(token!, convId),
    onSuccess: (_data, convId) => {
      qc.invalidateQueries({ queryKey: CONVS_KEY });
      qc.removeQueries({ queryKey: convKey(convId) });
    },
  });
}

export function useInvalidateConversation() {
  const qc = useQueryClient();
  return (convId: string) => {
    qc.invalidateQueries({ queryKey: convKey(convId) });
    qc.invalidateQueries({ queryKey: CONVS_KEY });
  };
}

export function useApplyConversationTitle() {
  const qc = useQueryClient();
  return (convId: string, title: string) => {
    qc.setQueryData<Conversation[]>(CONVS_KEY, (prev) =>
      prev
        ? prev.map((c) => (c.id === convId ? { ...c, title } : c))
        : prev
    );
    qc.setQueryData<ConversationDetail>(convKey(convId), (prev) =>
      prev ? { ...prev, title } : prev
    );
  };
}

// ── Stats ────────────────────────────────────────────────────────────────────

export function useStats() {
  const { token } = useAuth();
  return useQuery<StatsOut>({
    queryKey: STATS_KEY,
    queryFn: () => getStats(token!),
    enabled: !!token,
    staleTime: 15_000,
  });
}

// ── Collections + retrieval-only search ──────────────────────────────────────

export function useCollections() {
  const { token } = useAuth();
  return useQuery<CollectionOut[]>({
    queryKey: COLLECTIONS_KEY,
    queryFn: () => listCollections(token!),
    enabled: !!token,
    staleTime: 60_000,
  });
}

/**
 * One explicit search. A mutation rather than a query on purpose: retrieval
 * costs an embedding plus an index lookup and runs ~0.44 s warm, so it must
 * fire when the user asks for it and never on keystroke.
 */
export function useSearchMutation() {
  const { token } = useAuth();
  return useMutation<SearchResult, Error, SearchBody>({
    mutationFn: (body) => searchCollection(token!, body),
  });
}

/** Who may read one collection. Owner-only; a member gets a 404. */
export function useCollectionMembers(collectionId: string | null) {
  const { token } = useAuth();
  return useQuery<CollectionMember[]>({
    queryKey: membersKey(collectionId ?? ""),
    queryFn: () => listCollectionMembers(token!, collectionId!),
    enabled: !!token && !!collectionId,
    staleTime: 30_000,
    // A member asking for a roster they cannot see gets a 404, which is the
    // intended answer. Retrying would produce the same 404 three times and
    // delay the page settling.
    retry: false,
  });
}

export function useAddMemberMutation(collectionId: string | null) {
  const { token } = useAuth();
  const qc = useQueryClient();
  return useMutation<CollectionMember, Error, { email: string }>({
    mutationFn: ({ email }) => addCollectionMember(token!, collectionId!, email),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: membersKey(collectionId ?? "") });
      // `member_count` lives on the collection row, so the corpus listing is
      // stale until it refetches.
      qc.invalidateQueries({ queryKey: COLLECTIONS_KEY });
    },
  });
}

export function useRemoveMemberMutation(collectionId: string | null) {
  const { token } = useAuth();
  const qc = useQueryClient();
  return useMutation<void, Error, { memberId: string }>({
    mutationFn: ({ memberId }) =>
      removeCollectionMember(token!, collectionId!, memberId),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: membersKey(collectionId ?? "") });
      qc.invalidateQueries({ queryKey: COLLECTIONS_KEY });
    },
  });
}

/**
 * Record a verdict on one returned hit.
 *
 * Deliberately not optimistic. The one failure mode that matters here is a
 * label the reader believes exists and does not, so the row only shows a
 * verdict as recorded once the server has said so.
 */
export function useFeedbackMutation() {
  const { token } = useAuth();
  return useMutation<FeedbackResult, Error, FeedbackBody>({
    mutationFn: (body) => sendFeedback(token!, body),
  });
}

// ── API Keys ─────────────────────────────────────────────────────────────────

export function useApiKeys() {
  const { token } = useAuth();
  return useQuery<ApiKeyListItem[]>({
    queryKey: API_KEYS_KEY,
    queryFn: () => listApiKeys(token!),
    enabled: !!token,
    staleTime: 5_000,
  });
}

export function useCreateApiKeyMutation() {
  const { token } = useAuth();
  const qc = useQueryClient();
  return useMutation<ApiKeyCreateResponse, Error, { name: string }>({
    mutationFn: ({ name }) => createApiKey(token!, name),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: API_KEYS_KEY });
    },
  });
}

export function useRevokeApiKeyMutation() {
  const { token } = useAuth();
  const qc = useQueryClient();
  return useMutation<void, Error, { keyId: string }>({
    mutationFn: ({ keyId }) => revokeApiKey(token!, keyId),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: API_KEYS_KEY });
    },
  });
}

// ── Billing ──────────────────────────────────────────────────────────────────

export function useBillingStatus() {
  const { token } = useAuth();
  return useQuery<BillingStatus>({
    queryKey: BILLING_KEY,
    queryFn: () => getBillingStatus(token!),
    enabled: !!token,
    staleTime: 10_000,
  });
}

export function useBillingPayments() {
  const { token } = useAuth();
  return useQuery<BillingPayment[]>({
    queryKey: BILLING_PAYMENTS_KEY,
    queryFn: () => listBillingPayments(token!),
    enabled: !!token,
    staleTime: 10_000,
  });
}

export function useStartCheckoutMutation() {
  const { token } = useAuth();
  const qc = useQueryClient();
  return useMutation<{ url: string }, Error>({
    mutationFn: () => createCheckout(token!),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: BILLING_PAYMENTS_KEY });
    },
  });
}

export function useCancelBillingMutation() {
  const { token } = useAuth();
  const qc = useQueryClient();
  return useMutation<BillingStatus, Error>({
    mutationFn: () => cancelBilling(token!),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: BILLING_KEY });
      qc.invalidateQueries({ queryKey: BILLING_PAYMENTS_KEY });
    },
  });
}

export function useConfirmBillingMutation() {
  const { token } = useAuth();
  const qc = useQueryClient();
  return useMutation<BillingStatus, Error, { razorpayPaymentId: string }>({
    mutationFn: ({ razorpayPaymentId }) =>
      confirmBillingPayment(token!, razorpayPaymentId),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: BILLING_KEY });
      qc.invalidateQueries({ queryKey: BILLING_PAYMENTS_KEY });
    },
  });
}

// ── Shares ───────────────────────────────────────────────────────────────────

export function useShares() {
  const { token } = useAuth();
  return useQuery<ShareListItem[]>({
    queryKey: SHARES_KEY,
    queryFn: () => listShares(token!),
    enabled: !!token,
    staleTime: 10_000,
  });
}

export function useRevokeShareMutation() {
  const { token } = useAuth();
  const qc = useQueryClient();
  return useMutation<void, Error, { shareId: string }>({
    mutationFn: ({ shareId }) => revokeShare(token!, shareId),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: SHARES_KEY });
    },
  });
}

// ── Account ──────────────────────────────────────────────────────────────────

export function useDeleteAccountMutation() {
  const { token } = useAuth();
  return useMutation<void, Error>({
    mutationFn: () => deleteAccount(token!),
  });
}

// ── Admin ────────────────────────────────────────────────────────────────────

export function useAdminStats() {
  const { token, user } = useAuth();
  return useQuery<AdminStats>({
    queryKey: ADMIN_STATS_KEY,
    queryFn: () => getAdminStats(token!),
    enabled: !!token && !!user?.is_superuser,
    staleTime: 15_000,
  });
}

export function useAdminUsers(page: number, search: string) {
  const { token, user } = useAuth();
  return useQuery<AdminUsersPage>({
    queryKey: [...ADMIN_USERS_KEY, page, search],
    queryFn: () => listAdminUsers(token!, { page, search }),
    enabled: !!token && !!user?.is_superuser,
    staleTime: 10_000,
  });
}

export function useAdminFailedDocuments() {
  const { token, user } = useAuth();
  return useQuery<AdminFailedDocument[]>({
    queryKey: ADMIN_FAILED_DOCS_KEY,
    queryFn: () => listAdminFailedDocuments(token!),
    enabled: !!token && !!user?.is_superuser,
    staleTime: 10_000,
  });
}

export function useUpdateAdminUserMutation() {
  const { token } = useAuth();
  const qc = useQueryClient();
  return useMutation<
    AdminUser,
    Error,
    {
      userId: string;
      body: Partial<
        Pick<
          AdminUser,
          | "is_active"
          | "is_superuser"
          | "subscription_tier"
          | "subscription_status"
        >
      >;
    }
  >({
    mutationFn: ({ userId, body }) => updateAdminUser(token!, userId, body),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ADMIN_USERS_KEY });
      qc.invalidateQueries({ queryKey: ADMIN_STATS_KEY });
    },
  });
}

// ── Document intelligence ────────────────────────────────────────────────────

/**
 * Fetches the auto-generated intelligence payload for a single document.
 *
 * Disabled when no docId is selected. Re-runs whenever the SSE invalidates
 * the key (see `streamDocumentStatus` → `useUploadMutation`), so the panel
 * lights up the instant the worker finishes the second pass.
 *
 * Polls every 3s while the backend is still pending/processing so users who
 * reload the page mid-job still see the panel come to life.
 */
export function useDocumentIntelligence(docId: string | null) {
  const { token } = useAuth();
  return useQuery<DocumentIntelligenceOut>({
    queryKey: docId ? intelKey(docId) : ["document-intelligence", "__none__"],
    queryFn: () => getDocumentIntelligence(token!, docId!),
    enabled: !!token && !!docId,
    staleTime: 5_000,
    retry: false,
    refetchInterval: (query) => {
      const data = query.state.data as DocumentIntelligenceOut | undefined;
      if (!data) return false;
      return data.status === "pending" || data.status === "processing"
        ? 3_000
        : false;
    },
  });
}

/**
 * Re-runs the auto-intelligence pass for a document that previously failed.
 * Optimistically flips the cached status to "pending" so the panel switches
 * to its loading state immediately while the worker picks the job up.
 */
export function useRetryDocumentIntelligenceMutation() {
  const { token } = useAuth();
  const qc = useQueryClient();
  return useMutation<DocumentIntelligenceOut, Error, { docId: string }>({
    mutationFn: ({ docId }) => retryDocumentIntelligence(token!, docId),
    onSuccess: (data, { docId }) => {
      qc.setQueryData<DocumentIntelligenceOut>(intelKey(docId), data);
      qc.invalidateQueries({ queryKey: DOCS_KEY });
    },
  });
}

export function useRenameMutation() {
  const { token } = useAuth();
  const qc = useQueryClient();
  return useMutation<
    DocumentOut,
    Error,
    { docId: string; filename: string },
    { previous: DocumentOut[] | undefined }
  >({
    mutationFn: ({ docId, filename }) => updateDocument(token!, docId, filename),
    onMutate: async ({ docId, filename }) => {
      await qc.cancelQueries({ queryKey: DOCS_KEY });
      const previous = qc.getQueryData<DocumentOut[]>(DOCS_KEY);
      if (previous) {
        qc.setQueryData<DocumentOut[]>(
          DOCS_KEY,
          previous.map((d) => (d.id === docId ? { ...d, filename } : d))
        );
      }
      return { previous };
    },
    onError: (_err, _vars, ctx) => {
      if (ctx?.previous) qc.setQueryData(DOCS_KEY, ctx.previous);
    },
    onSettled: () => {
      qc.invalidateQueries({ queryKey: DOCS_KEY });
    },
  });
}