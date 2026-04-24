import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  createApiKey,
  createConversation,
  deleteConversation,
  deleteDocument,
  getConversation,
  getStats,
  listApiKeys,
  listConversations,
  listDocuments,
  renameConversation,
  revokeApiKey,
  updateDocument,
  uploadPdf,
  type ApiKeyCreateResponse,
  type ApiKeyListItem,
  type Conversation,
  type ConversationDetail,
  type DocumentOut,
  type StatsOut,
  type UploadResponse,
} from "./api";
import { useAuth } from "./auth";

const DOCS_KEY = ["documents"] as const;
const STATS_KEY = ["stats"] as const;
const CONVS_KEY = ["conversations"] as const;
const API_KEYS_KEY = ["api-keys"] as const;
const convKey = (id: string) => ["conversation", id] as const;

export function useDocuments() {
  const { token } = useAuth();
  return useQuery<DocumentOut[]>({
    queryKey: DOCS_KEY,
    queryFn: () => listDocuments(token!),
    enabled: !!token,
    staleTime: 10_000,
  });
}

export function useUploadMutation() {
  const { token } = useAuth();
  const qc = useQueryClient();
  return useMutation<UploadResponse, Error, File>({
    mutationFn: (file) => uploadPdf(token!, file),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: DOCS_KEY });
      qc.invalidateQueries({ queryKey: STATS_KEY });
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
      // Deleting a doc cascades to its conversations on the server.
      qc.invalidateQueries({ queryKey: CONVS_KEY });
    },
  });
}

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

/** Apply a server-sent title update to the local TanStack cache without refetching. */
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

export function useStats() {
  const { token } = useAuth();
  return useQuery<StatsOut>({
    queryKey: STATS_KEY,
    queryFn: () => getStats(token!),
    enabled: !!token,
    staleTime: 15_000,
  });
}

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

export function useRenameMutation() {
  const { token } = useAuth();
  const qc = useQueryClient();
  return useMutation<
    DocumentOut,
    Error,
    { docId: string; filename: string },
    { previous: DocumentOut[] | undefined }
  >({
    mutationFn: ({ docId, filename }) =>
      updateDocument(token!, docId, filename),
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
