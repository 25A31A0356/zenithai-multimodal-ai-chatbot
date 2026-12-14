import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { env } from '../src/config/env';
import { prisma } from '../src/config/prisma';
import { __setAIProviderForTests } from '../src/services/ai.service';
import { openBuffer, openText, sealBuffer, sealText } from '../src/utils/crypto';
import { RecordingAI, makePng, parseSSE, signedInClient } from './helpers';

const storageRoot = () => path.resolve(path.join(__dirname, '..'), env.LOCAL_STORAGE_DIR);

describe('chat compression & encryption', () => {
  it('Brotli-compresses before AES-256-GCM sealing and rejects tampering or wrong AAD', () => {
    const key = crypto.randomBytes(32);
    const aad = Buffer.from('msg:1:conv:2:content');
    const longMarkdown = ('# Architecture Summary\n- Item one with repeated explanation for compression.\n').repeat(40);

    const sealed = sealText(longMarkdown, key, aad);
    expect(sealed[0]).toBe(0x03); // Brotli flag
    expect(sealed.length).toBeLessThan(Buffer.byteLength(longMarkdown, 'utf8') * 0.35);
    expect(openText(sealed, key, aad)).toBe(longMarkdown);

    // Wrong AAD fails GCM authentication
    expect(() => openText(sealed, key, Buffer.from('msg:1:conv:other:content'))).toThrow();

    // Tampered ciphertext fails GCM authentication
    const tampered = Buffer.from(sealed);
    tampered[tampered.length - 1] ^= 0xff;
    expect(() => openText(tampered, key, aad)).toThrow();

    // Uncompressed binary sealing (for already-compressed images)
    const rawBytes = crypto.randomBytes(64);
    const sealedRaw = sealBuffer(rawBytes, key, aad, false);
    expect(sealedRaw[0]).toBe(0x01);
    expect(openBuffer(sealedRaw, key, aad)).toEqual(rawBytes);
  });

  it('stores zero plaintext conversation data in PostgreSQL or disk storage while serving decrypted chats to the owner', async () => {
    const secretPrompt = 'Confidential quarterly revenue was $9,420,100 in North America.';
    const secretReply = 'Here is the confidential analysis of $9,420,100 revenue across regions.';
    __setAIProviderForTests(new RecordingAI([secretReply]));

    const { agent, csrf } = await signedInClient();
    const res = await agent
      .post('/api/ai/image-question')
      .set('X-CSRF-Token', csrf)
      .field('question', secretPrompt)
      .attach('images', await makePng(), 'secret-chart.png')
      .expect(200);

    const meta = parseSSE(res.text)[0].data;
    const convId = meta.conversation.id as string;
    const assistantId = meta.assistantMessageId as string;

    await agent
      .post(`/api/messages/${assistantId}/feedback`)
      .set('X-CSRF-Token', csrf)
      .send({ rating: 'LIKE', comment: 'Very sensitive reviewer note' })
      .expect(200);

    // Inspect raw database rows directly — none should contain plaintext
    const userRow = await prisma.user.findFirstOrThrow();
    expect(userRow.encryptedDek).toBeTruthy();

    const convRow = await prisma.conversation.findUniqueOrThrow({ where: { id: convId } });
    expect(Buffer.from(convRow.titleEncrypted).toString('utf8')).not.toMatch(/Generated Title|Confidential/i);

    const msgRows = await prisma.message.findMany({ where: { conversationId: convId } });
    for (const m of msgRows) {
      const raw = Buffer.from(m.contentEncrypted).toString('utf8');
      expect(raw).not.toContain('9,420,100');
      expect(raw).not.toContain('Confidential');
    }

    const fbRow = await prisma.messageFeedback.findFirstOrThrow({ where: { messageId: assistantId } });
    expect(Buffer.from(fbRow.commentEncrypted!).toString('utf8')).not.toContain('sensitive reviewer note');

    const attRow = await prisma.attachment.findFirstOrThrow();
    expect(Buffer.from(attRow.originalNameEncrypted).toString('utf8')).not.toContain('secret-chart.png');
    const diskBytes = fs.readFileSync(path.join(storageRoot(), attRow.storageKey));
    expect(diskBytes.subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47]))).toBe(false);

    // Owner API still decrypts everything transparently
    const fetched = await agent.get(`/api/conversations/${convId}`).expect(200);
    expect(fetched.body.conversation.title).toBe('Generated Title');
    expect(fetched.body.messages[0].content).toBe(secretPrompt);
    expect(fetched.body.messages[0].attachments[0].originalName).toBe('secret-chart.png');
    expect(fetched.body.messages[1].content).toBe(secretReply);

    // Search works on encrypted message content across conversations
    const searchHit = await agent.get('/api/conversations?search=9,420,100').expect(200);
    expect(searchHit.body.items).toHaveLength(1);
    expect(searchHit.body.items[0].id).toBe(convId);
  });
});
