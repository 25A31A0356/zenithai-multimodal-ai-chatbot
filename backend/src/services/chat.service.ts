import type { Request, Response } from 'express';
import type { Attachment, Message, MessageFeedback, MessageType, Prisma } from '@prisma/client';
import { env, isTest } from '../config/env';
import { prisma } from '../config/prisma';
import { badRequest, notFound } from '../utils/errors';
import { getAI, toSafeAIError, type AIProvider, type ChatTurn } from './ai.service';
import { imageAsDataUrl } from './image.service';

// ---------- serialization ----------

type MessageWithRelations = Message & { attachments?: Attachment[]; feedback?: MessageFeedback[] };

export function serializeMessage(m: MessageWithRelations, userId?: string) {
  return {
    id: m.id,
    conversationId: m.conversationId,
    role: m.role,
    messageType: m.messageType,
    content: m.content,
    status: m.status,
    errorMessage: m.errorMessage,
    position: m.position,
    createdAt: m.createdAt,
    attachments: (m.attachments ?? []).map((a) => ({
      id: a.id,
      url: `/api/attachments/${a.id}`,
      mimeType: a.mimeType,
      width: a.width,
      height: a.height,
      sizeBytes: a.sizeBytes,
      originalName: a.originalName,
    })),
    feedback: m.feedback?.find((f) => f.userId === userId)?.rating ?? null,
  };
}

export const messageInclude = {
  attachments: { orderBy: { createdAt: 'asc' } },
  feedback: true,
} satisfies Prisma.MessageInclude;

// ---------- ownership helpers ----------

export async function getOwnedConversation(userId: string, id: string) {
  const conv = await prisma.conversation.findFirst({ where: { id, userId } });
  if (!conv) throw notFound('Conversation');
  return conv;
}

export async function getOwnedMessage(userId: string, id: string) {
  const msg = await prisma.message.findFirst({ where: { id, conversation: { userId } } });
  if (!msg) throw notFound('Message');
  return msg;
}

// ---------- conversation + message creation ----------

export const titleFromText = (text: string) => {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (!clean) return 'Image conversation';
  return clean.length > 60 ? `${clean.slice(0, 57).trimEnd()}…` : clean;
};

async function nextPosition(conversationId: string) {
  const agg = await prisma.message.aggregate({ where: { conversationId }, _max: { position: true } });
  return (agg._max.position ?? -1) + 1;
}

/** Returns the conversation to write into, creating it on the first message. */
export async function resolveConversation(userId: string, conversationId: string | undefined, firstText: string) {
  if (conversationId) return { conversation: await getOwnedConversation(userId, conversationId), isNew: false };
  const conversation = await prisma.conversation.create({ data: { userId, title: titleFromText(firstText) } });
  return { conversation, isNew: true };
}

export async function createUserMessage(
  conversationId: string,
  content: string,
  messageType: MessageType,
  attachmentIds: string[] = [],
) {
  const position = await nextPosition(conversationId);
  const msg = await prisma.message.create({
    data: { conversationId, role: 'USER', messageType, content, position },
  });
  if (attachmentIds.length) {
    await prisma.attachment.updateMany({ where: { id: { in: attachmentIds } }, data: { messageId: msg.id } });
  }
  await prisma.conversation.update({ where: { id: conversationId }, data: { updatedAt: new Date() } });
  return prisma.message.findUniqueOrThrow({ where: { id: msg.id }, include: messageInclude });
}

/** Edits a user message and removes everything after it, so the answer can be regenerated. */
export async function editUserMessage(userId: string, conversationId: string, messageId: string, content: string) {
  const msg = await getOwnedMessage(userId, messageId);
  if (msg.conversationId !== conversationId || msg.role !== 'USER') throw badRequest('Only your own messages can be edited.');
  await prisma.$transaction([
    prisma.message.deleteMany({ where: { conversationId, position: { gt: msg.position } } }),
    prisma.message.update({ where: { id: msg.id }, data: { content } }),
  ]);
  return prisma.message.findUniqueOrThrow({ where: { id: msg.id }, include: messageInclude });
}

/** Removes an assistant message (and anything after it) before regenerating it. */
export async function prepareRegenerate(userId: string, messageId: string) {
  const msg = await getOwnedMessage(userId, messageId);
  if (msg.role !== 'ASSISTANT') throw badRequest('Only assistant messages can be regenerated.');
  await prisma.message.deleteMany({ where: { conversationId: msg.conversationId, position: { gte: msg.position } } });
  return msg.conversationId;
}

// ---------- AI context ----------

/** Builds the multi-turn context: previous messages plus the most recent images. */
export async function buildContext(conversationId: string): Promise<ChatTurn[]> {
  const recent = await prisma.message.findMany({
    where: { conversationId, status: 'COMPLETE' },
    orderBy: { position: 'desc' },
    take: env.AI_CONTEXT_MESSAGES,
    include: { attachments: { orderBy: { createdAt: 'asc' } } },
  });
  recent.reverse();
  // Most recent images keep their pixels; older ones become a text note.
  let imageBudget = env.AI_CONTEXT_IMAGES;
  const keep = new Set<string>();
  for (let i = recent.length - 1; i >= 0; i--) {
    for (const a of [...recent[i].attachments].reverse()) {
      if (imageBudget > 0) {
        keep.add(a.id);
        imageBudget--;
      }
    }
  }
  const turns: ChatTurn[] = [];
  for (const m of recent) {
    if (m.role === 'ASSISTANT') {
      if (m.content.trim()) turns.push({ role: 'assistant', text: m.content });
      continue;
    }
    const images: string[] = [];
    let omitted = 0;
    for (const a of m.attachments) {
      if (keep.has(a.id)) images.push(await imageAsDataUrl(a.storageKey));
      else omitted++;
    }
    let text = m.content;
    if (!text.trim() && m.attachments.length) text = 'Please describe and analyze this image.';
    if (omitted) text += `\n[${omitted} earlier image(s) omitted from context]`;
    if (m.messageType === 'VOICE_TRANSCRIPT') text = `(voice message) ${text}`;
    turns.push({ role: 'user', text, images });
  }
  // The model expects the conversation to start with a user turn.
  while (turns.length && turns[0].role === 'assistant') turns.shift();
  return turns;
}

// ---------- streaming ----------

function sse(res: Response, event: string, data: unknown) {
  if (res.writableEnded) return;
  res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
}

function startSSE(res: Response) {
  res.status(200);
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders();
}

async function maybeAutoTitle(ai: AIProvider, conversationId: string, firstText: string, signal: AbortSignal) {
  if (!env.AI_AUTO_TITLE || !firstText.trim()) return null;
  try {
    const raw = await ai.complete(
      [
        {
          role: 'user',
          text: `Write a short, specific title (max 6 words, no quotes, no trailing punctuation) for a chat that starts with this message:\n"""${firstText.slice(0, 500)}"""`,
        },
      ],
      signal,
      30,
    );
    const title = raw.replace(/["'`*#]/g, '').replace(/\s+/g, ' ').trim().slice(0, 80);
    if (!title) return null;
    await prisma.conversation.update({ where: { id: conversationId }, data: { title } });
    return title;
  } catch {
    return null; // keep the title derived from the first message
  }
}

interface StreamOptions {
  userId: string;
  conversationId: string;
  isNewConversation: boolean;
  userMessage?: Awaited<ReturnType<typeof createUserMessage>>;
}

/**
 * Streams the assistant reply over Server-Sent Events:
 *   meta  -> { conversationId, userMessage?, assistantMessageId }
 *   delta -> { text }               (many)
 *   done  -> { message }            (final saved assistant message)
 *   title -> { conversationId, title }  (optional, new conversations)
 *   error -> { code, message, message_id }
 * The answer is saved to the database even if the browser disconnects mid-stream.
 */
export async function streamAssistantReply(req: Request, res: Response, ai: AIProvider, opts: StreamOptions) {
  const { conversationId } = opts;
  const assistant = await prisma.message.create({
    data: {
      conversationId,
      role: 'ASSISTANT',
      messageType: 'TEXT',
      content: '',
      status: 'STREAMING',
      position: await nextPosition(conversationId),
      model: ai.chatModel,
    },
  });

  startSSE(res);
  const conv = await prisma.conversation.findUniqueOrThrow({ where: { id: conversationId } });
  sse(res, 'meta', {
    conversation: { id: conv.id, title: conv.title, createdAt: conv.createdAt, updatedAt: conv.updatedAt },
    isNewConversation: opts.isNewConversation,
    userMessage: opts.userMessage ? serializeMessage(opts.userMessage, opts.userId) : null,
    assistantMessageId: assistant.id,
  });

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), env.AI_TIMEOUT_MS);
  let clientGone = false;
  res.on('close', () => {
    if (!res.writableEnded) {
      clientGone = true;
      controller.abort();
    }
  });
  const heartbeat = setInterval(() => !res.writableEnded && res.write(': ping\n\n'), 15_000);

  let text = '';
  try {
    const turns = await buildContext(conversationId);
    for await (const delta of ai.streamChat(turns, controller.signal)) {
      text += delta;
      sse(res, 'delta', { text: delta });
    }
    if (!text.trim()) throw new Error('empty');
    const saved = await prisma.message.update({
      where: { id: assistant.id },
      data: { content: text, status: 'COMPLETE', errorMessage: null },
      include: messageInclude,
    });
    await prisma.conversation.update({ where: { id: conversationId }, data: { updatedAt: new Date() } });
    sse(res, 'done', { message: serializeMessage(saved, opts.userId) });

    if (opts.isNewConversation && !clientGone) {
      const first = opts.userMessage?.content ?? '';
      const t = new AbortController();
      const tt = setTimeout(() => t.abort(), 15_000);
      const title = await maybeAutoTitle(ai, conversationId, first, t.signal);
      clearTimeout(tt);
      if (title) sse(res, 'title', { conversationId, title });
    }
  } catch (err) {
    const safe =
      err instanceof Error && err.message === 'empty'
        ? { code: 'AI_EMPTY', message: 'The AI returned an empty answer. Please try again.' }
        : clientGone
          ? { code: 'CANCELLED', message: 'Response was stopped.' }
          : (() => {
              const e = toSafeAIError(err);
              return { code: e.code, message: e.message };
            })();
    if (!isTest && !clientGone) console.error('[ai] stream failed:', err instanceof Error ? err.message : err);
    const failed = await prisma.message.update({
      where: { id: assistant.id },
      data: { content: text, status: 'FAILED', errorMessage: safe.message },
      include: messageInclude,
    });
    sse(res, 'error', { ...safe, message: safe.message, failedMessage: serializeMessage(failed, opts.userId) });
  } finally {
    clearTimeout(timer);
    clearInterval(heartbeat);
    if (!res.writableEnded) res.end();
  }
}

/** Non-streaming variant used by POST /api/conversations/:id/messages. */
export async function completeAssistantReply(userId: string, conversationId: string, ai: AIProvider) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), env.AI_TIMEOUT_MS);
  const position = await nextPosition(conversationId);
  try {
    const turns = await buildContext(conversationId);
    let text = '';
    for await (const d of ai.streamChat(turns, controller.signal)) text += d;
    if (!text.trim()) throw badRequest('The AI returned an empty answer. Please try again.');
    const saved = await prisma.message.create({
      data: { conversationId, role: 'ASSISTANT', content: text, position, model: ai.chatModel },
      include: messageInclude,
    });
    await prisma.conversation.update({ where: { id: conversationId }, data: { updatedAt: new Date() } });
    return serializeMessage(saved, userId);
  } catch (err) {
    const safe = toSafeAIError(err);
    const failed = await prisma.message.create({
      data: { conversationId, role: 'ASSISTANT', content: '', status: 'FAILED', errorMessage: safe.message, position, model: ai.chatModel },
      include: messageInclude,
    });
    return serializeMessage(failed, userId);
  } finally {
    clearTimeout(timer);
  }
}

export { getAI };
