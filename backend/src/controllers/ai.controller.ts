import type { Request, Response } from 'express';
import { aiSettings, env } from '../config/env';
import { prisma } from '../config/prisma';
import { parse } from '../middleware/validate';
import { getAI, toSafeAIError } from '../services/ai.service';
import { validateAudio } from '../services/audio.service';
import {
  createUserMessage,
  editUserMessage,
  getOwnedConversation,
  resolveConversation,
  streamAssistantReply,
} from '../services/chat.service';
import { storeImages } from '../services/image.service';
import { storage } from '../services/storage.service';
import { badRequest } from '../utils/errors';
import { chatSchema, imageQuestionSchema, transcribeSchema } from '../validators/chat.validators';

/** POST /api/ai/chat — text message (or edit & resubmit), streamed reply (SSE). */
export async function chat(req: Request, res: Response) {
  const body = parse(chatSchema, req.body);
  const ai = getAI(); // clear 503 "AI not configured" before anything is saved
  const userId = req.user!.id;

  if (body.editMessageId) {
    if (!body.conversationId) throw badRequest('conversationId is required when editing a message.');
    await getOwnedConversation(userId, body.conversationId);
    const edited = await editUserMessage(userId, body.conversationId, body.editMessageId, body.content);
    return streamAssistantReply(req, res, ai, {
      userId,
      conversationId: body.conversationId,
      isNewConversation: false,
      userMessage: edited,
    });
  }

  const { conversation, isNew } = await resolveConversation(userId, body.conversationId, body.content);
  const userMessage = await createUserMessage(conversation.id, body.content, body.messageType);
  await streamAssistantReply(req, res, ai, { userId, conversationId: conversation.id, isNewConversation: isNew, userMessage });
}

/** POST /api/ai/image-question — multipart: images[] + question (+ conversationId). Streamed reply. */
export async function imageQuestion(req: Request, res: Response) {
  const body = parse(imageQuestionSchema, req.body ?? {});
  const files = (req.files as Express.Multer.File[] | undefined) ?? [];
  if (!files.length) throw badRequest('Please attach at least one image (JPG, PNG or WEBP).');
  if (files.length > env.MAX_IMAGES_PER_MESSAGE) throw badRequest(`You can attach up to ${env.MAX_IMAGES_PER_MESSAGE} images.`);
  const ai = getAI();
  const userId = req.user!.id;
  if (body.conversationId) await getOwnedConversation(userId, body.conversationId);

  // Validate + store every image before creating anything else.
  const attachments = await storeImages(userId, files);
  try {
    const { conversation, isNew } = await resolveConversation(userId, body.conversationId, body.question);
    const userMessage = await createUserMessage(
      conversation.id,
      body.question,
      'IMAGE',
      attachments.map((a) => a.id),
    );
    await streamAssistantReply(req, res, ai, { userId, conversationId: conversation.id, isNewConversation: isNew, userMessage });
  } catch (e) {
    // Don't leave orphaned files if the message could not be created.
    const orphans = await prisma.attachment.findMany({ where: { id: { in: attachments.map((a) => a.id) }, messageId: null } });
    if (orphans.length) {
      await prisma.attachment.deleteMany({ where: { id: { in: orphans.map((o) => o.id) } } });
      await storage.removeMany(orphans.map((o) => o.storageKey)).catch(() => undefined);
    }
    throw e;
  }
}

/** POST /api/ai/transcribe — multipart: audio (+ language). Returns text; never sends it as a message. */
export async function transcribe(req: Request, res: Response) {
  const { language } = parse(transcribeSchema, req.body ?? {});
  const kind = validateAudio(req.file);
  const ai = getAI();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), env.AI_TIMEOUT_MS);
  try {
    const text = await ai.transcribe(req.file!.buffer, `recording.${kind.ext}`, kind.mime, language.toLowerCase(), controller.signal);
    if (!text.trim()) throw badRequest("We couldn't hear any speech in that recording. Please try again.");
    res.json({ text: text.trim() });
  } catch (e) {
    throw toSafeAIError(e);
  } finally {
    clearTimeout(timer);
  }
}

/** GET /api/ai/status — whether AI is configured, plus upload limits for the UI. */
export const aiStatus = (_req: Request, res: Response) => {
  let configured = true;
  try {
    getAI();
  } catch {
    configured = false;
  }
  res.json({
    configured,
    provider: aiSettings().provider,
    chatModel: aiSettings().chatModel,
    transcribeModel: aiSettings().transcribeModel,
    limits: {
      maxImageMb: env.MAX_IMAGE_MB,
      maxImageDimension: env.MAX_IMAGE_DIMENSION,
      maxImagesPerMessage: env.MAX_IMAGES_PER_MESSAGE,
      maxAudioMb: env.MAX_AUDIO_MB,
    },
  });
};
