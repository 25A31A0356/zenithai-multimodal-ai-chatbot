import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { ApiError, rawRequest, readSSE } from '@/services/api';
import { conversationApi } from '@/services/endpoints';
import type { ConversationSummary, Message, MessageType } from '@/types';

const tempId = () => `temp-${Math.random().toString(36).slice(2)}`;

function localMessage(partial: Partial<Message> & Pick<Message, 'role' | 'content'>): Message {
  return {
    id: tempId(),
    conversationId: '',
    messageType: 'TEXT',
    status: 'COMPLETE',
    errorMessage: null,
    position: 0,
    createdAt: new Date().toISOString(),
    attachments: [],
    feedback: null,
    ...partial,
  };
}

interface MetaEvent {
  temporary?: boolean;
  tempImages?: string[];
  conversation?: ConversationSummary;
  isNewConversation?: boolean;
  userMessage?: Message | null;
  assistantMessageId: string;
}

/** All chat logic for one conversation (or ephemeral temporary chat): loading, streaming, edit, regenerate, stop. */
export function useChat(routeId?: string, temporary = false) {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [messages, setMessages] = useState<Message[]>([]);
  const [streaming, setStreaming] = useState(false);
  const [error, setError] = useState<{ message: string; code: string } | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  // Conversation created by the stream in progress: don't reload it from the server mid-stream.
  const [createdId, setCreatedId] = useState<string | null>(null);

  const query = useQuery({
    queryKey: ['conversation', routeId],
    queryFn: () => conversationApi.get(routeId!),
    enabled: !!routeId && !temporary && createdId !== routeId,
    retry: (n, e) => !(e instanceof ApiError && e.status === 404) && n < 2,
  });

  // Switching conversation or toggling temporary mode resets active view and stops unrelated streams.
  useEffect(() => {
    if ((routeId !== createdId || temporary) && abortRef.current) abortRef.current.abort();
    setError(null);
    if (!routeId) setMessages([]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [routeId, temporary]);

  useEffect(() => {
    if (routeId && createdId !== routeId && query.data && !streaming) setMessages(query.data.messages);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query.data, routeId]);

  const patch = (id: string, fn: (m: Message) => Message) => setMessages((ms) => ms.map((m) => (m.id === id ? fn(m) : m)));

  /**
   * Runs one streaming request. Resolves true once the server accepted it (the composer
   * may clear), false if it failed before streaming (the composer keeps the input).
   */
  const runStream = useCallback(
    async (path: string, init: RequestInit, optimisticUser: Message | null, onStarted?: () => void): Promise<boolean> => {
      setError(null);
      const placeholder = localMessage({ role: 'ASSISTANT', content: '', status: 'STREAMING' });
      let assistantId = placeholder.id;
      const userTemp = optimisticUser?.id;
      setMessages((ms) => [...ms, ...(optimisticUser ? [optimisticUser] : []), placeholder]);
      setStreaming(true);
      const controller = new AbortController();
      abortRef.current = controller;
      let convId = routeId ?? null;

      let res: Response;
      try {
        res = await rawRequest(path, { ...init, signal: controller.signal });
      } catch (e) {
        setMessages((ms) => ms.filter((m) => m.id !== placeholder.id && m.id !== userTemp));
        setStreaming(false);
        abortRef.current = null;
        if ((e as Error).name === 'AbortError') return false;
        const err = e instanceof ApiError ? e : new ApiError(0, 'Something went wrong.');
        setError({ message: err.message, code: err.code });
        if (err.code !== 'AI_NOT_CONFIGURED') toast.error(err.message);
        if (routeId) void qc.invalidateQueries({ queryKey: ['conversation', routeId] });
        return false;
      }
      onStarted?.();

      try {
        await readSSE(res, (event, raw) => {
          if (event === 'meta') {
            const d = raw as MetaEvent;
            if (d.temporary) {
              const prevId = assistantId;
              assistantId = d.assistantMessageId;
              setMessages((ms) =>
                ms.map((m) => {
                  if (userTemp && m.id === userTemp && d.tempImages?.length) return { ...m, tempImages: d.tempImages };
                  if (m.id === prevId) return { ...m, id: d.assistantMessageId };
                  return m;
                }),
              );
              return;
            }
            convId = d.conversation!.id;
            if (d.isNewConversation) {
              setCreatedId(d.conversation!.id);
              navigate(`/chat/${d.conversation!.id}`, { replace: !!routeId });
            }
            const prevId = assistantId;
            assistantId = d.assistantMessageId;
            setMessages((ms) =>
              ms.map((m) => {
                if (userTemp && m.id === userTemp && d.userMessage) return { ...d.userMessage, localPreviews: m.localPreviews };
                if (m.id === prevId) return { ...m, id: d.assistantMessageId, conversationId: d.conversation!.id };
                return m;
              }),
            );
            void qc.invalidateQueries({ queryKey: ['conversations'] });
          } else if (event === 'delta') {
            const { text } = raw as { text: string };
            patch(assistantId, (m) => ({ ...m, content: m.content + text }));
          } else if (event === 'done') {
            const { message } = raw as { message: Message };
            patch(assistantId, () => message);
          } else if (event === 'error') {
            const d = raw as { message: string; code: string; failedMessage?: Message };
            patch(assistantId, (m) => d.failedMessage ?? { ...m, status: 'FAILED', errorMessage: d.message });
            if (d.code !== 'CANCELLED') toast.error(d.message);
          } else if (event === 'title') {
            void qc.invalidateQueries({ queryKey: ['conversations'] });
          }
        });
      } catch (e) {
        const stopped = (e as Error).name === 'AbortError';
        patch(assistantId, (m) => ({
          ...m,
          status: 'FAILED',
          errorMessage: stopped ? 'Response was stopped.' : 'The connection was interrupted. Please retry.',
        }));
      } finally {
        // Ensure no message is left in the "streaming" state.
        setMessages((ms) => ms.map((m) => (m.status === 'STREAMING' ? { ...m, status: 'FAILED', errorMessage: m.errorMessage ?? 'No response received.' } : m)));
        setStreaming(false);
        abortRef.current = null;
        setCreatedId(null);
        if (!temporary) {
          void qc.invalidateQueries({ queryKey: ['conversations'] });
          if (convId) void qc.invalidateQueries({ queryKey: ['conversation', convId] });
        }
      }
      return true;
    },
    [routeId, temporary, navigate, qc],
  );

  const send = useCallback(
    async (input: { content: string; messageType: MessageType; images: File[]; onStarted?: () => void }) => {
      const hasImages = input.images.length > 0;
      const optimistic = localMessage({
        role: 'USER',
        content: input.content,
        messageType: hasImages ? 'IMAGE' : input.messageType,
        localPreviews: input.images.map((f) => URL.createObjectURL(f)),
      });

      if (temporary && !routeId) {
        const history = messages
          .filter((m) => m.status === 'COMPLETE')
          .map((m) => ({
            role: (m.role === 'USER' ? 'user' : 'assistant') as 'user' | 'assistant',
            text: m.messageType === 'VOICE_TRANSCRIPT' && m.role === 'USER' ? `(voice message) ${m.content}` : m.content,
            ...(m.tempImages?.length ? { images: m.tempImages } : {}),
          }));
        if (hasImages) {
          const form = new FormData();
          form.append('history', JSON.stringify(history));
          form.append('question', input.content);
          form.append('messageType', input.messageType === 'VOICE_TRANSCRIPT' ? 'VOICE_TRANSCRIPT' : 'TEXT');
          input.images.forEach((f) => form.append('images', f, f.name));
          return runStream('/api/ai/temporary-image-question', { method: 'POST', body: form }, optimistic, input.onStarted);
        }
        return runStream(
          '/api/ai/temporary-chat',
          {
            method: 'POST',
            body: JSON.stringify({ history, content: input.content, messageType: input.messageType }),
          },
          optimistic,
          input.onStarted,
        );
      }

      if (hasImages) {
        const form = new FormData();
        if (routeId) form.append('conversationId', routeId);
        form.append('question', input.content);
        form.append('messageType', input.messageType === 'VOICE_TRANSCRIPT' ? 'VOICE_TRANSCRIPT' : 'TEXT');
        input.images.forEach((f) => form.append('images', f, f.name));
        return runStream('/api/ai/image-question', { method: 'POST', body: form }, optimistic, input.onStarted);
      }
      return runStream(
        '/api/ai/chat',
        {
          method: 'POST',
          body: JSON.stringify({
            ...(routeId ? { conversationId: routeId } : {}),
            content: input.content,
            messageType: input.messageType,
          }),
        },
        optimistic,
        input.onStarted,
      );
    },
    [routeId, temporary, messages, runStream],
  );

  const edit = useCallback(
    async (messageId: string, content: string) => {
      if (!routeId) return false;
      setMessages((ms) => {
        const idx = ms.findIndex((m) => m.id === messageId);
        return idx === -1 ? ms : [...ms.slice(0, idx), { ...ms[idx], content }];
      });
      return runStream(
        '/api/ai/chat',
        { method: 'POST', body: JSON.stringify({ conversationId: routeId, content, editMessageId: messageId }) },
        null,
      );
    },
    [routeId, runStream],
  );

  const regenerate = useCallback(
    async (messageId: string) => {
      setMessages((ms) => {
        const idx = ms.findIndex((m) => m.id === messageId);
        return idx === -1 ? ms : ms.slice(0, idx);
      });
      return runStream(`/api/messages/${messageId}/regenerate`, { method: 'POST', body: '{}' }, null);
    },
    [runStream],
  );

  const stop = useCallback(() => abortRef.current?.abort(), []);

  const setFeedback = useCallback((id: string, feedback: Message['feedback']) => patch(id, (m) => ({ ...m, feedback })), []);

  return {
    conversation: query.data?.conversation,
    messages,
    streaming,
    error,
    clearError: () => setError(null),
    loading: !!routeId && query.isLoading && createdId !== routeId,
    loadError: query.error as ApiError | null,
    send,
    edit,
    regenerate,
    stop,
    setFeedback,
  };
}
