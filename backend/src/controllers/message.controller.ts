import crypto from 'node:crypto';
import type { Request, Response } from 'express';
import { prisma } from '../config/prisma';
import { parse } from '../middleware/validate';
import { getAI } from '../services/ai.service';
import {
  completeAssistantReply,
  createUserMessage,
  getOwnedConversation,
  loadConversationMessages,
  prepareRegenerate,
  serializeMessage,
  streamAssistantReply,
  updateArchivedMessageFeedback,
} from '../services/chat.service';
import { encryptFeedbackComment, getUserDek } from '../services/vault.service';
import { badRequest } from '../utils/errors';
import { feedbackSchema, idParam, sendMessageSchema } from '../validators/chat.validators';

export async function list(req: Request, res: Response) {
  const { id } = parse(idParam, req.params);
  const userId = req.user!.id;
  await getOwnedConversation(userId, id);
  const dek = await getUserDek(userId);
  const messages = await loadConversationMessages(userId, id, dek);
  res.json({ messages });
}

/** Non-streaming send: saves the user message and returns the full AI reply as JSON. */
export async function send(req: Request, res: Response) {
  const { id } = parse(idParam, req.params);
  const body = parse(sendMessageSchema, req.body);
  const userId = req.user!.id;
  await getOwnedConversation(userId, id);
  const ai = getAI(); // throws AI_NOT_CONFIGURED before anything is saved
  const dek = await getUserDek(userId);
  const userMessage = await createUserMessage(userId, id, body.content, body.messageType);
  const assistantMessage = await completeAssistantReply(userId, id, ai);
  res.status(201).json({ userMessage: serializeMessage(userMessage, userId, dek), assistantMessage });
}

export async function feedback(req: Request, res: Response) {
  const { id } = parse(idParam, req.params);
  const { rating, comment } = parse(feedbackSchema, req.body);
  const userId = req.user!.id;
  const msg = await prisma.message.findFirst({ where: { id, conversation: { userId } } });
  if (!msg) {
    await updateArchivedMessageFeedback(userId, id, rating, comment);
    res.json({ messageId: id, feedback: rating });
    return;
  }
  if (msg.role !== 'ASSISTANT') throw badRequest('Feedback can only be given on assistant messages.');
  const key = { messageId_userId: { messageId: id, userId } };
  if (rating === null) {
    await prisma.messageFeedback.deleteMany({ where: { messageId: id, userId } });
  } else {
    const dek = comment !== undefined ? await getUserDek(userId) : null;
    const existing = await prisma.messageFeedback.findUnique({ where: key, select: { id: true } });
    if (existing) {
      await prisma.messageFeedback.update({
        where: key,
        data: {
          rating,
          ...(comment !== undefined ? { commentEncrypted: encryptFeedbackComment(existing.id, userId, dek!, comment) } : {}),
        },
      });
    } else {
      const fbId = crypto.randomUUID();
      await prisma.messageFeedback.create({
        data: {
          id: fbId,
          messageId: id,
          userId,
          rating,
          commentEncrypted: comment !== undefined ? encryptFeedbackComment(fbId, userId, dek!, comment) : null,
        },
      });
    }
  }
  res.json({ messageId: id, feedback: rating });
}

/** Streams a new answer for an assistant message (also used for "Retry" on failures). */
export async function regenerate(req: Request, res: Response) {
  const { id } = parse(idParam, req.params);
  const ai = getAI();
  const conversationId = await prepareRegenerate(req.user!.id, id);
  await streamAssistantReply(req, res, ai, { userId: req.user!.id, conversationId, isNewConversation: false });
}
