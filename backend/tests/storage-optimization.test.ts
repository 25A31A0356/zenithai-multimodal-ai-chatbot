import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { env } from '../src/config/env';
import { prisma } from '../src/config/prisma';
import { __setAIProviderForTests } from '../src/services/ai.service';
import { pruneExpiredData } from '../src/services/maintenance.service';
import { RecordingAI, makePng, parseSSE, signedInClient } from './helpers';

const storageRoot = () => path.resolve(path.join(__dirname, '..'), env.LOCAL_STORAGE_DIR);

const origEnv = {
  hot: env.CHAT_HOT_MESSAGES,
  chunk: env.CHAT_CHUNK_SIZE,
  ctxMsgs: env.AI_CONTEXT_MESSAGES,
};

afterEach(() => {
  env.CHAT_HOT_MESSAGES = origEnv.hot;
  env.CHAT_CHUNK_SIZE = origEnv.chunk;
  env.AI_CONTEXT_MESSAGES = origEnv.ctxMsgs;
});

describe('storage optimization', () => {
  it('deduplicates identical uploaded images per user and reference-counts deletions', async () => {
    __setAIProviderForTests(new RecordingAI(['ok']));
    const alice = await signedInClient();
    const bob = await signedInClient();
    const png = await makePng(80, 60);

    const r1 = await alice.agent
      .post('/api/ai/image-question')
      .set('X-CSRF-Token', alice.csrf)
      .field('question', 'First copy')
      .attach('images', png, 'dup.png')
      .expect(200);
    const meta1 = parseSSE(r1.text)[0].data;

    const r2 = await alice.agent
      .post('/api/ai/image-question')
      .set('X-CSRF-Token', alice.csrf)
      .field('question', 'Second copy')
      .attach('images', png, 'dup-again.png')
      .expect(200);
    const meta2 = parseSSE(r2.text)[0].data;

    // Different user uploading the same image gets their own isolated blob
    const r3 = await bob.agent
      .post('/api/ai/image-question')
      .set('X-CSRF-Token', bob.csrf)
      .field('question', 'Bob copy')
      .attach('images', png, 'bob.png')
      .expect(200);
    const meta3 = parseSSE(r3.text)[0].data;

    const [a1, a2, a3] = await Promise.all([
      prisma.attachment.findUniqueOrThrow({ where: { id: meta1.userMessage.attachments[0].id } }),
      prisma.attachment.findUniqueOrThrow({ where: { id: meta2.userMessage.attachments[0].id } }),
      prisma.attachment.findUniqueOrThrow({ where: { id: meta3.userMessage.attachments[0].id } }),
    ]);

    expect(a1.mimeType).toBe('image/webp');
    expect(a1.storageKey).toBe(a2.storageKey); // deduplicated for Alice
    expect(a3.storageKey).not.toBe(a1.storageKey); // isolated for Bob
    expect(fs.existsSync(path.join(storageRoot(), a1.storageKey))).toBe(true);

    // Deleting Alice's first conversation keeps the shared blob alive for the second conversation
    await alice.agent.delete(`/api/conversations/${meta1.conversation.id}`).set('X-CSRF-Token', alice.csrf).expect(200);
    expect(fs.existsSync(path.join(storageRoot(), a2.storageKey))).toBe(true);
    await alice.agent.get(meta2.userMessage.attachments[0].url).expect(200);

    // Deleting Alice's second conversation removes the blob because refcount drops to 0
    await alice.agent.delete(`/api/conversations/${meta2.conversation.id}`).set('X-CSRF-Token', alice.csrf).expect(200);
    expect(fs.existsSync(path.join(storageRoot(), a2.storageKey))).toBe(false);
    // Bob's blob is untouched
    expect(fs.existsSync(path.join(storageRoot(), a3.storageKey))).toBe(true);
  });

  it('archives older messages into encrypted cold chunks, generates rolling summaries, and supports full history/search/edit', async () => {
    env.CHAT_HOT_MESSAGES = 2;
    env.CHAT_CHUNK_SIZE = 4;
    env.AI_CONTEXT_MESSAGES = 4;

    const ai = new RecordingAI(['Reply']);
    __setAIProviderForTests(ai);
    const { agent, csrf } = await signedInClient();

    // Turn 1 includes an image so we verify attachments survive chunk archiving
    const imgRes = await agent
      .post('/api/ai/image-question')
      .set('X-CSRF-Token', csrf)
      .field('question', 'Unique archived keyword alpha-99')
      .attach('images', await makePng(), 'chart.png')
      .expect(200);
    const convId = parseSSE(imgRes.text)[0].data.conversation.id as string;

    // 5 more turns -> total 12 messages (2 archived chunks of 4 + 4 hot, or 2 chunks leaving <=4 hot)
    for (let i = 2; i <= 6; i++) {
      await agent.post('/api/ai/chat').set('X-CSRF-Token', csrf).send({ conversationId: convId, content: `Turn ${i}` }).expect(200);
    }

    const chunkCount = await prisma.conversationChunk.count({ where: { conversationId: convId } });
    const hotCount = await prisma.message.count({ where: { conversationId: convId } });
    expect(chunkCount).toBeGreaterThanOrEqual(2);
    expect(hotCount).toBeLessThan(6);

    // Rolling summary was generated once conversation passed 10 messages (Turn 6 -> 12 messages)
    const convRow = await prisma.conversation.findUniqueOrThrow({ where: { id: convId } });
    expect(convRow.summaryEncrypted).toBeTruthy();
    expect(convRow.summarizedUntilPos).toBeGreaterThanOrEqual(0);

    // Turn 7 receives the rolling summary for earlier turns outside the 4-message window
    await agent.post('/api/ai/chat').set('X-CSRF-Token', csrf).send({ conversationId: convId, content: 'Turn 7' }).expect(200);
    const lastContext = ai.calls.at(-1)!;
    expect(lastContext[0].text).toMatch(/Earlier conversation summary/);

    // Full history API transparently reassembles archived chunks + attachments + hot messages
    const full = await agent.get(`/api/conversations/${convId}`).expect(200);
    expect(full.body.messages).toHaveLength(14);
    expect(full.body.messages[0].content).toBe('Unique archived keyword alpha-99');
    expect(full.body.messages[0].attachments).toHaveLength(1);
    await agent.get(full.body.messages[0].attachments[0].url).expect(200);

    // Search still finds keywords inside cold chunks
    const search = await agent.get('/api/conversations?search=alpha-99').expect(200);
    expect(search.body.items).toHaveLength(1);
    expect(search.body.items[0].id).toBe(convId);

    // Feedback on an archived assistant message still works
    const archivedAssistantId = full.body.messages[1].id as string;
    await agent.post(`/api/messages/${archivedAssistantId}/feedback`).set('X-CSRF-Token', csrf).send({ rating: 'LIKE' }).expect(200);
    const afterFb = await agent.get(`/api/conversations/${convId}`).expect(200);
    expect(afterFb.body.messages[1].feedback).toBe('LIKE');

    // Editing an archived user message restores up to that position cleanly
    const archivedUserId = full.body.messages[2].id as string;
    await agent
      .post('/api/ai/chat')
      .set('X-CSRF-Token', csrf)
      .send({ conversationId: convId, content: 'Edited archived prompt', editMessageId: archivedUserId })
      .expect(200);
    const afterEdit = await agent.get(`/api/conversations/${convId}`).expect(200);
    expect(afterEdit.body.messages).toHaveLength(4);
    expect(afterEdit.body.messages[2].content).toBe('Edited archived prompt');
  });

  it('supports temporary (incognito) text and image chats with zero DB or disk persistence', async () => {
    const ai = new RecordingAI(['Ephemeral answer']);
    __setAIProviderForTests(ai);
    const { agent, csrf } = await signedInClient();

    const textRes = await agent
      .post('/api/ai/temporary-chat')
      .set('X-CSRF-Token', csrf)
      .send({ history: [], content: 'Private off-the-record question', messageType: 'TEXT' })
      .expect(200);
    const textEvents = parseSSE(textRes.text);
    expect(textEvents[0].data.temporary).toBe(true);
    expect(textEvents.at(-1)!.data.message.content).toBe('Ephemeral answer');

    const imgRes = await agent
      .post('/api/ai/temporary-image-question')
      .set('X-CSRF-Token', csrf)
      .field('question', 'What is in this temp image?')
      .field('history', JSON.stringify([{ role: 'user', text: 'Hi' }, { role: 'assistant', text: 'Hello' }]))
      .attach('images', await makePng(), 'temp.png')
      .expect(200);
    const imgEvents = parseSSE(imgRes.text);
    expect(imgEvents[0].data.tempImages).toHaveLength(1);
    expect(ai.calls[1].at(-1)!.images).toHaveLength(1);

    expect(await prisma.conversation.count()).toBe(0);
    expect(await prisma.message.count()).toBe(0);
    expect(await prisma.attachment.count()).toBe(0);
    expect(await prisma.conversationChunk.count()).toBe(0);
  });

  it('enforces per-user retentionDays auto-expiry and maintenance cleanup', async () => {
    __setAIProviderForTests(new RecordingAI(['ok']));
    const { agent, csrf, email } = await signedInClient();

    const rOld = await agent
      .post('/api/ai/image-question')
      .set('X-CSRF-Token', csrf)
      .field('question', 'Old chat')
      .attach('images', await makePng(), 'old.png')
      .expect(200);
    const oldMeta = parseSSE(rOld.text)[0].data;
    const oldConvId = oldMeta.conversation.id as string;
    const oldAtt = await prisma.attachment.findUniqueOrThrow({ where: { id: oldMeta.userMessage.attachments[0].id } });

    const rFresh = await agent.post('/api/ai/chat').set('X-CSRF-Token', csrf).send({ content: 'Fresh chat' }).expect(200);
    const freshConvId = parseSSE(rFresh.text)[0].data.conversation.id as string;

    // Backdate the old conversation by 45 days
    await prisma.conversation.update({
      where: { id: oldConvId },
      data: { updatedAt: new Date(Date.now() - 45 * 24 * 60 * 60 * 1000) },
    });

    // Also insert an expired session and an old orphaned attachment
    const user = await prisma.user.findUniqueOrThrow({ where: { email } });
    await prisma.session.create({
      data: { userId: user.id, tokenHash: 'a'.repeat(64), expiresAt: new Date(Date.now() - 60_000) },
    });
    await prisma.attachment.create({
      data: {
        userId: user.id,
        storageKey: 'users/orphan/none.webp',
        mimeType: 'image/webp',
        sizeBytes: 10,
        width: 10,
        height: 10,
        originalNameEncrypted: Buffer.from([1]),
        createdAt: new Date(Date.now() - 2 * 60 * 60 * 1000),
      },
    });

    // Setting retentionDays=30 immediately prunes the 45-day-old conversation & its file
    const prefRes = await agent.patch('/api/users/me/preferences').set('X-CSRF-Token', csrf).send({ retentionDays: 30 }).expect(200);
    expect(prefRes.body.preferences.retentionDays).toBe(30);
    expect(prefRes.body.deletedConversations).toBe(1);
    expect(await prisma.conversation.findUnique({ where: { id: oldConvId } })).toBeNull();
    expect(await prisma.conversation.findUnique({ where: { id: freshConvId } })).not.toBeNull();
    expect(fs.existsSync(path.join(storageRoot(), oldAtt.storageKey))).toBe(false);

    // Maintenance pass cleans the expired session and orphan attachment
    const stats = await pruneExpiredData();
    expect(stats.sessionsDeleted).toBe(1);
    expect(stats.orphansDeleted).toBe(1);
  });
});
