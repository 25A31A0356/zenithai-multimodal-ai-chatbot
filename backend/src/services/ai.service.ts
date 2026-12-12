import OpenAI, { toFile } from 'openai';
import { aiConfigured, aiSettings, env, type AISettings } from '../config/env';
import { AppError, aiNotConfigured } from '../utils/errors';

/** One turn of conversation context sent to the model. Contains no user profile data. */
export interface ChatTurn {
  role: 'user' | 'assistant';
  text: string;
  /** data: URLs of images attached to this (user) turn */
  images?: string[];
}

export interface AIProvider {
  readonly chatModel: string;
  streamChat(turns: ChatTurn[], signal: AbortSignal): AsyncIterable<string>;
  complete(turns: ChatTurn[], signal: AbortSignal, maxTokens?: number): Promise<string>;
  transcribe(audio: Buffer, filename: string, mime: string, language: string, signal: AbortSignal): Promise<string>;
}

export const SYSTEM_PROMPT = [
  'You are a helpful, accurate and friendly AI assistant inside a multimodal chat app.',
  'Users can send text, images and voice transcripts. When images are attached, look at them carefully and answer based on what you actually see; say so if something is unclear.',
  'Format answers in GitHub-flavoured Markdown (headings, lists, tables, fenced code blocks with a language tag) when it helps readability. Keep answers concise unless the user asks for depth.',
  'If you do not know something, say so instead of guessing.',
].join('\n');

type InputItem = OpenAI.Responses.ResponseInputItem;

function toInput(turns: ChatTurn[]): InputItem[] {
  return turns.map((t): InputItem => {
    if (t.role === 'assistant') return { role: 'assistant', content: t.text };
    if (!t.images?.length) return { role: 'user', content: t.text };
    return {
      role: 'user',
      content: [
        ...(t.text ? [{ type: 'input_text' as const, text: t.text }] : []),
        ...t.images.map((url) => ({ type: 'input_image' as const, image_url: url, detail: 'auto' as const })),
      ],
    };
  });
}

type ChatMessage = OpenAI.Chat.Completions.ChatCompletionMessageParam;

/** Same context in the Chat Completions format (used by Groq and other OpenAI-compatible APIs). */
export function toChatMessages(turns: ChatTurn[], system?: string): ChatMessage[] {
  const out: ChatMessage[] = system ? [{ role: 'system', content: system }] : [];
  for (const t of turns) {
    if (t.role === 'assistant') out.push({ role: 'assistant', content: t.text });
    else if (!t.images?.length) out.push({ role: 'user', content: t.text });
    else
      out.push({
        role: 'user',
        content: [
          ...(t.text ? [{ type: 'text' as const, text: t.text }] : []),
          ...t.images.map((url) => ({ type: 'image_url' as const, image_url: { url } })),
        ],
      });
  }
  return out;
}

/** Converts SDK/network errors into safe, actionable messages. */
export function toSafeAIError(err: unknown): AppError {
  if (err instanceof AppError) return err;
  if (err instanceof OpenAI.APIUserAbortError || (err instanceof Error && err.name === 'AbortError')) {
    return new AppError(504, 'The AI took too long to respond. Please try again.', 'AI_TIMEOUT');
  }
  if (err instanceof OpenAI.APIConnectionTimeoutError) {
    return new AppError(504, 'The AI took too long to respond. Please try again.', 'AI_TIMEOUT');
  }
  if (err instanceof OpenAI.APIConnectionError) {
    return new AppError(502, 'Could not reach the AI service. Check your internet connection and try again.', 'AI_UNREACHABLE');
  }
  if (err instanceof OpenAI.APIError) {
    const s = err.status ?? 0;
    if (s === 401) return new AppError(502, 'The AI API key was rejected. Check OPENAI_API_KEY / GROQ_API_KEY in .env.', 'AI_AUTH');
    if (s === 403) return new AppError(502, 'Your AI account does not have access to this model.', 'AI_FORBIDDEN');
    if (s === 404) return new AppError(502, 'The configured AI model was not found. Check the *_CHAT_MODEL / *_TRANSCRIBE_MODEL settings in .env.', 'AI_MODEL');
    if (s === 429) return new AppError(429, 'The AI service is busy or your free/paid quota is used up. Please wait a moment and try again.', 'AI_RATE_LIMIT');
    if (s === 400) return new AppError(400, 'The AI service could not process this request (the content may be unsupported or too long).', 'AI_BAD_REQUEST');
    return new AppError(502, 'The AI service had a problem. Please try again.', 'AI_ERROR');
  }
  return new AppError(502, 'The AI service had a problem. Please try again.', 'AI_ERROR');
}

/** OpenAI (Responses API) or any OpenAI-compatible provider such as Groq (Chat Completions). */
class OpenAICompatibleProvider implements AIProvider {
  private client: OpenAI;
  readonly chatModel: string;
  constructor(private cfg: AISettings) {
    this.chatModel = cfg.chatModel;
    this.client = new OpenAI({
      apiKey: cfg.apiKey,
      baseURL: cfg.baseURL,
      timeout: env.AI_TIMEOUT_MS,
      maxRetries: 1,
    });
  }

  async *streamChat(turns: ChatTurn[], signal: AbortSignal) {
    if (this.cfg.api === 'chat') {
      const stream = await this.client.chat.completions.create(
        {
          model: this.chatModel,
          messages: toChatMessages(turns, SYSTEM_PROMPT),
          max_completion_tokens: env.AI_MAX_OUTPUT_TOKENS,
          stream: true,
        },
        { signal },
      );
      for await (const chunk of stream) {
        const delta = chunk.choices[0]?.delta?.content;
        if (delta) yield delta;
      }
      return;
    }
    const stream = await this.client.responses.create(
      {
        model: this.chatModel,
        instructions: SYSTEM_PROMPT,
        input: toInput(turns),
        max_output_tokens: env.AI_MAX_OUTPUT_TOKENS,
        store: false,
        stream: true,
      },
      { signal },
    );
    for await (const event of stream) {
      if (event.type === 'response.output_text.delta') yield event.delta;
      else if (event.type === 'response.failed') {
        throw new AppError(502, 'The AI could not complete this answer. Please try again.', 'AI_ERROR');
      } else if (event.type === 'error') {
        throw new AppError(502, 'The AI service reported an error. Please try again.', 'AI_ERROR');
      }
    }
  }

  async complete(turns: ChatTurn[], signal: AbortSignal, maxTokens = 64) {
    if (this.cfg.api === 'chat') {
      const res = await this.client.chat.completions.create(
        { model: this.chatModel, messages: toChatMessages(turns), max_completion_tokens: maxTokens },
        { signal },
      );
      return res.choices[0]?.message?.content ?? '';
    }
    const res = await this.client.responses.create(
      { model: this.chatModel, input: toInput(turns), max_output_tokens: maxTokens, store: false },
      { signal },
    );
    return res.output_text ?? '';
  }

  async transcribe(audio: Buffer, filename: string, mime: string, language: string, signal: AbortSignal) {
    const res = await this.client.audio.transcriptions.create(
      {
        file: await toFile(audio, filename, { type: mime }),
        model: this.cfg.transcribeModel,
        ...(language ? { language } : {}),
      },
      { signal },
    );
    return (res as { text: string }).text ?? '';
  }
}

let override: AIProvider | null = null;
let cached: { key: string; provider: OpenAICompatibleProvider } | null = null;

/** Returns the configured AI provider or throws AI_NOT_CONFIGURED (never fakes answers). */
export function getAI(): AIProvider {
  if (override) return override;
  if (!aiConfigured()) throw aiNotConfigured();
  const cfg = aiSettings();
  const cacheKey = `${cfg.provider}|${cfg.chatModel}|${cfg.transcribeModel}`;
  if (cached?.key !== cacheKey) cached = { key: cacheKey, provider: new OpenAICompatibleProvider(cfg) };
  return cached.provider;
}

export const isAIAvailable = () => override !== null || aiConfigured();

/** Automated tests only: swap the provider for a scripted test double. */
export function __setAIProviderForTests(p: AIProvider | null) {
  if (env.NODE_ENV !== 'test') throw new Error('Test-only');
  override = p;
}
