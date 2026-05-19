import { useCallback, useEffect, useRef, useState } from "react";
import {
  streamChat,
  type ChatMode,
  type ChatSource,
  type StoredMessage,
} from "../lib/api";
import { useAuth } from "../lib/auth";

export type Role = "user" | "ai";

export interface Message {
  id: string;
  role: Role;
  content: string;
  sources?: ChatSource[];
  error?: string;
  /** Wall-clock start timestamp for AI messages (set at stream open). */
  startedAt?: number;
  /** Wall-clock end timestamp for AI messages (set on done/abort). */
  endedAt?: number;
  /** Count of token frames received from the stream (a proxy for LLM tokens). */
  tokenCount?: number;
  /** For AI messages hydrated from the server, the persisted duration_ms. */
  durationMsFromServer?: number;
}

function uid(): string {
  return Math.random().toString(36).slice(2) + Date.now().toString(36);
}

function fromStored(m: StoredMessage): Message {
  const isErr = Boolean(m.is_error && m.role === "ai");
  return {
    id: m.id,
    role: m.role,
    content: isErr ? "" : m.content,
    error: isErr ? m.content : undefined,
    sources: m.sources ?? undefined,
    tokenCount: m.token_count ?? undefined,
    durationMsFromServer: m.duration_ms ?? undefined,
  };
}

interface UseChatOptions {
  conversationId: string | null;
  /** Server-hydrated messages. Replaces local state when the ref changes. */
  initialMessages?: StoredMessage[];
  /** Called after a full turn completes so the caller can refresh the conversation. */
  onTurnComplete?: (convId: string) => void;
  /** Called when the server emits a title update event. */
  onTitleUpdate?: (convId: string, title: string) => void;
}

export function useChat({
  conversationId,
  initialMessages,
  onTurnComplete,
  onTitleUpdate,
}: UseChatOptions) {
  const { token } = useAuth();
  const [messages, setMessages] = useState<Message[]>(() =>
    (initialMessages ?? []).map(fromStored)
  );
  const [isStreaming, setIsStreaming] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  const activeConvRef = useRef<string | null>(conversationId);
  const onTurnCompleteRef = useRef(onTurnComplete);
  const onTitleUpdateRef = useRef(onTitleUpdate);

  useEffect(() => {
    onTurnCompleteRef.current = onTurnComplete;
    onTitleUpdateRef.current = onTitleUpdate;
  }, [onTurnComplete, onTitleUpdate]);

  // Hydrate when conversation changes OR when the server re-sent initialMessages.
  useEffect(() => {
    if (conversationId !== activeConvRef.current) {
      abortRef.current?.abort();
      abortRef.current = null;
      setIsStreaming(false);
      activeConvRef.current = conversationId;
    }
    setMessages((curr) => {
      const seed = (initialMessages ?? []).map(fromStored);
      // If we're mid-stream, keep local-only appended messages after the seed.
      if (isStreaming && curr.length > seed.length) {
        return [...seed, ...curr.slice(seed.length)];
      }
      return seed;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [conversationId, initialMessages]);

  const updateLast = useCallback(
    (patch: (prev: Message) => Message) => {
      setMessages((curr) => {
        if (curr.length === 0) return curr;
        const last = curr[curr.length - 1];
        if (last.role !== "ai") return curr;
        return [...curr.slice(0, -1), patch(last)];
      });
    },
    []
  );

  const askQuestion = useCallback(
    async (
      question: string,
      options?: { mode?: ChatMode }
    ) => {
      const mode: ChatMode = options?.mode ?? "new";
      const q = (question ?? "").trim();
      if (isStreaming || !token || !conversationId) return;
      if ((mode === "new" || mode === "edit") && !q) return;

      const startedAt = Date.now();
      const aiMsg: Message = {
        id: uid(),
        role: "ai",
        content: "",
        startedAt,
        tokenCount: 0,
      };

      setMessages((curr) => {
        if (mode === "regenerate") {
          // Drop the trailing AI message (if any) and replace with a fresh placeholder.
          const last = curr[curr.length - 1];
          const base = last && last.role === "ai" ? curr.slice(0, -1) : curr;
          return [...base, aiMsg];
        }
        if (mode === "edit") {
          // Drop the last user + ai pair, then append the new turn.
          let base = [...curr];
          if (base.length > 0 && base[base.length - 1].role === "ai") {
            base = base.slice(0, -1);
          }
          if (base.length > 0 && base[base.length - 1].role === "user") {
            base = base.slice(0, -1);
          }
          const userMsg: Message = { id: uid(), role: "user", content: q };
          return [...base, userMsg, aiMsg];
        }
        const userMsg: Message = { id: uid(), role: "user", content: q };
        return [...curr, userMsg, aiMsg];
      });
      setIsStreaming(true);

      const controller = new AbortController();
      abortRef.current = controller;

      const convAtStart = conversationId;

      await streamChat(
        token,
        {
          question: mode === "regenerate" ? undefined : q,
          conversation_id: convAtStart,
          mode,
        },
        {
          signal: controller.signal,
          onSources: (sources) =>
            updateLast((prev) => ({ ...prev, sources })),
          onToken: (tok) =>
            updateLast((prev) => ({
              ...prev,
              error: undefined,
              content: prev.content + tok,
              tokenCount: (prev.tokenCount ?? 0) + 1,
            })),
          onTitle: (title) =>
            onTitleUpdateRef.current?.(convAtStart, title),
          onError: (message) =>
            updateLast((prev) => ({ ...prev, error: message })),
          onDone: () => {
            updateLast((prev) => ({ ...prev, endedAt: Date.now() }));
            setIsStreaming(false);
            abortRef.current = null;
            onTurnCompleteRef.current?.(convAtStart);
          },
        }
      );
    },
    [conversationId, isStreaming, token, updateLast]
  );

  const regenerate = useCallback(() => {
    askQuestion("", { mode: "regenerate" });
  }, [askQuestion]);

  const stop = useCallback(() => {
    abortRef.current?.abort();
    abortRef.current = null;
    setIsStreaming(false);
    setMessages((curr) => {
      if (curr.length === 0) return curr;
      const last = curr[curr.length - 1];
      if (last.role !== "ai" || last.endedAt) return curr;
      return [...curr.slice(0, -1), { ...last, endedAt: Date.now() }];
    });
  }, []);

  return { messages, isStreaming, askQuestion, regenerate, stop };
}
