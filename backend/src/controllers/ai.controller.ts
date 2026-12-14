import type { Request, Response } from 'express';
import { aiSettings, env } from '../config/env';
import { prisma } from '../config/prisma';
import { parse } from '../middleware/validate';
import { getAI, toSafeAIError, type ChatTurn } from '../services/ai.service';
import { validateAudio } from '../services/audio.service';
import {
  createUserMessage,
  editUserMessage,
  getOwnedConversation,
  resolveConversation,
  streamAssistantReply,
  streamTemporaryReply,
} from '../services/chat.service';
import { bufferAsVisionDataUrl, removeUnreferencedAttachmentKeys, storeImages, validateImage } from '../services/image.service';
import { badRequest } from '../utils/errors';
import {
  chatSchema,
  imageQuestionSchema,
  temporaryChatSchema,
  temporaryImageQuestionSchema,
  transcribeSchema,
} from '../validators/chat.validators';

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
  const userMessage = await createUserMessage(userId, conversation.id, body.content, body.messageType);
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
      userId,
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
      await removeUnreferencedAttachmentKeys(orphans.map((o) => o.storageKey));
    }
    throw e;
  }
}

function buildTemporaryTurns(
  history: { role: 'user' | 'assistant'; text: string; images?: string[] }[],
  nextText: string,
  messageType: 'TEXT' | 'VOICE_TRANSCRIPT',
  nextImages: string[] = [],
): ChatTurn[] {
  const combined: ChatTurn[] = [
    ...history.slice(-(env.AI_CONTEXT_MESSAGES - 1)).map((t) => ({
      role: t.role,
      text: t.text,
      images: t.images,
    })),
    {
      role: 'user',
      text: messageType === 'VOICE_TRANSCRIPT' ? `(voice message) ${nextText}` : nextText || 'Please describe and analyze this image.',
      images: nextImages,
    },
  ];

  // Keep only the newest AI_CONTEXT_IMAGES images across the temporary session
  let budget = env.AI_CONTEXT_IMAGES;
  for (let i = combined.length - 1; i >= 0; i--) {
    const imgs = combined[i].images ?? [];
    if (!imgs.length) continue;
    if (budget <= 0) {
      combined[i] = { role: combined[i].role, text: combined[i].text };
    } else if (imgs.length > budget) {
      combined[i] = { role: combined[i].role, text: combined[i].text, images: imgs.slice(-budget) };
      budget = 0;
    } else {
      budget -= imgs.length;
    }
  }
  while (combined.length && combined[0].role === 'assistant') combined.shift();
  return combined;
}

/** POST /api/ai/temporary-chat — ephemeral SSE stream with zero DB persistence. */
export async function temporaryChat(req: Request, res: Response) {
  const body = parse(temporaryChatSchema, req.body);
  const ai = getAI();
  const turns = buildTemporaryTurns(body.history, body.content, body.messageType);
  await streamTemporaryReply(req, res, ai, turns);
}

/** POST /api/ai/temporary-image-question — ephemeral multipart image question, zero DB/disk writes. */
export async function temporaryImageQuestion(req: Request, res: Response) {
  const body = parse(temporaryImageQuestionSchema, req.body ?? {});
  const files = (req.files as Express.Multer.File[] | undefined) ?? [];
  if (!files.length) throw badRequest('Please attach at least one image (JPG, PNG or WEBP).');
  if (files.length > env.MAX_IMAGES_PER_MESSAGE) throw badRequest(`You can attach up to ${env.MAX_IMAGES_PER_MESSAGE} images.`);
  const ai = getAI();

  const tempImages: string[] = [];
  for (const f of files) {
    const validated = await validateImage(f);
    tempImages.push(await bufferAsVisionDataUrl(validated.buffer, 1024, 80));
  }
  const turns = buildTemporaryTurns(body.history, body.question, body.messageType, tempImages);
  await streamTemporaryReply(req, res, ai, turns, tempImages);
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
