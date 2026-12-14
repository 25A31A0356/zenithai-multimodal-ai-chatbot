import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { env } from '../src/config/env';
import { prisma } from '../src/config/prisma';
import { __setAIProviderForTests } from '../src/services/ai.service';
import { RecordingAI, STRONG, makePng, parseSSE, signedInClient } from './helpers';

const storageRoot = () => path.resolve(path.join(__dirname, '..'), env.LOCAL_STORAGE_DIR);

async function chatWithImage(c: Awaited<ReturnType<typeof signedInClient>>, question: string) {
  const res = await c.agent
    .post('/api/ai/image-question')
    .set('X-CSRF-Token', c.csrf)
    .field('question', question)
    .attach('images', await makePng(), 'p.png')
    .expect(200);
  return parseSSE(res.text)[0].data;
}

describe('conversation history', () => {
  it('lists with search + cursor pagination, renames and deletes', async () => {
    __setAIProviderForTests(new RecordingAI(['answer']));
    const { agent, csrf } = await signedInClient();
    for (let i = 0; i < 5; i++) {
      await agent.post('/api/conversations').set('X-CSRF-Token', csrf).send({ title: `Chat ${i}` }).expect(201);
    }
    await agent.post('/api/ai/chat').set('X-CSRF-Token', csrf).send({ content: 'Tell me about photosynthesis' }).expect(200);

    const page1 = await agent.get('/api/conversations?limit=4').expect(200);
    expect(page1.body.items).toHaveLength(4);
    expect(page1.body.nextCursor).toBeTruthy();
    const page2 = await agent.get(`/api/conversations?limit=4&cursor=${page1.body.nextCursor}`).expect(200);
    expect(page2.body.items).toHaveLength(2);
    expect(page2.body.nextCursor).toBeNull();
    const ids = [...page1.body.items, ...page2.body.items].map((c: { id: string }) => c.id);
    expect(new Set(ids).size).toBe(6);

    // Search matches titles and message content
    const byContent = await agent.get('/api/conversations?search=PHOTOSYN').expect(200);
    expect(byContent.body.items).toHaveLength(1);
    const byTitle = await agent.get('/api/conversations?search=chat 3').expect(200);
    expect(byTitle.body.items.map((c: { title: string }) => c.title)).toEqual(['Chat 3']);

    const target = byTitle.body.items[0].id;
    const renamed = await agent.patch(`/api/conversations/${target}`).set('X-CSRF-Token', csrf).send({ title: 'Renamed' }).expect(200);
    expect(renamed.body.conversation.title).toBe('Renamed');
    await agent.patch(`/api/conversations/${target}`).set('X-CSRF-Token', csrf).send({ title: '   ' }).expect(400);

    await agent.delete(`/api/conversations/${target}`).set('X-CSRF-Token', csrf).expect(200);
    await agent.get(`/api/conversations/${target}`).expect(404);
    await agent.get('/api/conversations/not-a-uuid').expect(400);
  });

  it('enforces strict per-user ownership on every conversation/message endpoint', async () => {
    __setAIProviderForTests(new RecordingAI(['secret answer']));
    const alice = await signedInClient();
    const bob = await signedInClient();
    const meta = await chatWithImage(alice, 'private question');
    const convId = meta.conversation.id;
    const assistantId = meta.assistantMessageId;

    const b = bob.agent;
    const t = bob.csrf;
    expect((await b.get(`/api/conversations/${convId}`)).status).toBe(404);
    expect((await b.get(`/api/conversations/${convId}/messages`)).status).toBe(404);
    expect((await b.patch(`/api/conversations/${convId}`).set('X-CSRF-Token', t).send({ title: 'x' })).status).toBe(404);
    expect((await b.delete(`/api/conversations/${convId}`).set('X-CSRF-Token', t)).status).toBe(404);
    expect((await b.post(`/api/conversations/${convId}/messages`).set('X-CSRF-Token', t).send({ content: 'hi' })).status).toBe(404);
    expect((await b.post('/api/ai/chat').set('X-CSRF-Token', t).send({ conversationId: convId, content: 'hi' })).status).toBe(404);
    expect((await b.post(`/api/messages/${assistantId}/feedback`).set('X-CSRF-Token', t).send({ rating: 'LIKE' })).status).toBe(404);
    expect((await b.post(`/api/messages/${assistantId}/regenerate`).set('X-CSRF-Token', t).send({})).status).toBe(404);
    expect((await b.get('/api/conversations')).body.items).toHaveLength(0);

    // Alice's data is untouched
    const own = await alice.agent.get(`/api/conversations/${convId}`).expect(200);
    expect(own.body.messages).toHaveLength(2);
    expect(own.body.messages[1].content).toBe('secret answer');
  });

  it('clear history deletes all conversations and their files', async () => {
    __setAIProviderForTests(new RecordingAI(['ok']));
    const c = await signedInClient();
    await chatWithImage(c, 'one');
    await chatWithImage(c, 'two');
    const keys = (await prisma.attachment.findMany()).map((a) => a.storageKey);
    expect(keys).toHaveLength(2);
    const res = await c.agent.delete('/api/conversations').set('X-CSRF-Token', c.csrf).expect(200);
    expect(res.body.count).toBe(2);
    expect(await prisma.message.count()).toBe(0);
    expect(await prisma.attachment.count()).toBe(0);
    for (const k of keys) expect(fs.existsSync(path.join(storageRoot(), k))).toBe(false);
  });
});

describe('settings', () => {
  it('updates name, theme and voice language (persisted), and changes the password', async () => {
    const c = await signedInClient();
    await c.agent.patch('/api/users/me').set('X-CSRF-Token', c.csrf).send({ fullName: 'New Name' }).expect(200);
    await c.agent.patch('/api/users/me/preferences').set('X-CSRF-Token', c.csrf).send({ theme: 'DARK', voiceLanguage: 'te' }).expect(200);
    await c.agent.patch('/api/users/me/preferences').set('X-CSRF-Token', c.csrf).send({ theme: 'PURPLE' }).expect(400);
    const me = await c.agent.get('/api/auth/me').expect(200);
    expect(me.body.user.fullName).toBe('New Name');
    expect(me.body.preferences).toEqual({ theme: 'DARK', voiceLanguage: 'te', retentionDays: null });

    const NEW = 'An0ther!Pass';
    const wrong = await c.agent.patch('/api/users/me/password').set('X-CSRF-Token', c.csrf).send({ currentPassword: 'nope', newPassword: NEW, confirmPassword: NEW });
    expect(wrong.status).toBe(400);
    await c.agent.patch('/api/users/me/password').set('X-CSRF-Token', c.csrf).send({ currentPassword: STRONG, newPassword: NEW, confirmPassword: NEW }).expect(200);
    await c.agent.get('/api/auth/me').expect(200); // current session kept
    await c.agent.post('/api/auth/logout').set('X-CSRF-Token', c.csrf).expect(200);
    await c.agent.post('/api/auth/login').set('X-CSRF-Token', c.csrf).send({ email: c.email, password: NEW }).expect(200);
  });

  it('deletes the account with cascade (DB rows + files) after password confirmation', async () => {
    __setAIProviderForTests(new RecordingAI(['ok']));
    const c = await signedInClient();
    const other = await signedInClient();
    const meta = await chatWithImage(c, 'q');
    await c.agent.post(`/api/messages/${meta.assistantMessageId}/feedback`).set('X-CSRF-Token', c.csrf).send({ rating: 'LIKE' }).expect(200);
    await chatWithImage(other, 'theirs');
    const key = (await prisma.attachment.findFirstOrThrow({ where: { user: { email: c.email } } })).storageKey;

    await c.agent.delete('/api/users/me').set('X-CSRF-Token', c.csrf).send({ password: 'wrong' }).expect(400);
    await c.agent.delete('/api/users/me').set('X-CSRF-Token', c.csrf).send({ password: STRONG }).expect(200);
    await c.agent.get('/api/auth/me').expect(401);

    expect(await prisma.user.findUnique({ where: { email: c.email } })).toBeNull();
    expect(await prisma.session.count({ where: { user: { email: c.email } } })).toBe(0);
    expect(await prisma.conversation.count()).toBe(1); // only the other user's
    expect(await prisma.messageFeedback.count()).toBe(0);
    expect(await prisma.attachment.count()).toBe(1);
    expect(fs.existsSync(path.join(storageRoot(), key))).toBe(false);
  });
});
