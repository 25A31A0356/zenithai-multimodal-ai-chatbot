import crypto from 'node:crypto';
import type { Request, Response } from 'express';
import type { Prisma } from '@prisma/client';
import { prisma } from '../config/prisma';
import { parse } from '../middleware/validate';
import {
  getOwnedConversation,
  loadConversationMessages,
  serializeConversation,
} from '../services/chat.service';
import { removeUnreferencedAttachmentKeys } from '../services/image.service';
import { storage } from '../services/storage.service';
import { decryptMessageContent, decryptTitle, encryptTitle, getUserDek } from '../services/vault.service';
import {
  createConversationSchema,
  idParam,
  listConversationsSchema,
  renameConversationSchema,
} from '../validators/chat.validators';

export async function create(req: Request, res: Response) {
  const { title } = parse(createConversationSchema, req.body ?? {});
  const userId = req.user!.id;
  const id = crypto.randomUUID();
  const dek = await getUserDek(userId);
  const conv = await prisma.conversation.create({
    data: { id, userId, titleEncrypted: encryptTitle(id, userId, dek, title ?? 'New chat') },
  });
  res.status(201).json({ conversation: serializeConversation(conv, dek) });
}

export async function list(req: Request, res: Response) {
  const { search, cursor, limit } = parse(listConversationsSchema, req.query);
  const userId = req.user!.id;
  const dek = await getUserDek(userId);

  if (!search) {
    const rows = await prisma.conversation.findMany({
      where: { userId },
      orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
    });
    const hasMore = rows.length > limit;
    const items = rows.slice(0, limit).map((c) => serializeConversation(c, dek));
    res.json({ items, nextCursor: hasMore ? items[items.length - 1].id : null });
    return;
  }

  // Decrypt titles/messages in batches for this user only, keeping zero plaintext/search-tokens in DB.
  const q = search.toLowerCase();
  const batchSize = 50;
  let scanCursor = cursor;
  const matched: ReturnType<typeof serializeConversation>[] = [];

  while (matched.length <= limit) {
    const batch = await prisma.conversation.findMany({
      where: { userId },
      orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
      take: batchSize,
      ...(scanCursor ? { cursor: { id: scanCursor }, skip: 1 } : {}),
      include: {
        messages: { select: { id: true, contentEncrypted: true } },
        chunks: { select: { id: true } },
      },
    });
    if (batch.length === 0) break;

    for (const c of batch) {
      const title = decryptTitle(c.id, c.userId, dek, c.titleEncrypted);
      let isMatch = title.toLowerCase().includes(q);
      if (!isMatch) {
        for (const m of c.messages) {
          if (decryptMessageContent(m.id, c.id, dek, m.contentEncrypted).toLowerCase().includes(q)) {
            isMatch = true;
            break;
          }
        }
      }
      if (!isMatch && c.chunks.length > 0) {
        const archived = await loadConversationMessages(userId, c.id, dek);
        isMatch = archived.some((m) => m.content.toLowerCase().includes(q));
      }
      if (isMatch) {
        matched.push({ id: c.id, title, createdAt: c.createdAt, updatedAt: c.updatedAt });
        if (matched.length > limit) break;
      }
    }

    if (batch.length < batchSize) break;
    scanCursor = batch[batch.length - 1].id;
  }

  const hasMore = matched.length > limit;
  const items = matched.slice(0, limit);
  res.json({ items, nextCursor: hasMore ? items[items.length - 1].id : null });
}

export async function get(req: Request, res: Response) {
  const { id } = parse(idParam, req.params);
  const userId = req.user!.id;
  const conv = await getOwnedConversation(userId, id);
  const dek = await getUserDek(userId);
  const messages = await loadConversationMessages(userId, id, dek);
  res.json({
    conversation: serializeConversation(conv, dek),
    messages,
  });
}

export async function rename(req: Request, res: Response) {
  const { id } = parse(idParam, req.params);
  const { title } = parse(renameConversationSchema, req.body);
  const userId = req.user!.id;
  await getOwnedConversation(userId, id);
  const dek = await getUserDek(userId);
  const conv = await prisma.conversation.update({
    where: { id },
    data: { titleEncrypted: encryptTitle(id, userId, dek, title) },
  });
  res.json({ conversation: serializeConversation(conv, dek) });
}

export async function deleteConversations(where: Prisma.ConversationWhereInput) {
  const [attachments, chunks] = await Promise.all([
    prisma.attachment.findMany({
      where: { OR: [{ message: { conversation: where } }, { chunk: { conversation: where } }] },
      select: { storageKey: true },
    }),
    prisma.conversationChunk.findMany({
      where: { conversation: where },
      select: { storageKey: true },
    }),
  ]);
  const { count } = await prisma.conversation.deleteMany({ where }); // messages/chunks/attachments cascade
  if (chunks.length) {
    await storage
      .removeMany(chunks.map((c) => c.storageKey))
      .catch((e) => console.error('[storage] chunk cleanup failed', e));
  }
  await removeUnreferencedAttachmentKeys(attachments.map((a) => a.storageKey));
  return count;
}

export async function remove(req: Request, res: Response) {
  const { id } = parse(idParam, req.params);
  await getOwnedConversation(req.user!.id, id);
  await deleteConversations({ id, userId: req.user!.id });
  res.json({ message: 'Conversation deleted.' });
}

export async function clearAll(req: Request, res: Response) {
  const count = await deleteConversations({ userId: req.user!.id });
  res.json({ message: `Deleted ${count} conversation(s).`, count });
}
