import request from 'supertest';
import sharp from 'sharp';
import { createApp } from '../src/app';
import type { AIProvider, ChatTurn } from '../src/services/ai.service';

export const app = createApp();

export const STRONG = 'Str0ng!Pass';

/** A supertest agent (keeps cookies) with a CSRF token ready to use. */
export async function client() {
  const agent = request.agent(app);
  const res = await agent.get('/api/auth/csrf').expect(200);
  return { agent, csrf: res.body.csrfToken as string };
}

export async function signedInClient(email = `user${Math.random().toString(36).slice(2, 8)}@example.com`, fullName = 'Test User') {
  const c = await client();
  await c.agent
    .post('/api/auth/signup')
    .set('X-CSRF-Token', c.csrf)
    .send({ fullName, email, password: STRONG, confirmPassword: STRONG })
    .expect(201);
  await c.agent.post('/api/auth/login').set('X-CSRF-Token', c.csrf).send({ email, password: STRONG, rememberMe: true }).expect(200);
  return { ...c, email };
}

/** Parses a text/event-stream body into events. */
export function parseSSE(text: string) {
  return text
    .split('\n\n')
    .map((block) => {
      let event = 'message';
      let data = '';
      for (const line of block.split('\n')) {
        if (line.startsWith('event:')) event = line.slice(6).trim();
        if (line.startsWith('data:')) data += line.slice(5).trim();
      }
      return data ? { event, data: JSON.parse(data) } : null;
    })
    .filter((e): e is { event: string; data: any } => e !== null);
}

/**
 * Scripted test double for the AI provider. It lets the tests check the app's own
 * plumbing (streaming, persistence, context building) without calling OpenAI.
 * It is only installable when NODE_ENV=test; the app itself never fakes answers.
 */
export class RecordingAI implements AIProvider {
  readonly chatModel = 'test-double';
  calls: ChatTurn[][] = [];
  transcribeCalls: { filename: string; mime: string; language: string; size: number }[] = [];
  constructor(
    private reply: string[] = ['Hello', ' there', '!'],
    private fail?: Error,
  ) {}
  async *streamChat(turns: ChatTurn[]) {
    this.calls.push(turns);
    if (this.fail) throw this.fail;
    for (const chunk of this.reply) yield chunk;
  }
  async complete() {
    return 'Generated Title';
  }
  async transcribe(audio: Buffer, filename: string, mime: string, language: string) {
    this.transcribeCalls.push({ filename, mime, language, size: audio.length });
    return 'transcribed words';
  }
}

export const makePng = (w = 64, h = 48) =>
  sharp({ create: { width: w, height: h, channels: 3, background: { r: 200, g: 40, b: 90 } } }).png().toBuffer();
export const makeJpeg = (w = 64, h = 48) =>
  sharp({ create: { width: w, height: h, channels: 3, background: { r: 10, g: 140, b: 200 } } }).jpeg().toBuffer();
export const makeGif = () =>
  sharp({ create: { width: 20, height: 20, channels: 3, background: { r: 0, g: 0, b: 0 } } }).gif().toBuffer();
