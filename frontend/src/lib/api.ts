export const API_BASE = import.meta.env.VITE_API_BASE ?? "/api";

export interface User {
  id: string;
  email: string;
  is_active: boolean;
  is_superuser: boolean;
  is_verified: boolean;
}

export interface UploadResponse {
  doc_id: string;
  filename: string;
  chunks: number;
  status: string;
}

export type IntelligenceStatus =
  | "pending"
  | "processing"
  | "ready"
  | "failed"
  | "not_started"
  | "skipped";

export interface DocumentOut {
  id: string;
  filename: string;
  chunks: number;
  status: "queued" | "processing" | "ready" | "failed" | string;
  error_message: string | null;
  page_count: number | null;
  char_count: number | null;
  indexed_chunks: number;
  total_chunks: number | null;
  intelligence_status: IntelligenceStatus;
  created_at: string;
}

export interface DocumentEntities {
  dates: string[];
  people: string[];
  organizations: string[];
  amounts: string[];
  locations: string[];
  obligations: string[];
}

export type RiskCategory =
  | "liability"
  | "termination"
  | "penalty"
  | "confidentiality"
  | "indemnity"
  | "compliance"
  | "financial"
  | "other";

export type RiskSeverity = "low" | "medium" | "high";

export interface RiskFlag {
  phrase: string;
  category: RiskCategory;
  context: string;
  page: number | null;
  severity: RiskSeverity;
}

export interface DocumentIntelligencePayload {
  summary: string;
  entities: DocumentEntities;
  risks: RiskFlag[];
  suggested_questions: string[];
  document_type: string | null;
}

export interface DocumentIntelligenceOut {
  doc_id: string;
  filename: string;
  status: IntelligenceStatus;
  error_message: string | null;
  payload: DocumentIntelligencePayload | null;
}

export interface ChatSource {
  page: number | null;
  source: string | null;
  doc_id: string | null;
}

export type ChatMode = "new" | "regenerate" | "edit";

export interface ChatRequestBody {
  question?: string;
  conversation_id: string;
  mode?: ChatMode;
}

export interface Conversation {
  id: string;
  title: string;
  doc_id: string | null;
  doc_filename: string | null;
  search_all: boolean;
  message_count: number;
  created_at: string;
  updated_at: string;
}

export interface StoredMessage {
  id: string;
  role: "user" | "ai";
  content: string;
  is_error?: boolean;
  sources: ChatSource[] | null;
  token_count: number | null;
  duration_ms: number | null;
  created_at: string;
}

export interface ConversationDetail extends Conversation {
  messages: StoredMessage[];
}

export interface StreamHandlers {
  onSources?: (sources: ChatSource[]) => void;
  onToken?: (token: string) => void;
  onTitle?: (title: string) => void;
  onError?: (message: string) => void;
  onDone?: () => void;
  signal?: AbortSignal;
}

function authHeader(token: string): HeadersInit {
  return { Authorization: `Bearer ${token}` };
}

async function safeDetail(res: Response): Promise<string> {
  try {
    const body = await res.json();
    if (typeof body?.detail === "string") return body.detail;
    if (Array.isArray(body?.detail)) {
      return body.detail
        .map((e: { msg?: string; loc?: string[] }) =>
          e.loc ? `${e.loc.join(".")}: ${e.msg ?? ""}` : e.msg ?? ""
        )
        .filter(Boolean)
        .join("; ");
    }
    if (typeof body?.error === "string") return body.error;
  } catch {
    // non-JSON body
  }
  return "";
}

async function handle<T>(res: Response): Promise<T> {
  if (!res.ok) {
    const msg = await safeDetail(res);
    throw new Error(msg || `${res.status} ${res.statusText}`);
  }
  return (await res.json()) as T;
}

export async function apiLogin(email: string, password: string): Promise<string> {
  const body = new URLSearchParams();
  body.set("username", email);
  body.set("password", password);
  const res = await fetch(`${API_BASE}/auth/jwt/login`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body,
  });
  const data = await handle<{ access_token: string; token_type: string }>(res);
  return data.access_token;
}

export async function apiRegister(email: string, password: string): Promise<User> {
  const res = await fetch(`${API_BASE}/auth/register`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
  return handle<User>(res);
}

export async function apiMe(token: string): Promise<User> {
  const res = await fetch(`${API_BASE}/account/me`, { headers: authHeader(token) });
  return handle<User>(res);
}

export async function listDocuments(token: string): Promise<DocumentOut[]> {
  const res = await fetch(`${API_BASE}/documents`, { headers: authHeader(token) });
  return handle<DocumentOut[]>(res);
}

export async function uploadPdf(token: string, file: File): Promise<UploadResponse> {
  const form = new FormData();
  form.append("file", file);
  const res = await fetch(`${API_BASE}/upload`, {
    method: "POST",
    body: form,
    headers: authHeader(token),
  });
  return handle<UploadResponse>(res);
}

export async function updateDocument(
  token: string,
  docId: string,
  filename: string
): Promise<DocumentOut> {
  const res = await fetch(
    `${API_BASE}/documents/${encodeURIComponent(docId)}`,
    {
      method: "PATCH",
      headers: { "Content-Type": "application/json", ...authHeader(token) },
      body: JSON.stringify({ filename }),
    }
  );
  return handle<DocumentOut>(res);
}

export class PdfFetchError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = "PdfFetchError";
    this.status = status;
  }
}

export interface StatsOut {
  documents: number;
  chunks: number;
  bytes: number;
  tier: string;
  requests_used: number;
  request_limit: number;
  document_limit: number;
  storage_limit_bytes: number;
  max_upload_bytes: number;
  quota_reset_at: string | null;
}

export interface ApiKeyListItem {
  id: string;
  name: string;
  key_prefix: string;
  last_used_at: string | null;
  is_active: boolean;
  created_at: string;
}

export interface ApiKeyCreateResponse {
  id: string;
  key: string;
  name: string;
  created_at: string;
}

export interface ShareOut {
  id: string;
}

export interface ShareListItem {
  id: string;
  question: string;
  created_at: string;
  expires_at: string | null;
  revoked_at: string | null;
}

export interface SharedAnswerPublic {
  id: string;
  question: string;
  answer: string;
  sources: ChatSource[];
  created_at: string;
}

export async function getStats(token: string): Promise<StatsOut> {
  const res = await fetch(`${API_BASE}/stats`, { headers: authHeader(token) });
  return handle<StatsOut>(res);
}

export async function listApiKeys(token: string): Promise<ApiKeyListItem[]> {
  const res = await fetch(`${API_BASE}/api-keys`, { headers: authHeader(token) });
  return handle<ApiKeyListItem[]>(res);
}

export async function createApiKey(
  token: string,
  name: string
): Promise<ApiKeyCreateResponse> {
  const res = await fetch(`${API_BASE}/api-keys`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...authHeader(token) },
    body: JSON.stringify({ name }),
  });
  return handle<ApiKeyCreateResponse>(res);
}

export async function revokeApiKey(token: string, keyId: string): Promise<void> {
  const res = await fetch(`${API_BASE}/api-keys/${encodeURIComponent(keyId)}`, {
    method: "DELETE",
    headers: authHeader(token),
  });
  if (!res.ok) {
    const msg = await safeDetail(res);
    throw new Error(msg || `Revoke failed (${res.status})`);
  }
}

export async function createShare(
  token: string,
  body: {
    question: string;
    answer: string;
    sources: ChatSource[];
    ttl_hours?: number | null;
  }
): Promise<ShareOut> {
  const res = await fetch(`${API_BASE}/share`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...authHeader(token) },
    body: JSON.stringify(body),
  });
  return handle<ShareOut>(res);
}

export async function listShares(token: string): Promise<ShareListItem[]> {
  const res = await fetch(`${API_BASE}/share`, { headers: authHeader(token) });
  return handle<ShareListItem[]>(res);
}

export async function revokeShare(token: string, shareId: string): Promise<void> {
  const res = await fetch(`${API_BASE}/share/${encodeURIComponent(shareId)}/revoke`, {
    method: "POST",
    headers: authHeader(token),
  });
  if (!res.ok) {
    const msg = await safeDetail(res);
    throw new Error(msg || `Revoke share failed (${res.status})`);
  }
}

export async function getSharedAnswer(
  shareId: string
): Promise<SharedAnswerPublic> {
  const res = await fetch(`${API_BASE}/shared/${encodeURIComponent(shareId)}`);
  return handle<SharedAnswerPublic>(res);
}

export async function listConversations(
  token: string,
  opts?: { doc_id?: string | null; search_all?: boolean | null }
): Promise<Conversation[]> {
  const params = new URLSearchParams();
  if (opts?.doc_id) params.set("doc_id", opts.doc_id);
  if (opts?.search_all === true) params.set("search_all", "true");
  if (opts?.search_all === false) params.set("search_all", "false");
  const qs = params.toString();
  const res = await fetch(
    `${API_BASE}/conversations${qs ? `?${qs}` : ""}`,
    { headers: authHeader(token) }
  );
  return handle<Conversation[]>(res);
}

export async function createConversation(
  token: string,
  body: { doc_id?: string | null; search_all?: boolean }
): Promise<Conversation> {
  const res = await fetch(`${API_BASE}/conversations`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...authHeader(token) },
    body: JSON.stringify({
      doc_id: body.doc_id ?? null,
      search_all: body.search_all ?? false,
    }),
  });
  return handle<Conversation>(res);
}

export async function getConversation(
  token: string,
  convId: string
): Promise<ConversationDetail> {
  const res = await fetch(
    `${API_BASE}/conversations/${encodeURIComponent(convId)}`,
    { headers: authHeader(token) }
  );
  return handle<ConversationDetail>(res);
}

export async function renameConversation(
  token: string,
  convId: string,
  title: string
): Promise<Conversation> {
  const res = await fetch(
    `${API_BASE}/conversations/${encodeURIComponent(convId)}`,
    {
      method: "PATCH",
      headers: { "Content-Type": "application/json", ...authHeader(token) },
      body: JSON.stringify({ title }),
    }
  );
  return handle<Conversation>(res);
}

export async function deleteConversation(
  token: string,
  convId: string
): Promise<void> {
  const res = await fetch(
    `${API_BASE}/conversations/${encodeURIComponent(convId)}`,
    { method: "DELETE", headers: authHeader(token) }
  );
  if (!res.ok) {
    const msg = await safeDetail(res);
    throw new Error(msg || `Delete failed (${res.status})`);
  }
}

export async function changePassword(
  token: string,
  password: string
): Promise<void> {
  const res = await fetch(`${API_BASE}/users/me`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json", ...authHeader(token) },
    body: JSON.stringify({ password }),
  });
  if (!res.ok) {
    const msg = await safeDetail(res);
    throw new Error(msg || `Password update failed (${res.status})`);
  }
}

export async function fetchDocumentPdf(
  token: string,
  docId: string
): Promise<Blob> {
  const res = await fetch(
    `${API_BASE}/documents/${encodeURIComponent(docId)}/file`,
    { headers: authHeader(token) }
  );
  if (!res.ok) {
    const msg = await safeDetail(res);
    throw new PdfFetchError(
      res.status,
      msg || `Could not fetch PDF (${res.status})`
    );
  }
  return res.blob();
}

export async function getDocumentIntelligence(
  token: string,
  docId: string
): Promise<DocumentIntelligenceOut> {
  const res = await fetch(
    `${API_BASE}/documents/${encodeURIComponent(docId)}/intelligence`,
    { headers: authHeader(token) }
  );
  return handle<DocumentIntelligenceOut>(res);
}

export async function retryDocumentIntelligence(
  token: string,
  docId: string
): Promise<DocumentIntelligenceOut> {
  const res = await fetch(
    `${API_BASE}/documents/${encodeURIComponent(docId)}/intelligence/retry`,
    { method: "POST", headers: authHeader(token) }
  );
  return handle<DocumentIntelligenceOut>(res);
}

export async function deleteDocument(token: string, docId: string): Promise<void> {
  const res = await fetch(
    `${API_BASE}/documents/${encodeURIComponent(docId)}`,
    { method: "DELETE", headers: authHeader(token) }
  );
  if (!res.ok) {
    const msg = await safeDetail(res);
    throw new Error(msg || `Delete failed (${res.status})`);
  }
}

// ---------- Executive briefs ----------

export interface ExecutiveBriefPayload {
  title: string;
  summary: string;
  key_decisions: string[];
  risks_and_blockers: string[];
  deadlines_and_action_items: string[];
  open_questions: string[];
  key_takeaways: string[];
  /** Populated by the server; shown as citation chips. */
  retrieval_sources?: ChatSource[];
}

export interface BriefOut {
  id: string;
  title: string;
  conversation_id: string | null;
  payload: ExecutiveBriefPayload & Record<string, unknown>;
  created_at: string;
}

export interface BriefPublic {
  id: string;
  title: string;
  payload: ExecutiveBriefPayload & Record<string, unknown>;
  sources: ChatSource[];
  created_at: string;
}

export async function generateExecutiveBrief(
  token: string,
  conversationId: string
): Promise<BriefOut> {
  const res = await fetch(`${API_BASE}/briefs/generate`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...authHeader(token) },
    body: JSON.stringify({ conversation_id: conversationId }),
  });
  return handle<BriefOut>(res);
}

export async function getBrief(
  token: string,
  briefId: string
): Promise<BriefOut> {
  const res = await fetch(
    `${API_BASE}/briefs/${encodeURIComponent(briefId)}`,
    { headers: authHeader(token) }
  );
  return handle<BriefOut>(res);
}

export async function getPublicBrief(briefId: string): Promise<BriefPublic> {
  const res = await fetch(
    `${API_BASE}/briefs/share/${encodeURIComponent(briefId)}`
  );
  return handle<BriefPublic>(res);
}

export interface BillingStatus {
  tier: string;
  subscription_status: string;
  subscription_end: string | null;
  cancel_at_period_end: boolean;
}

export interface BillingPayment {
  id: string;
  provider: string;
  payment_link_id: string | null;
  payment_id: string | null;
  status: string;
  amount: number;
  currency: string;
  period_start: string | null;
  period_end: string | null;
  created_at: string;
  updated_at: string;
}

export interface RedirectUrl {
  url: string;
}

export interface AdminStats {
  daily_active_users: number;
  total_users: number;
  total_documents: number;
  total_requests_today: number;
  total_storage_bytes: number;
}

export interface AdminUser {
  id: string;
  email: string;
  is_active: boolean;
  is_superuser: boolean;
  created_at: string;
  request_count: number;
  monthly_requests: number;
  document_count: number;
  storage_bytes: number;
  subscription_tier: string;
  subscription_status: string;
  subscription_end: string | null;
}

export interface AdminUsersPage {
  users: AdminUser[];
  total: number;
  page: number;
  pages: number;
}

export interface AdminFailedDocument {
  id: string;
  user_id: string;
  user_email: string | null;
  filename: string;
  status: string;
  error_message: string | null;
  page_count: number | null;
  char_count: number | null;
  total_chunks: number | null;
  created_at: string;
}

export async function getBillingStatus(token: string): Promise<BillingStatus> {
  const res = await fetch(`${API_BASE}/billing/status`, {
    headers: authHeader(token),
  });
  return handle<BillingStatus>(res);
}

export async function listBillingPayments(
  token: string
): Promise<BillingPayment[]> {
  const res = await fetch(`${API_BASE}/billing/payments`, {
    headers: authHeader(token),
  });
  return handle<BillingPayment[]>(res);
}

export async function createCheckout(token: string): Promise<RedirectUrl> {
  const res = await fetch(`${API_BASE}/billing/checkout`, {
    method: "POST",
    headers: authHeader(token),
  });
  return handle<RedirectUrl>(res);
}

export async function createPortal(token: string): Promise<RedirectUrl> {
  const res = await fetch(`${API_BASE}/billing/portal`, {
    method: "POST",
    headers: authHeader(token),
  });
  return handle<RedirectUrl>(res);
}

export async function cancelBilling(token: string): Promise<BillingStatus> {
  const res = await fetch(`${API_BASE}/billing/cancel`, {
    method: "POST",
    headers: authHeader(token),
  });
  return handle<BillingStatus>(res);
}

export async function confirmBillingPayment(
  token: string,
  razorpayPaymentId: string
): Promise<BillingStatus> {
  const res = await fetch(`${API_BASE}/billing/confirm`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...authHeader(token) },
    body: JSON.stringify({ razorpay_payment_id: razorpayPaymentId }),
  });
  return handle<BillingStatus>(res);
}

export async function getAdminStats(token: string): Promise<AdminStats> {
  const res = await fetch(`${API_BASE}/admin/stats`, {
    headers: authHeader(token),
  });
  return handle<AdminStats>(res);
}

export async function listAdminUsers(
  token: string,
  opts?: { page?: number; search?: string }
): Promise<AdminUsersPage> {
  const params = new URLSearchParams();
  params.set("page", String(opts?.page ?? 1));
  params.set("limit", "20");
  if (opts?.search?.trim()) params.set("search", opts.search.trim());
  const res = await fetch(`${API_BASE}/admin/users?${params.toString()}`, {
    headers: authHeader(token),
  });
  return handle<AdminUsersPage>(res);
}

export async function updateAdminUser(
  token: string,
  userId: string,
  body: Partial<Pick<AdminUser, "is_active" | "is_superuser" | "subscription_tier" | "subscription_status">>
): Promise<AdminUser> {
  const res = await fetch(`${API_BASE}/admin/users/${encodeURIComponent(userId)}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json", ...authHeader(token) },
    body: JSON.stringify(body),
  });
  return handle<AdminUser>(res);
}

export async function listAdminFailedDocuments(
  token: string
): Promise<AdminFailedDocument[]> {
  const res = await fetch(`${API_BASE}/admin/documents/failed`, {
    headers: authHeader(token),
  });
  return handle<AdminFailedDocument[]>(res);
}

export async function deleteAccount(token: string): Promise<void> {
  const res = await fetch(`${API_BASE}/account`, {
    method: "DELETE",
    headers: { "Content-Type": "application/json", ...authHeader(token) },
    body: JSON.stringify({ confirmation: "delete my account" }),
  });
  if (!res.ok) {
    const msg = await safeDetail(res);
    throw new Error(msg || `Account deletion failed (${res.status})`);
  }
}

export async function streamChat(
  token: string,
  body: ChatRequestBody,
  handlers: StreamHandlers
): Promise<void> {
  const res = await fetch(`${API_BASE}/chat`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...authHeader(token) },
    body: JSON.stringify(body),
    signal: handlers.signal,
  });

  if (!res.ok || !res.body) {
    const msg = await safeDetail(res);
    handlers.onError?.(msg || `Chat failed (${res.status})`);
    handlers.onDone?.();
    return;
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let doneCalled = false;
  const done = () => {
    if (!doneCalled) {
      doneCalled = true;
      handlers.onDone?.();
    }
  };

  try {
    while (true) {
      const { value, done: streamDone } = await reader.read();
      if (streamDone) break;
      buffer += decoder.decode(value, { stream: true });
      const frames = buffer.split("\n\n");
      buffer = frames.pop() ?? "";

      for (const frame of frames) {
        const line = frame.trim();
        if (!line.startsWith("data:")) continue;
        const payload = line.slice(5).trim();
        if (payload === "[DONE]") {
          done();
          return;
        }
        try {
          const obj = JSON.parse(payload) as {
            token?: string;
            sources?: ChatSource[];
            title?: string;
            error?: string;
          };
          if (obj.error) handlers.onError?.(obj.error);
          if (obj.sources) handlers.onSources?.(obj.sources);
          if (obj.token) handlers.onToken?.(obj.token);
          if (obj.title) handlers.onTitle?.(obj.title);
        } catch {
          // malformed frame — skip
        }
      }
    }
  } finally {
    done();
  }
}

export async function apiRequestVerificationToken(email: string): Promise<void> {
  const res = await fetch(`${API_BASE}/auth/request-verify`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email }),
  });
  if (!res.ok) {
    const msg = await safeDetail(res);
    throw new Error(msg || `Request verification failed (${res.status})`);
  }
}

export async function apiVerify(token: string): Promise<void> {
  const res = await fetch(`${API_BASE}/auth/verify`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ token }),
  });
  if (!res.ok) {
    const msg = await safeDetail(res);
    throw new Error(msg || `Verification failed (${res.status})`);
  }
}

// ---------- Collections + retrieval-only search (session-authenticated) -----

export interface CollectionOut {
  id: string;
  slug: string;
  name: string;
  description: string | null;
  /** The collection's calibrated abstain floor. */
  min_similarity: number;
  created_at: string;
  document_count: number;
  chunk_count: number;
  /**
   * `owner` or `member`. A member may search the corpus and nothing else, so
   * the owner-only controls are hidden rather than offered and then refused.
   */
  role: "owner" | "member";
  /** Read grants on this corpus. null when the caller is a member. */
  member_count: number | null;
}

/** One read grant on a collection. */
export interface CollectionMember {
  id: string;
  email: string;
  permission: string;
  created_at: string;
  /** Whether the invitation has been connected to an account yet. */
  claimed: boolean;
  /**
   * What the invitee can do right now. `unverified` and `no_account` both mean
   * the grant exists but is not yet usable — surfaced because this deployment
   * has no outbound mail, so the owner is the only person who can unblock it.
   */
  account_status: "active" | "unverified" | "no_account";
}

export interface SearchMatch {
  doc_id: string | null;
  /** The source system's own key for the record (e.g. `worklog:<uuid>`). */
  external_id: string | null;
  /** The upstream parent this record belongs to (e.g. `task:<uuid>`). */
  group_key: string | null;
  /**
   * How many retrieved records this row stands for, itself included. Only
   * set when `dedupe_by_group` was requested; > 1 means siblings from the
   * same task were folded into this row rather than taking their own slots.
   */
  group_size: number | null;
  /** The customer site this record came from. null when none was recorded. */
  site_key: string | null;
  /**
   * How many retrieved records from this site this row stands for, itself
   * included. Only set when `max_per_site` was requested.
   */
  site_size: number | null;
  source: string | null;
  page: number | null;
  similarity: number;
  snippet: string | null;
}

export interface SearchResult {
  matches: SearchMatch[];
  best_similarity: number | null;
  threshold: number | null;
  /** Something was retrieved, but nothing cleared the floor. */
  below_threshold: boolean;
  candidates: number;
  /** Records withheld because a better sibling from the same task was shown. */
  collapsed: number;
  /** Records withheld because their site had already supplied its allowance. */
  site_collapsed: number;
  collection_id: string | null;
  duration_ms: number | null;
  /** Audit-log id for this search, so a verdict can be attached to it. */
  query_id: string | null;
}

export interface SearchBody {
  query: string;
  /** Collection id or slug. Must be one the signed-in user owns. */
  collection?: string | null;
  limit?: number;
  /** Overrides the collection's floor for this query only. */
  min_similarity?: number | null;
  /**
   * Return at most one hit per upstream task. Off by default server-side so
   * that no existing API caller's results move; this page turns it on,
   * because here the repeats displace other customers.
   */
  dedupe_by_group?: boolean;
  /**
   * Cap how many hits one customer site may supply. Off by default
   * server-side. Not a coarser `dedupe_by_group`: records from one site are
   * genuinely distinct, but one site holds ~32% of the ticket corpus, and
   * "has anyone else hit this" is not answered by naming it five times.
   */
  max_per_site?: number | null;
}

export async function listCollections(token: string): Promise<CollectionOut[]> {
  const res = await fetch(`${API_BASE}/collections`, {
    headers: authHeader(token),
  });
  return handle<CollectionOut[]>(res);
}

// ---------- Read sharing ----------

export async function listCollectionMembers(
  token: string,
  collectionId: string
): Promise<CollectionMember[]> {
  const res = await fetch(`${API_BASE}/collections/${collectionId}/members`, {
    headers: authHeader(token),
  });
  return handle<CollectionMember[]>(res);
}

/**
 * Grant read access to an email address. The address need not have an account
 * yet — the grant binds when it does. Idempotent, and also the repair path if
 * they registered after the first invitation.
 */
export async function addCollectionMember(
  token: string,
  collectionId: string,
  email: string
): Promise<CollectionMember> {
  const res = await fetch(`${API_BASE}/collections/${collectionId}/members`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...authHeader(token) },
    body: JSON.stringify({ email, permission: "read" }),
  });
  return handle<CollectionMember>(res);
}

export async function removeCollectionMember(
  token: string,
  collectionId: string,
  memberId: string
): Promise<void> {
  const res = await fetch(
    `${API_BASE}/collections/${collectionId}/members/${memberId}`,
    { method: "DELETE", headers: authHeader(token) }
  );
  if (!res.ok) await handle<unknown>(res);
}

// ---------- Retrieval feedback (labels for floor calibration) ----------

export interface FeedbackBody {
  collection: string;
  query: string;
  external_id: string;
  similarity: number;
  verdict: "useful" | "not_useful";
  threshold?: number | null;
  rank?: number | null;
  query_id?: string | null;
}

export interface FeedbackResult {
  external_id: string;
  verdict: string;
  labels_for_collection: number;
}

/**
 * Record whether one returned hit was actually useful.
 *
 * This is what makes the abstain floor calibratable. Measured on the ticket
 * corpus, a hit worth acting on and one that is plainly irrelevant sit in the
 * same score band — so the floor cannot be chosen from the corpus, only from
 * judgements about it.
 */
export async function sendFeedback(
  token: string,
  body: FeedbackBody
): Promise<FeedbackResult> {
  const res = await fetch(`${API_BASE}/feedback`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...authHeader(token) },
    body: JSON.stringify(body),
  });
  return handle<FeedbackResult>(res);
}

/**
 * Rank indexed records against a piece of text. Retrieval only — the server
 * makes no LLM call on this path, so nothing indexed leaves the box.
 */
export async function searchCollection(
  token: string,
  body: SearchBody
): Promise<SearchResult> {
  const res = await fetch(`${API_BASE}/search`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...authHeader(token) },
    body: JSON.stringify({
      query: body.query,
      collection: body.collection ?? null,
      limit: body.limit ?? 5,
      min_similarity: body.min_similarity ?? null,
      dedupe_by_group: body.dedupe_by_group ?? false,
      max_per_site: body.max_per_site ?? null,
    }),
  });
  return handle<SearchResult>(res);
}

// ---------- Public demo (no credentials) ----------

export interface DemoInfo {
  enabled: boolean;
  name: string | null;
  description: string | null;
  record_count: number;
  chunk_count: number;
  threshold: number | null;
  embedding_model: string | null;
  embedding_dimensions: number | null;
}

export interface DemoMatch {
  doc_id: string | null;
  external_id: string | null;
  source: string | null;
  page: number | null;
  similarity: number;
  snippet: string | null;
}

export interface DemoSearchResult {
  matches: DemoMatch[];
  best_similarity: number | null;
  threshold: number | null;
  below_threshold: boolean;
  candidates: number;
  duration_ms: number | null;
}

export async function getDemoInfo(): Promise<DemoInfo> {
  const res = await fetch(`${API_BASE}/demo/info`);
  return handle<DemoInfo>(res);
}

export async function demoSearch(
  query: string,
  limit = 5
): Promise<DemoSearchResult> {
  const res = await fetch(`${API_BASE}/demo/search`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ query, limit }),
  });
  return handle<DemoSearchResult>(res);
}
