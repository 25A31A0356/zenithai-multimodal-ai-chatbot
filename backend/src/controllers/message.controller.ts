import type { Request, Response } from 'express';
import { prisma } from '../config/prisma';
import { parse } from '../middleware/validate';
import { getAI } from '../services/ai.service';
import {
  completeAssistantReply,
  createUserMessage,
  getOwnedConversation,
  getOwnedMessage,
  messageInclude,
  prepareRegenerate,
  serializeMessage,
  streamAssistantReply,
} from '../services/chat.service';
import { badRequest } from '../utils/errors';
import { feedbackSchema, idParam, sendMessageSchema } from '../validators/chat.validators';

export async function list(req: Request, res: Response) {
  const { id } = parse(idParam, req.params);
  await getOwnedConversation(req.user!.id, id);
  const messages = await prisma.message.findMany({
    where: { conversationId: id },
    orderBy: { position: 'asc' },
    include: messageInclude,
  });
  res.json({ messages: messages.map((m) => serializeMessage(m, req.user!.id)) });
}

/** Non-streaming send: saves the user message and returns the full AI reply as JSON. */
export async function send(req: Request, res: Response) {
  const { id } = parse(idParam, req.params);
  const body = parse(sendMessageSchema, req.body);
  await getOwnedConversation(req.user!.id, id);
  const ai = getAI(); // throws AI_NOT_CONFIGURED before anything is saved
  const userMessage = await createUserMessage(id, body.content, body.messageType);
  const assistantMessage = await completeAssistantReply(req.user!.id, id, ai);
  res.status(201).json({ userMessage: serializeMessage(userMessage, req.user!.id), assistantMessage });
}

export async function feedback(req: Request, res: Response) {
  const { id } = parse(idParam, req.params);
  const { rating, comment } = parse(feedbackSchema, req.body);
  const msg = await getOwnedMessage(req.user!.id, id);
  if (msg.role !== 'ASSISTANT') throw badRequest('Feedback can only be given on assistant messages.');
  const key = { messageId_userId: { messageId: id, userId: req.user!.id } };
  if (rating === null) {
    await prisma.messageFeedback.deleteMany({ where: { messageId: id, userId: req.user!.id } });
  } else {
    await prisma.messageFeedback.upsert({
      where: key,
      create: { messageId: id, userId: req.user!.id, rating, comment },
      update: { rating, comment },
    });
  }
  res.json({ messageId: id, feedback: rating });
}

/** Streams a new answer for an assistant message (also used for "Retry" on failures). */
export async function regenerate(req: Request, res: Response) {
  const { id } = parse(idParam, req.params);
  await getOwnedMessage(req.user!.id, id);
  const ai = getAI();
  const conversationId = await prepareRegenerate(req.user!.id, id);
  await streamAssistantReply(req, res, ai, { userId: req.user!.id, conversationId, isNewConversation: false });
}
