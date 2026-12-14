import path from 'node:path';
import dotenv from 'dotenv';
import { z } from 'zod';

// One shared .env file lives in the project root (next to README.md).
// Real environment variables (e.g. on Render/Railway) always win.
dotenv.config({ path: path.resolve(__dirname, '../../../.env'), quiet: true });

const bool = (def: boolean) =>
  z
    .string()
    .optional()
    .transform((v) => (v === undefined || v === '' ? def : ['1', 'true', 'yes', 'on'].includes(v.toLowerCase())));

const num = (def: number) =>
  z
    .string()
    .optional()
    .transform((v) => (v === undefined || v === '' ? def : Number(v)))
    .pipe(z.number().finite().positive());

const schema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  PORT: num(4500),
  FRONTEND_URL: z.string().default('http://localhost:5273'),
  DATABASE_URL: z.string().min(1, 'DATABASE_URL is required (see .env.example)'),

  SESSION_SECRET: z.string().min(16, 'SESSION_SECRET must be at least 16 characters'),
  CHAT_MASTER_KEY: z
    .string()
    .optional()
    .default('')
    .refine((v) => {
      const s = v.trim();
      if (!s) return true;
      if (/^[0-9a-f]{64}$/i.test(s)) return true;
      const b64 = Buffer.from(s, 'base64');
      return b64.length === 32 && b64.toString('base64').replace(/=+$/, '') === s.replace(/=+$/, '');
    }, 'CHAT_MASTER_KEY must be 64 hex characters (32 bytes) or 32-byte base64'),
  SESSION_TTL_DAYS: num(30),
  COOKIE_SAMESITE: z.enum(['lax', 'strict', 'none']).default('lax'),

  OPENAI_API_KEY: z.string().optional().default(''),
  OPENAI_CHAT_MODEL: z.string().default('gpt-6-luna'),
  OPENAI_TRANSCRIBE_MODEL: z.string().default('gpt-transcribe'),
  OPENAI_BASE_URL: z.string().optional().default(''),

  // "auto" picks OpenAI if OPENAI_API_KEY is set, otherwise Groq if GROQ_API_KEY is set.
  AI_PROVIDER: z.enum(['auto', 'openai', 'groq']).default('auto'),
  GROQ_API_KEY: z.string().optional().default(''),
  GROQ_CHAT_MODEL: z.string().default('qwen/qwen3.8-27b'),
  GROQ_TRANSCRIBE_MODEL: z.string().default('whisper-large-v3-turbo'),

  AI_TIMEOUT_MS: num(90_000),
  AI_MAX_OUTPUT_TOKENS: num(2048),
  AI_CONTEXT_MESSAGES: num(30),
  AI_CONTEXT_IMAGES: num(4),
  AI_AUTO_TITLE: bool(true),
  CHAT_HOT_MESSAGES: num(20),
  CHAT_CHUNK_SIZE: num(20),

  MAX_IMAGE_MB: num(10),
  MAX_IMAGE_DIMENSION: num(8000),
  MAX_IMAGES_PER_MESSAGE: num(4),
  IMAGE_MAX_STORED_PX: num(2048),
  IMAGE_WEBP_QUALITY: num(82),
  MAX_AUDIO_MB: num(25),

  STORAGE_DRIVER: z.enum(['local', 's3']).default('local'),
  LOCAL_STORAGE_DIR: z.string().default('./storage'),
  S3_BUCKET: z.string().optional().default(''),
  S3_REGION: z.string().optional().default(''),

  SMTP_HOST: z.string().optional().default(''),
  SMTP_PORT: num(587),
  SMTP_USER: z.string().optional().default(''),
  SMTP_PASS: z.string().optional().default(''),
  SMTP_FROM: z.string().default('Zenith AI <no-reply@example.com>'),

  RATE_LIMIT_DISABLED: bool(false),
});

const parsed = schema.safeParse(process.env);
if (!parsed.success) {
  console.error('\n[config] Invalid environment configuration:');
  for (const issue of parsed.error.issues) console.error(`  - ${issue.path.join('.')}: ${issue.message}`);
  console.error('Copy .env.example to .env in the project root and fill in the values.\n');
  process.exit(1);
}

export const env = parsed.data;
export const isProd = env.NODE_ENV === 'production';
export const isTest = env.NODE_ENV === 'test';
export interface AISettings {
  provider: 'openai' | 'groq' | 'none';
  /** "responses" = OpenAI Responses API; "chat" = Chat Completions (OpenAI-compatible providers) */
  api: 'responses' | 'chat';
  apiKey: string;
  baseURL?: string;
  chatModel: string;
  transcribeModel: string;
}

/** Which AI provider, key and models to use, based on .env. */
export function aiSettings(): AISettings {
  const openaiKey = env.OPENAI_API_KEY.trim();
  const groqKey = env.GROQ_API_KEY.trim();
  const provider =
    env.AI_PROVIDER === 'auto' ? (openaiKey ? 'openai' : groqKey ? 'groq' : 'none') : env.AI_PROVIDER;
  if (provider === 'groq') {
    return {
      provider,
      api: 'chat',
      apiKey: groqKey,
      baseURL: 'https://api.groq.com/openai/v1',
      chatModel: env.GROQ_CHAT_MODEL,
      transcribeModel: env.GROQ_TRANSCRIBE_MODEL,
    };
  }
  return {
    provider,
    api: 'responses',
    apiKey: openaiKey,
    baseURL: env.OPENAI_BASE_URL || undefined,
    chatModel: env.OPENAI_CHAT_MODEL,
    transcribeModel: env.OPENAI_TRANSCRIBE_MODEL,
  };
}

export const aiConfigured = () => aiSettings().apiKey.length > 0;
