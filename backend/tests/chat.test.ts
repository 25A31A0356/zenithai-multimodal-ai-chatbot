import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { env } from '../src/config/env';
import { prisma } from '../src/config/prisma';
import { __setAIProviderForTests } from '../src/services/ai.service';
import { RecordingAI, makeGif, makeJpeg, makePng, parseSSE, signedInClient } from './helpers';

const storageRoot = () => path.resolve(path.join(__dirname, '..'), env.LOCAL_STORAGE_DIR);

describe('AI not configured', () => {
  it('returns a clear 503 and saves nothing (no fake answers)', async () => {
    const { agent, csrf } = await signedInClient();
    const status = await agent.get('/api/ai/status').expect(200);
    expect(status.body.configured).toBe(false);

    const chat = await agent.post('/api/ai/chat').set('X-CSRF-Token', csrf).send({ content: 'Hi' });
    expect(chat.status).toBe(503);
    expect(chat.body.error.code).toBe('AI_NOT_CONFIGURED');
    expect(chat.body.error.message).toMatch(/OPENAI_API_KEY/);

    const img = await agent
      .post('/api/ai/image-question')
      .set('X-CSRF-Token', csrf)
      .field('question', 'What is this?')
      .attach('images', await makePng(), 'a.png');
    expect(img.status).toBe(503);

    const webm = Buffer.concat([Buffer.from([0x1a, 0x45, 0xdf, 0xa3]), Buffer.alloc(4000, 1)]);
    const tr = await agent.post('/api/ai/transcribe').set('X-CSRF-Token', csrf).attach('audio', webm, 'r.webm');
    expect(tr.status).toBe(503);

    expect(await prisma.conversation.count()).toBe(0);
    expect(await prisma.message.count()).toBe(0);
    expect(await prisma.attachment.count()).toBe(0);
  });
});

describe('text chat (streaming)', () => {
  it('creates a conversation on the first message, streams SSE, saves both messages and auto-titles', async () => {
    const ai = new RecordingAI(['Hello', ' there', '!']);
    __setAIProviderForTests(ai);
    const { agent, csrf } = await signedInClient();

    const res = await agent.post('/api/ai/chat').set('X-CSRF-Token', csrf).send({ content: 'Explain recursion simply' });
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/text\/event-stream/);
    const events = parseSSE(res.text);
    expect(events.map((e) => e.event)).toEqual(['meta', 'delta', 'delta', 'delta', 'done', 'title']);
    const meta = events[0].data;
    expect(meta.isNewConversation).toBe(true);
    expect(meta.userMessage.content).toBe('Explain recursion simply');
    expect(events.at(-2)!.data.message).toEqual(expect.objectContaining({ role: 'ASSISTANT', content: 'Hello there!', status: 'COMPLETE' }));

    const convId = meta.conversation.id;
    const conv = await agent.get(`/api/conversations/${convId}`).expect(200);
    expect(conv.body.conversation.title).toBe('Generated Title');
    expect(conv.body.messages.map((m: { role: string; position: number }) => [m.role, m.position])).toEqual([
      ['USER', 0],
      ['ASSISTANT', 1],
    ]);

    // Multi-turn: the second request sends the earlier turns as context
    await agent.post('/api/ai/chat').set('X-CSRF-Token', csrf).send({ conversationId: convId, content: 'Give an example', messageType: 'VOICE_TRANSCRIPT' }).expect(200);
    const ctx = ai.calls[1];
    expect(ctx.map((t) => t.role)).toEqual(['user', 'assistant', 'user']);
    expect(ctx[0].text).toBe('Explain recursion simply');
    expect(ctx[1].text).toBe('Hello there!');
    expect(ctx[2].text).toContain('Give an example');
    const voice = await prisma.message.findFirstOrThrow({ where: { conversationId: convId, position: 2 } });
    expect(voice.messageType).toBe('VOICE_TRANSCRIPT');
  });

  it('marks failed answers as FAILED with a safe message, and regenerate/retry replaces them', async () => {
    __setAIProviderForTests(new RecordingAI([], new Error('socket hang up: secret internals')));
    const { agent, csrf } = await signedInClient();
    const res = await agent.post('/api/ai/chat').set('X-CSRF-Token', csrf).send({ content: 'hi' });
    const events = parseSSE(res.text);
    const err = events.find((e) => e.event === 'error')!;
    expect(err.data.message).not.toMatch(/secret internals/);
    const failedId = err.data.failedMessage.id;
    expect((await prisma.message.findUniqueOrThrow({ where: { id: failedId } })).status).toBe('FAILED');

    __setAIProviderForTests(new RecordingAI(['Recovered']));
    const retry = await agent.post(`/api/messages/${failedId}/regenerate`).set('X-CSRF-Token', csrf).send({});
    const done = parseSSE(retry.text).find((e) => e.event === 'done')!;
    expect(done.data.message.content).toBe('Recovered');
    expect(await prisma.message.findUnique({ where: { id: failedId } })).toBeNull();
    const convId = events[0].data.conversation.id;
    expect(await prisma.message.count({ where: { conversationId: convId } })).toBe(2);
  });

  it('edits a user message and regenerates everything after it', async () => {
    const ai = new RecordingAI(['A1']);
    __setAIProviderForTests(ai);
    const { agent, csrf } = await signedInClient();
    const first = parseSSE((await agent.post('/api/ai/chat').set('X-CSRF-Token', csrf).send({ content: 'first' })).text);
    const convId = first[0].data.conversation.id;
    const userMsgId = first[0].data.userMessage.id;
    await agent.post('/api/ai/chat').set('X-CSRF-Token', csrf).send({ conversationId: convId, content: 'second' }).expect(200);
    expect(await prisma.message.count({ where: { conversationId: convId } })).toBe(4);

    const edit = await agent.post('/api/ai/chat').set('X-CSRF-Token', csrf).send({ conversationId: convId, content: 'first (edited)', editMessageId: userMsgId });
    expect(edit.status).toBe(200);
    const msgs = await prisma.message.findMany({ where: { conversationId: convId }, orderBy: { position: 'asc' } });
    expect(msgs).toHaveLength(2);
    expect(Buffer.from(msgs[0].contentEncrypted).toString('utf8')).not.toContain('first (edited)');
    const convAfter = await agent.get(`/api/conversations/${convId}`).expect(200);
    expect(convAfter.body.messages.map((m: { content: string }) => m.content)).toEqual(['first (edited)', 'A1']);
    expect(ai.calls.at(-1)!.map((t) => t.text)).toEqual(['first (edited)']);
  });

  it('stores like/dislike feedback and the non-streaming message endpoint works', async () => {
    __setAIProviderForTests(new RecordingAI(['Plain answer']));
    const { agent, csrf } = await signedInClient();
    const conv = await agent.post('/api/conversations').set('X-CSRF-Token', csrf).send({}).expect(201);
    const id = conv.body.conversation.id;
    const sent = await agent.post(`/api/conversations/${id}/messages`).set('X-CSRF-Token', csrf).send({ content: 'Hello?' }).expect(201);
    expect(sent.body.assistantMessage.content).toBe('Plain answer');
    const aid = sent.body.assistantMessage.id;

    await agent.post(`/api/messages/${aid}/feedback`).set('X-CSRF-Token', csrf).send({ rating: 'LIKE' }).expect(200);
    await agent.post(`/api/messages/${aid}/feedback`).set('X-CSRF-Token', csrf).send({ rating: 'DISLIKE' }).expect(200);
    const fb = await prisma.messageFeedback.findMany({ where: { messageId: aid } });
    expect(fb).toHaveLength(1);
    expect(fb[0].rating).toBe('DISLIKE');
    const list = await agent.get(`/api/conversations/${id}/messages`).expect(200);
    expect(list.body.messages[1].feedback).toBe('DISLIKE');
    // Feedback on a user message is rejected
    await agent.post(`/api/messages/${sent.body.userMessage.id}/feedback`).set('X-CSRF-Token', csrf).send({ rating: 'LIKE' }).expect(400);
  });
});

describe('images', () => {
  it('validates real image content (not the extension) and rejects unsupported/corrupted files', async () => {
    __setAIProviderForTests(new RecordingAI(['ok']));
    const { agent, csrf } = await signedInClient();
    const send = (buf: Buffer, name: string) =>
      agent.post('/api/ai/image-question').set('X-CSRF-Token', csrf).field('question', 'what?').attach('images', buf, name);

    const textAsPng = await send(Buffer.from('this is not an image at all, just text'), 'fake.png');
    expect(textAsPng.status).toBe(400);
    expect(textAsPng.body.error.message).toMatch(/not a valid image|corrupted/i);

    const gif = await send(await makeGif(), 'pic.jpg');
    expect(gif.status).toBe(400);
    expect(gif.body.error.message).toMatch(/GIF.*Only JPG, JPEG, PNG and WEBP/i);

    const png = await makePng(200, 200);
    const truncated = await send(png.subarray(0, Math.floor(png.length * 0.6)), 'broken.png');
    expect(truncated.status).toBe(400);

    const none = await agent.post('/api/ai/image-question').set('X-CSRF-Token', csrf).field('question', 'what?');
    expect(none.status).toBe(400);

    expect(await prisma.attachment.count()).toBe(0);
    expect(await prisma.message.count()).toBe(0);
  });

  it('rejects images larger than the configured dimension limit', async () => {
    __setAIProviderForTests(new RecordingAI(['ok']));
    const { agent, csrf } = await signedInClient();
    const big = await makePng(env.MAX_IMAGE_DIMENSION + 1, 10);
    const res = await agent.post('/api/ai/image-question').set('X-CSRF-Token', csrf).attach('images', big, 'wide.png');
    expect(res.status).toBe(400);
    expect(res.body.error.message).toMatch(/maximum/i);
  });

  it('sends multiple images + question to the vision model, keeps them in context, and serves them only to the owner', async () => {
    const ai = new RecordingAI(['I see two colored squares.']);
    __setAIProviderForTests(ai);
    const owner = await signedInClient();
    const res = await owner.agent
      .post('/api/ai/image-question')
      .set('X-CSRF-Token', owner.csrf)
      .field('question', 'Compare these')
      .attach('images', await makePng(), 'one.png')
      .attach('images', await makeJpeg(), 'two.jpeg');
    expect(res.status).toBe(200);
    const meta = parseSSE(res.text)[0].data;
    expect(meta.userMessage.messageType).toBe('IMAGE');
    expect(meta.userMessage.attachments).toHaveLength(2);
    const turn = ai.calls[0][0];
    expect(turn.text).toBe('Compare these');
    expect(turn.images).toHaveLength(2);
    expect(turn.images![0]).toMatch(/^data:image\/jpeg;base64,/);

    // Follow-up question keeps the images in context
    await owner.agent.post('/api/ai/chat').set('X-CSRF-Token', owner.csrf).send({ conversationId: meta.conversation.id, content: 'Which is bluer?' }).expect(200);
    expect(ai.calls[1][0].images).toHaveLength(2);

    // Image files are private and normalized to encrypted WebP
    const url = meta.userMessage.attachments[0].url as string;
    const img = await owner.agent.get(url).expect(200);
    expect(img.headers['content-type']).toBe('image/webp');
    expect(img.headers['cache-control']).toMatch(/private/);
    const stranger = await signedInClient();
    expect((await stranger.agent.get(url)).status).toBe(404);
    const att = await prisma.attachment.findFirstOrThrow({ where: { id: meta.userMessage.attachments[0].id } });
    const storedPath = path.join(storageRoot(), att.storageKey);
    expect(fs.existsSync(storedPath)).toBe(true);
    const rawOnDisk = fs.readFileSync(storedPath);
    // Stored bytes are AES-256-GCM sealed, not a raw PNG or RIFF/WEBP header.
    expect(rawOnDisk.subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47]))).toBe(false);
    expect(rawOnDisk.subarray(0, 4).toString('ascii')).not.toBe('RIFF');
  });
});

describe('voice transcription', () => {
  it('validates audio by its content and returns the transcript without creating messages', async () => {
    const ai = new RecordingAI();
    __setAIProviderForTests(ai);
    const { agent, csrf } = await signedInClient();
    const bogus = await agent.post('/api/ai/transcribe').set('X-CSRF-Token', csrf).attach('audio', Buffer.alloc(5000, 7), 'clip.webm');
    expect(bogus.status).toBe(400);
    expect(bogus.body.error.message).toMatch(/Unsupported or corrupted audio/);

    const webm = Buffer.concat([Buffer.from([0x1a, 0x45, 0xdf, 0xa3]), Buffer.alloc(4000, 1)]);
    const ok = await agent.post('/api/ai/transcribe').set('X-CSRF-Token', csrf).field('language', 'hi').attach('audio', webm, 'x.bin');
    expect(ok.status).toBe(200);
    expect(ok.body.text).toBe('transcribed words');
    expect(ai.transcribeCalls[0]).toEqual(expect.objectContaining({ mime: 'audio/webm', language: 'hi', filename: 'recording.webm' }));
    expect(await prisma.message.count()).toBe(0); // never auto-sent

    const badLang = await agent.post('/api/ai/transcribe').set('X-CSRF-Token', csrf).field('language', 'english!').attach('audio', webm, 'x.webm');
    expect(badLang.status).toBe(400);
  });
});
