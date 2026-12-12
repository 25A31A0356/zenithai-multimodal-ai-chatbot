import type { Request, Response } from 'express';
import type { Prisma } from '@prisma/client';
import { prisma } from '../config/prisma';
import { parse } from '../middleware/validate';
import { getOwnedConversation, messageInclude, serializeMessage } from '../services/chat.service';
import { storage } from '../services/storage.service';
import {
  createConversationSchema,
  idParam,
  listConversationsSchema,
  renameConversationSchema,
} from '../validators/chat.validators';

const summary = (c: { id: string; title: string; createdAt: Date; updatedAt: Date }) => ({
  id: c.id,
  title: c.title,
  createdAt: c.createdAt,
  updatedAt: c.updatedAt,
});

export async function create(req: Request, res: Response) {
  const { title } = parse(createConversationSchema, req.body ?? {});
  const conv = await prisma.conversation.create({ data: { userId: req.user!.id, ...(title ? { title } : {}) } });
  res.status(201).json({ conversation: summary(conv) });
}

export async function list(req: Request, res: Response) {
  const { search, cursor, limit } = parse(listConversationsSchema, req.query);
  const where: Prisma.ConversationWhereInput = { userId: req.user!.id };
  if (search) {
    where.OR = [
      { title: { contains: search, mode: 'insensitive' } },
      { messages: { some: { content: { contains: search, mode: 'insensitive' } } } },
    ];
  }
  const rows = await prisma.conversation.findMany({
    where,
    orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
    take: limit + 1,
    ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
  });
  const hasMore = rows.length > limit;
  const items = rows.slice(0, limit).map(summary);
  res.json({ items, nextCursor: hasMore ? items[items.length - 1].id : null });
}

export async function get(req: Request, res: Response) {
  const { id } = parse(idParam, req.params);
  const conv = await getOwnedConversation(req.user!.id, id);
  const messages = await prisma.message.findMany({
    where: { conversationId: id },
    orderBy: { position: 'asc' },
    include: messageInclude,
  });
  res.json({ conversation: summary(conv), messages: messages.map((m) => serializeMessage(m, req.user!.id)) });
}

export async function rename(req: Request, res: Response) {
  const { id } = parse(idParam, req.params);
  const { title } = parse(renameConversationSchema, req.body);
  await getOwnedConversation(req.user!.id, id);
  const conv = await prisma.conversation.update({ where: { id }, data: { title } });
  res.json({ conversation: summary(conv) });
}

async function deleteConversations(where: Prisma.ConversationWhereInput) {
  const attachments = await prisma.attachment.findMany({
    where: { message: { conversation: where } },
    select: { storageKey: true },
  });
  const { count } = await prisma.conversation.deleteMany({ where }); // messages/attachments cascade
  await storage.removeMany(attachments.map((a) => a.storageKey)).catch((e) => console.error('[storage] cleanup failed', e));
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
