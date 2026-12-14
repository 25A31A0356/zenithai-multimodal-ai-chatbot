import { z } from 'zod';

export const uuid = z.uuid({ error: 'Invalid id.' });
export const idParam = z.object({ id: uuid });

const content = z.string().trim().max(20_000, 'Message is too long (max 20,000 characters).');

export const createConversationSchema = z.object({
  title: z.string().trim().min(1).max(120).optional(),
});

export const renameConversationSchema = z.object({
  title: z.string().trim().min(1, 'Title cannot be empty.').max(120, 'Title is too long.'),
});

export const listConversationsSchema = z.object({
  search: z.string().trim().max(100).optional().default(''),
  cursor: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});

export const messageTypeSchema = z.enum(['TEXT', 'VOICE_TRANSCRIPT']).default('TEXT');

/** POST /api/ai/chat and POST /api/conversations/:id/messages */
export const chatSchema = z.object({
  conversationId: uuid.optional(),
  content: content.min(1, 'Message cannot be empty.'),
  messageType: messageTypeSchema,
  /** When set, the given user message is edited and everything after it is regenerated. */
  editMessageId: uuid.optional(),
});

export const sendMessageSchema = z.object({
  content: content.min(1, 'Message cannot be empty.'),
  messageType: messageTypeSchema,
});

/** Multipart text fields for POST /api/ai/image-question */
export const imageQuestionSchema = z.object({
  conversationId: uuid.optional(),
  question: content.default(''),
  messageType: messageTypeSchema,
});

const temporaryTurnSchema = z.object({
  role: z.enum(['user', 'assistant']),
  text: z.string().max(20_000).default(''),
  images: z
    .array(z.string().max(4_000_000).refine((s) => /^data:image\/(jpeg|webp|png);base64,/i.test(s), 'Invalid image payload.'))
    .max(4)
    .optional(),
});

export const temporaryChatSchema = z.object({
  history: z.array(temporaryTurnSchema).max(60).default([]),
  content: content.min(1, 'Message cannot be empty.'),
  messageType: messageTypeSchema,
});

export const temporaryImageQuestionSchema = z.object({
  history: z
    .string()
    .optional()
    .transform((raw, ctx) => {
      if (!raw) return [];
      try {
        return z.array(temporaryTurnSchema).max(60).parse(JSON.parse(raw));
      } catch {
        ctx.addIssue({ code: 'custom', message: 'Invalid conversation history.' });
        return z.NEVER;
      }
    }),
  question: content.default(''),
  messageType: messageTypeSchema,
});

export const feedbackSchema = z.object({
  rating: z.enum(['LIKE', 'DISLIKE']).nullable(),
  comment: z.string().trim().max(1000).optional(),
});

export const transcribeSchema = z.object({
  // ISO-639-1 code such as "en", "hi", "es"; empty = auto-detect
  language: z
    .string()
    .trim()
    .regex(/^([a-z]{2,3})?$/i, 'Invalid language code.')
    .optional()
    .default(''),
});
