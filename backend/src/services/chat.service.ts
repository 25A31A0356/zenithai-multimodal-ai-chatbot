import crypto from 'node:crypto';
import type { Request, Response } from 'express';
import type {
  Attachment,
  Conversation,
  ConversationChunk,
  FeedbackRating,
  Message,
  MessageFeedback,
  MessageRole,
  MessageStatus,
  MessageType,
  Prisma,
} from '@prisma/client';
import { env, isTest } from '../config/env';
import { prisma } from '../config/prisma';
import { badRequest, notFound } from '../utils/errors';
import { getAI, toSafeAIError, type AIProvider, type ChatTurn } from './ai.service';
import { imageAsDataUrl, removeUnreferencedAttachmentKeys } from './image.service';
import { storage } from './storage.service';
import {
  decryptAttachmentName,
  decryptChunk,
  decryptFeedbackComment,
  decryptMessageContent,
  decryptMessageError,
  decryptSummary,
  decryptTitle,
  encryptChunk,
  encryptFeedbackComment,
  encryptMessageContent,
  encryptMessageError,
  encryptSummary,
  encryptTitle,
  getUserDek,
} from './vault.service';

// ---------- types & serialization ----------

type MessageWithRelations = Message & { attachments?: Attachment[]; feedback?: MessageFeedback[] };
type ChunkWithAttachments = ConversationChunk & { attachments: Attachment[] };

export interface SerializedAttachment {
  id: string;
  url: string;
  mimeType: string;
  width: number;
  height: number;
  sizeBytes: number;
  originalName: string;
}

export interface SerializedMessage {
  id: string;
  conversationId: string;
  role: MessageRole;
  messageType: MessageType;
  content: string;
  status: MessageStatus;
  errorMessage: string | null;
  position: number;
  createdAt: Date | string;
  attachments: SerializedAttachment[];
  feedback: FeedbackRating | null;
}

interface ArchivedFeedbackRecord {
  userId: string;
  rating: FeedbackRating;
  comment: string | null;
}

export interface ArchivedMessageRecord {
  id: string;
  role: MessageRole;
  messageType: MessageType;
  content: string;
  status: MessageStatus;
  errorMessage: string | null;
  model: string | null;
  position: number;
  createdAt: string;
  feedbacks: ArchivedFeedbackRecord[];
}

export function serializeConversation(c: Pick<Conversation, 'id' | 'userId' | 'titleEncrypted' | 'createdAt' | 'updatedAt'>, dek: Buffer) {
  return {
    id: c.id,
    title: decryptTitle(c.id, c.userId, dek, c.titleEncrypted),
    createdAt: c.createdAt,
    updatedAt: c.updatedAt,
  };
}

function serializeAttachment(a: Attachment, userId: string, dek: Buffer): SerializedAttachment {
  return {
    id: a.id,
    url: `/api/attachments/${a.id}`,
    mimeType: a.mimeType,
    width: a.width,
    height: a.height,
    sizeBytes: a.sizeBytes,
    originalName: decryptAttachmentName(a.id, userId, dek, a.originalNameEncrypted),
  };
}

export function serializeMessage(m: MessageWithRelations, userId: string, dek: Buffer): SerializedMessage {
  return {
    id: m.id,
    conversationId: m.conversationId,
    role: m.role,
    messageType: m.messageType,
    content: decryptMessageContent(m.id, m.conversationId, dek, m.contentEncrypted),
    status: m.status,
    errorMessage: m.errorEncrypted ? decryptMessageError(m.id, m.conversationId, dek, m.errorEncrypted) : null,
    position: m.position,
    createdAt: m.createdAt,
    attachments: (m.attachments ?? []).map((a) => serializeAttachment(a, userId, dek)),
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

// ---------- chunk reading / archiving ----------

async function readChunkRecords(chunk: ConversationChunk, userId: string, dek: Buffer): Promise<ArchivedMessageRecord[]> {
  const sealed = await storage.get(chunk.storageKey);
  return JSON.parse(decryptChunk(chunk.id, chunk.conversationId, userId, dek, sealed)) as ArchivedMessageRecord[];
}

export async function loadConversationMessages(userId: string, conversationId: string, dek: Buffer): Promise<SerializedMessage[]> {
  const [chunks, hot] = await Promise.all([
    prisma.conversationChunk.findMany({
      where: { conversationId },
      orderBy: { startPos: 'asc' },
      include: { attachments: { orderBy: { createdAt: 'asc' } } },
    }),
    prisma.message.findMany({
      where: { conversationId },
      orderBy: { position: 'asc' },
      include: messageInclude,
    }),
  ]);

  const out: SerializedMessage[] = [];
  for (const chunk of chunks) {
    const recs = await readChunkRecords(chunk, userId, dek);
    for (const r of recs) {
      out.push({
        id: r.id,
        conversationId,
        role: r.role,
        messageType: r.messageType,
        content: r.content,
        status: r.status,
        errorMessage: r.errorMessage,
        position: r.position,
        createdAt: r.createdAt,
        attachments: chunk.attachments.filter((a) => a.archivedMessageId === r.id).map((a) => serializeAttachment(a, userId, dek)),
        feedback: r.feedbacks.find((f) => f.userId === userId)?.rating ?? null,
      });
    }
  }
  for (const m of hot) out.push(serializeMessage(m, userId, dek));
  return out;
}

export async function compactConversationIfNeeded(userId: string, conversationId: string) {
  const dek = await getUserDek(userId);
  let hotCount = await prisma.message.count({ where: { conversationId } });
  const threshold = env.CHAT_HOT_MESSAGES + env.CHAT_CHUNK_SIZE;

  while (hotCount >= threshold) {
    const oldest = await prisma.message.findMany({
      where: { conversationId },
      orderBy: { position: 'asc' },
      take: env.CHAT_CHUNK_SIZE,
      include: messageInclude,
    });
    if (oldest.length < env.CHAT_CHUNK_SIZE || oldest.some((m) => m.status === 'STREAMING')) break;

    const records: ArchivedMessageRecord[] = oldest.map((m) => ({
      id: m.id,
      role: m.role,
      messageType: m.messageType,
      content: decryptMessageContent(m.id, conversationId, dek, m.contentEncrypted),
      status: m.status,
      errorMessage: m.errorEncrypted ? decryptMessageError(m.id, conversationId, dek, m.errorEncrypted) : null,
      model: m.model,
      position: m.position,
      createdAt: m.createdAt.toISOString(),
      feedbacks: (m.feedback ?? []).map((f) => ({
        userId: f.userId,
        rating: f.rating,
        comment: f.commentEncrypted ? decryptFeedbackComment(f.id, f.userId, dek, f.commentEncrypted) : null,
      })),
    }));

    const chunkId = crypto.randomUUID();
    const storageKey = `users/${userId}/chunks/${chunkId}.bin`;
    const sealed = encryptChunk(chunkId, conversationId, userId, dek, JSON.stringify(records));
    await storage.put(storageKey, sealed, 'application/octet-stream');

    const attMoves = oldest.flatMap((m) => (m.attachments ?? []).map((a) => ({ id: a.id, messageId: m.id })));
    const archivedIds = oldest.map((m) => m.id);

    try {
      await prisma.$transaction(async (tx) => {
        await tx.conversationChunk.create({
          data: {
            id: chunkId,
            conversationId,
            startPos: oldest[0].position,
            endPos: oldest[oldest.length - 1].position,
            messageCount: oldest.length,
            storageKey,
          },
        });
        for (const a of attMoves) {
          await tx.attachment.update({
            where: { id: a.id },
            data: { messageId: null, chunkId, archivedMessageId: a.messageId },
          });
        }
        await tx.message.deleteMany({ where: { id: { in: archivedIds } } });
      });
    } catch (e) {
      await storage.removeMany([storageKey]).catch(() => undefined);
      throw e;
    }

    hotCount -= oldest.length;
  }
}

/** Finds an archived message in user's chunks (used when editing/regenerating/giving feedback on old history). */
async function findArchivedMessage(
  userId: string,
  messageId: string,
  conversationId?: string,
): Promise<{ chunk: ChunkWithAttachments; records: ArchivedMessageRecord[]; target: ArchivedMessageRecord } | null> {
  const dek = await getUserDek(userId);
  const chunks = await prisma.conversationChunk.findMany({
    where: conversationId ? { conversationId, conversation: { userId } } : { conversation: { userId } },
    orderBy: { startPos: 'asc' },
    include: { attachments: { orderBy: { createdAt: 'asc' } } },
  });
  for (const chunk of chunks) {
    const records = await readChunkRecords(chunk, userId, dek);
    const target = records.find((r) => r.id === messageId);
    if (target) return { chunk, records, target };
  }
  return null;
}

/** Unpacks messages from `chunk` up to `targetPos` (inclusive or exclusive) back into hot `messages`, removing anything newer. */
async function restoreChunkSliceToHot(
  userId: string,
  conversationId: string,
  chunk: ChunkWithAttachments,
  records: ArchivedMessageRecord[],
  targetPos: number,
  inclusive: boolean,
  editedContent?: string,
) {
  const dek = await getUserDek(userId);
  const keep = records.filter((r) => (inclusive ? r.position <= targetPos : r.position < targetPos));
  const keepIds = new Set(keep.map((r) => r.id));

  const [hotAtts, laterChunks] = await Promise.all([
    prisma.attachment.findMany({
      where: { message: { conversationId } },
      select: { storageKey: true },
    }),
    prisma.conversationChunk.findMany({
      where: { conversationId, startPos: { gte: chunk.startPos } },
      include: { attachments: { select: { storageKey: true, archivedMessageId: true } } },
    }),
  ]);

  const removedChunkKeys = laterChunks.map((c) => c.storageKey);
  const candidateAttKeys = [
    ...hotAtts.map((a) => a.storageKey),
    ...laterChunks.flatMap((c) => c.attachments.filter((a) => !a.archivedMessageId || !keepIds.has(a.archivedMessageId)).map((a) => a.storageKey)),
  ];

  await prisma.$transaction(async (tx) => {
    await tx.message.deleteMany({ where: { conversationId } });

    for (const r of keep) {
      const text = editedContent !== undefined && r.position === targetPos ? editedContent : r.content;
      await tx.message.create({
        data: {
          id: r.id,
          conversationId,
          role: r.role,
          messageType: r.messageType,
          contentEncrypted: encryptMessageContent(r.id, conversationId, dek, text),
          status: r.status,
          errorEncrypted: r.errorMessage ? encryptMessageError(r.id, conversationId, dek, r.errorMessage) : null,
          model: r.model,
          position: r.position,
          createdAt: new Date(r.createdAt),
        },
      });
      const atts = chunk.attachments.filter((a) => a.archivedMessageId === r.id);
      for (const a of atts) {
        await tx.attachment.update({
          where: { id: a.id },
          data: { chunkId: null, archivedMessageId: null, messageId: r.id },
        });
      }
      for (const fb of r.feedbacks) {
        const fbId = crypto.randomUUID();
        await tx.messageFeedback.create({
          data: {
            id: fbId,
            messageId: r.id,
            userId: fb.userId,
            rating: fb.rating,
            commentEncrypted: fb.comment != null ? encryptFeedbackComment(fbId, fb.userId, dek, fb.comment) : null,
          },
        });
      }
    }

    await tx.conversationChunk.deleteMany({ where: { conversationId, startPos: { gte: chunk.startPos } } });
    await tx.conversation.update({
      where: { id: conversationId },
      data: { summaryEncrypted: null, summarizedUntilPos: -1 },
    });
  });

  if (removedChunkKeys.length) {
    await storage.removeMany(removedChunkKeys).catch((e) => console.error('[storage] chunk cleanup failed', e));
  }
  await removeUnreferencedAttachmentKeys(candidateAttKeys);
}

export async function updateArchivedMessageFeedback(userId: string, messageId: string, rating: FeedbackRating | null, comment?: string) {
  const found = await findArchivedMessage(userId, messageId);
  if (!found) throw notFound('Message');
  if (found.target.role !== 'ASSISTANT') throw badRequest('Feedback can only be given on assistant messages.');
  const dek = await getUserDek(userId);
  const idx = found.target.feedbacks.findIndex((f) => f.userId === userId);
  if (rating === null) {
    if (idx !== -1) found.target.feedbacks.splice(idx, 1);
  } else {
    const entry: ArchivedFeedbackRecord = { userId, rating, comment: comment ?? null };
    if (idx !== -1) found.target.feedbacks[idx] = entry;
    else found.target.feedbacks.push(entry);
  }
  const sealed = encryptChunk(found.chunk.id, found.chunk.conversationId, userId, dek, JSON.stringify(found.records));
  await storage.put(found.chunk.storageKey, sealed, 'application/octet-stream');
}

// ---------- conversation + message creation ----------

export const titleFromText = (text: string) => {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (!clean) return 'Image conversation';
  return clean.length > 60 ? `${clean.slice(0, 57).trimEnd()}…` : clean;
};

async function nextPosition(conversationId: string) {
  const [msgAgg, chunkAgg] = await Promise.all([
    prisma.message.aggregate({ where: { conversationId }, _max: { position: true } }),
    prisma.conversationChunk.aggregate({ where: { conversationId }, _max: { endPos: true } }),
  ]);
  return Math.max(msgAgg._max.position ?? -1, chunkAgg._max.endPos ?? -1) + 1;
}

/** Returns the conversation to write into, creating it on the first message. */
export async function resolveConversation(userId: string, conversationId: string | undefined, firstText: string) {
  if (conversationId) return { conversation: await getOwnedConversation(userId, conversationId), isNew: false };
  const id = crypto.randomUUID();
  const dek = await getUserDek(userId);
  const conversation = await prisma.conversation.create({
    data: { id, userId, titleEncrypted: encryptTitle(id, userId, dek, titleFromText(firstText)) },
  });
  return { conversation, isNew: true };
}

export async function createUserMessage(
  userId: string,
  conversationId: string,
  content: string,
  messageType: MessageType,
  attachmentIds: string[] = [],
) {
  const id = crypto.randomUUID();
  const dek = await getUserDek(userId);
  const position = await nextPosition(conversationId);
  const msg = await prisma.message.create({
    data: {
      id,
      conversationId,
      role: 'USER',
      messageType,
      contentEncrypted: encryptMessageContent(id, conversationId, dek, content),
      position,
    },
  });
  if (attachmentIds.length) {
    await prisma.attachment.updateMany({ where: { id: { in: attachmentIds } }, data: { messageId: msg.id } });
  }
  await prisma.conversation.update({ where: { id: conversationId }, data: { updatedAt: new Date() } });
  return prisma.message.findUniqueOrThrow({ where: { id: msg.id }, include: messageInclude });
}

/** Edits a user message and removes everything after it, so the answer can be regenerated. */
export async function editUserMessage(userId: string, conversationId: string, messageId: string, content: string) {
  const dek = await getUserDek(userId);
  const msg = await prisma.message.findFirst({ where: { id: messageId, conversationId, conversation: { userId } } });
  if (msg) {
    if (msg.role !== 'USER') throw badRequest('Only your own messages can be edited.');
    const removedAtts = await prisma.attachment.findMany({
      where: { message: { conversationId, position: { gt: msg.position } } },
      select: { storageKey: true },
    });
    await prisma.$transaction([
      prisma.message.deleteMany({ where: { conversationId, position: { gt: msg.position } } }),
      prisma.message.update({
        where: { id: msg.id },
        data: { contentEncrypted: encryptMessageContent(msg.id, conversationId, dek, content) },
      }),
      prisma.conversation.update({
        where: { id: conversationId },
        data: { summaryEncrypted: null, summarizedUntilPos: -1 },
      }),
    ]);
    await removeUnreferencedAttachmentKeys(removedAtts.map((a) => a.storageKey));
    return prisma.message.findUniqueOrThrow({ where: { id: msg.id }, include: messageInclude });
  }

  const archived = await findArchivedMessage(userId, messageId, conversationId);
  if (!archived) throw notFound('Message');
  if (archived.target.role !== 'USER') throw badRequest('Only your own messages can be edited.');
  await restoreChunkSliceToHot(userId, conversationId, archived.chunk, archived.records, archived.target.position, true, content);
  return prisma.message.findUniqueOrThrow({ where: { id: messageId }, include: messageInclude });
}

/** Removes an assistant message (and anything after it) before regenerating it. */
export async function prepareRegenerate(userId: string, messageId: string) {
  const msg = await prisma.message.findFirst({ where: { id: messageId, conversation: { userId } } });
  if (msg) {
    if (msg.role !== 'ASSISTANT') throw badRequest('Only assistant messages can be regenerated.');
    const removedAtts = await prisma.attachment.findMany({
      where: { message: { conversationId: msg.conversationId, position: { gte: msg.position } } },
      select: { storageKey: true },
    });
    await prisma.$transaction([
      prisma.message.deleteMany({ where: { conversationId: msg.conversationId, position: { gte: msg.position } } }),
      prisma.conversation.update({
        where: { id: msg.conversationId },
        data: { summaryEncrypted: null, summarizedUntilPos: -1 },
      }),
    ]);
    await removeUnreferencedAttachmentKeys(removedAtts.map((a) => a.storageKey));
    return msg.conversationId;
  }

  const archived = await findArchivedMessage(userId, messageId);
  if (!archived) throw notFound('Message');
  if (archived.target.role !== 'ASSISTANT') throw badRequest('Only assistant messages can be regenerated.');
  await restoreChunkSliceToHot(userId, archived.chunk.conversationId, archived.chunk, archived.records, archived.target.position, false);
  return archived.chunk.conversationId;
}

// ---------- AI context & rolling summary ----------

/** Builds the multi-turn context: rolling summary (when older turns fall outside window) + recent turns + recent images. */
export async function buildContext(userId: string, conversationId: string): Promise<ChatTurn[]> {
  const dek = await getUserDek(userId);
  const [conv, hot] = await Promise.all([
    prisma.conversation.findUniqueOrThrow({
      where: { id: conversationId },
      select: { summaryEncrypted: true, summarizedUntilPos: true },
    }),
    prisma.message.findMany({
      where: { conversationId, status: 'COMPLETE' },
      orderBy: { position: 'desc' },
      take: env.AI_CONTEXT_MESSAGES,
      include: { attachments: { orderBy: { createdAt: 'asc' } } },
    }),
  ]);
  hot.reverse();

  interface ContextItem {
    position: number;
    role: MessageRole;
    messageType: MessageType;
    text: string;
    attachments: { userId: string; storageKey: string; id: string }[];
  }

  let items: ContextItem[] = hot.map((m) => ({
    position: m.position,
    role: m.role,
    messageType: m.messageType,
    text: decryptMessageContent(m.id, conversationId, dek, m.contentEncrypted),
    attachments: m.attachments,
  }));

  // If hot messages have fewer than AI_CONTEXT_MESSAGES, top up from the newest archived chunk(s).
  if (items.length < env.AI_CONTEXT_MESSAGES) {
    const needed = env.AI_CONTEXT_MESSAGES - items.length;
    const chunks = await prisma.conversationChunk.findMany({
      where: { conversationId },
      orderBy: { startPos: 'desc' },
      include: { attachments: { orderBy: { createdAt: 'asc' } } },
    });
    const archivedPrefix: ContextItem[] = [];
    for (const chunk of chunks) {
      const recs = (await readChunkRecords(chunk, userId, dek)).filter((r) => r.status === 'COMPLETE');
      const mapped: ContextItem[] = recs.map((r) => ({
        position: r.position,
        role: r.role,
        messageType: r.messageType,
        text: r.content,
        attachments: chunk.attachments.filter((a) => a.archivedMessageId === r.id),
      }));
      archivedPrefix.unshift(...mapped);
      if (archivedPrefix.length >= needed) break;
    }
    items = [...archivedPrefix.slice(-needed), ...items];
  }

  // Most recent images keep their pixels; older ones become a text note.
  let imageBudget = env.AI_CONTEXT_IMAGES;
  const keep = new Set<string>();
  for (let i = items.length - 1; i >= 0; i--) {
    for (const a of [...items[i].attachments].reverse()) {
      if (imageBudget > 0) {
        keep.add(a.id);
        imageBudget--;
      }
    }
  }

  const turns: ChatTurn[] = [];
  const earliestIncludedPos = items[0]?.position ?? 0;
  if (conv.summaryEncrypted && earliestIncludedPos > 0 && conv.summarizedUntilPos >= 0) {
    const summary = decryptSummary(conversationId, userId, dek, conv.summaryEncrypted);
    if (summary.trim()) {
      turns.push({ role: 'user', text: `[Earlier conversation summary — use as context]\n${summary}` });
      turns.push({ role: 'assistant', text: 'Understood. I will keep that earlier context in mind.' });
    }
  }

  for (const m of items) {
    if (m.role === 'ASSISTANT') {
      if (m.text.trim()) turns.push({ role: 'assistant', text: m.text });
      continue;
    }
    const images: string[] = [];
    let omitted = 0;
    for (const a of m.attachments) {
      if (keep.has(a.id)) images.push(await imageAsDataUrl(a));
      else omitted++;
    }
    let text = m.text;
    if (!text.trim() && m.attachments.length) text = 'Please describe and analyze this image.';
    if (omitted) text += `\n[${omitted} earlier image(s) omitted from context]`;
    if (m.messageType === 'VOICE_TRANSCRIPT') text = `(voice message) ${text}`;
    turns.push({ role: 'user', text, images });
  }
  while (turns.length && turns[0].role === 'assistant') turns.shift();
  return turns;
}

/** Updates a compact encrypted rolling summary once a conversation grows past 10 completed messages. */
async function maybeUpdateSummary(ai: AIProvider, userId: string, conversationId: string, signal: AbortSignal) {
  const dek = await getUserDek(userId);
  const conv = await prisma.conversation.findUnique({
    where: { id: conversationId },
    select: { summaryEncrypted: true, summarizedUntilPos: true },
  });
  if (!conv) return;

  const all = (await loadConversationMessages(userId, conversationId, dek)).filter((m) => m.status === 'COMPLETE');
  if (all.length <= 10) return;
  const cutPos = all[all.length - 6].position; // keep newest 6 turns untouched verbatim
  if (cutPos - conv.summarizedUntilPos < 6) return;

  const newTurns = all.filter((m) => m.position > conv.summarizedUntilPos && m.position <= cutPos);
  if (!newTurns.length) return;

  const prev = conv.summaryEncrypted ? decryptSummary(conversationId, userId, dek, conv.summaryEncrypted) : '';
  const transcript = newTurns
    .map((m) => `${m.role === 'USER' ? 'User' : 'Assistant'}: ${m.content.slice(0, 600)}`)
    .join('\n');

  const prompt = prev
    ? `Update this concise conversation summary (max 150 words, factual key points & user goals only) by merging the new turns.\n\nPrevious summary:\n${prev}\n\nNew turns:\n${transcript}`
    : `Summarize the key facts, decisions and user goals from this conversation in max 150 words:\n\n${transcript}`;

  const summary = (await ai.complete([{ role: 'user', text: prompt }], signal, 220)).trim();
  if (!summary) return;
  await prisma.conversation.update({
    where: { id: conversationId },
    data: { summaryEncrypted: encryptSummary(conversationId, userId, dek, summary), summarizedUntilPos: cutPos },
  });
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

async function maybeAutoTitle(ai: AIProvider, userId: string, conversationId: string, firstText: string, signal: AbortSignal) {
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
    const dek = await getUserDek(userId);
    await prisma.conversation.update({
      where: { id: conversationId },
      data: { titleEncrypted: encryptTitle(conversationId, userId, dek, title) },
    });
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
  const { conversationId, userId } = opts;
  const dek = await getUserDek(userId);
  const assistantId = crypto.randomUUID();
  const assistant = await prisma.message.create({
    data: {
      id: assistantId,
      conversationId,
      role: 'ASSISTANT',
      messageType: 'TEXT',
      contentEncrypted: encryptMessageContent(assistantId, conversationId, dek, ''),
      status: 'STREAMING',
      position: await nextPosition(conversationId),
      model: ai.chatModel,
    },
  });

  startSSE(res);
  const conv = await prisma.conversation.findUniqueOrThrow({ where: { id: conversationId } });
  sse(res, 'meta', {
    conversation: serializeConversation(conv, dek),
    isNewConversation: opts.isNewConversation,
    userMessage: opts.userMessage ? serializeMessage(opts.userMessage, userId, dek) : null,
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
    const turns = await buildContext(userId, conversationId);
    for await (const delta of ai.streamChat(turns, controller.signal)) {
      text += delta;
      sse(res, 'delta', { text: delta });
    }
    if (!text.trim()) throw new Error('empty');
    const saved = await prisma.message.update({
      where: { id: assistant.id },
      data: {
        contentEncrypted: encryptMessageContent(assistant.id, conversationId, dek, text),
        status: 'COMPLETE',
        errorEncrypted: null,
      },
      include: messageInclude,
    });
    await prisma.conversation.update({ where: { id: conversationId }, data: { updatedAt: new Date() } });
    sse(res, 'done', { message: serializeMessage(saved, userId, dek) });

    if (opts.isNewConversation && !clientGone) {
      const first = opts.userMessage ? decryptMessageContent(opts.userMessage.id, conversationId, dek, opts.userMessage.contentEncrypted) : '';
      const t = new AbortController();
      const tt = setTimeout(() => t.abort(), 15_000);
      const title = await maybeAutoTitle(ai, userId, conversationId, first, t.signal);
      clearTimeout(tt);
      if (title) sse(res, 'title', { conversationId, title });
    }

    if (!clientGone) {
      const st = new AbortController();
      const stt = setTimeout(() => st.abort(), 15_000);
      await maybeUpdateSummary(ai, userId, conversationId, st.signal).catch(() => undefined);
      clearTimeout(stt);
      await compactConversationIfNeeded(userId, conversationId).catch((e) =>
        console.error('[compact] archiving failed:', e instanceof Error ? e.message : e),
      );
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
      data: {
        contentEncrypted: encryptMessageContent(assistant.id, conversationId, dek, text),
        status: 'FAILED',
        errorEncrypted: encryptMessageError(assistant.id, conversationId, dek, safe.message),
      },
      include: messageInclude,
    });
    sse(res, 'error', { ...safe, message: safe.message, failedMessage: serializeMessage(failed, userId, dek) });
  } finally {
    clearTimeout(timer);
    clearInterval(heartbeat);
    if (!res.writableEnded) res.end();
  }
}

/** Temporary (incognito) SSE stream: holds turns in memory only and saves zero rows or files. */
export async function streamTemporaryReply(req: Request, res: Response, ai: AIProvider, turns: ChatTurn[], tempImages?: string[]) {
  const assistantId = `temp-${crypto.randomUUID()}`;
  startSSE(res);
  sse(res, 'meta', { temporary: true, assistantMessageId: assistantId, ...(tempImages?.length ? { tempImages } : {}) });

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
    for await (const delta of ai.streamChat(turns, controller.signal)) {
      text += delta;
      sse(res, 'delta', { text: delta });
    }
    if (!text.trim()) throw new Error('empty');
    sse(res, 'done', {
      message: {
        id: assistantId,
        conversationId: '',
        role: 'ASSISTANT',
        messageType: 'TEXT',
        content: text,
        status: 'COMPLETE',
        errorMessage: null,
        position: turns.length,
        createdAt: new Date().toISOString(),
        attachments: [],
        feedback: null,
      },
    });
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
    sse(res, 'error', { ...safe, message: safe.message });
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
  const dek = await getUserDek(userId);
  const position = await nextPosition(conversationId);
  const id = crypto.randomUUID();
  try {
    const turns = await buildContext(userId, conversationId);
    let text = '';
    for await (const d of ai.streamChat(turns, controller.signal)) text += d;
    if (!text.trim()) throw badRequest('The AI returned an empty answer. Please try again.');
    const saved = await prisma.message.create({
      data: {
        id,
        conversationId,
        role: 'ASSISTANT',
        contentEncrypted: encryptMessageContent(id, conversationId, dek, text),
        position,
        model: ai.chatModel,
      },
      include: messageInclude,
    });
    await prisma.conversation.update({ where: { id: conversationId }, data: { updatedAt: new Date() } });
    await compactConversationIfNeeded(userId, conversationId).catch(() => undefined);
    return serializeMessage(saved, userId, dek);
  } catch (err) {
    const safe = toSafeAIError(err);
    const failed = await prisma.message.create({
      data: {
        id,
        conversationId,
        role: 'ASSISTANT',
        contentEncrypted: encryptMessageContent(id, conversationId, dek, ''),
        status: 'FAILED',
        errorEncrypted: encryptMessageError(id, conversationId, dek, safe.message),
        position,
        model: ai.chatModel,
      },
      include: messageInclude,
    });
    return serializeMessage(failed, userId, dek);
  } finally {
    clearTimeout(timer);
  }
}

export { getAI };
