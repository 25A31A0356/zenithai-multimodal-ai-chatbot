import crypto from 'node:crypto';
import { env } from '../config/env';
import { prisma } from '../config/prisma';
import { openBuffer, openText, sealBuffer, sealText } from '../utils/crypto';

const DEK_BYTES = 32;
const CACHE_MAX = 1000;
const dekCache = new Map<string, Buffer>();

let cachedMaster: { raw: string; secret: string; key: Buffer } | null = null;

/** Resolves the 32-byte server master key used to wrap per-user DEKs. */
export function getMasterKey(): Buffer {
  const raw = env.CHAT_MASTER_KEY.trim();
  if (cachedMaster && cachedMaster.raw === raw && cachedMaster.secret === env.SESSION_SECRET) {
    return cachedMaster.key;
  }
  let key: Buffer;
  if (raw) {
    key = /^[0-9a-f]{64}$/i.test(raw) ? Buffer.from(raw, 'hex') : Buffer.from(raw, 'base64');
  } else {
    key = Buffer.from(
      crypto.hkdfSync('sha256', env.SESSION_SECRET, 'zenith-ai-chat-master-salt-v1', 'envelope-master-key-v1', DEK_BYTES),
    );
  }
  cachedMaster = { raw, secret: env.SESSION_SECRET, key };
  return key;
}

const dekAad = (userId: string) => Buffer.from(`user:${userId}:dek`, 'utf8');
export const titleAad = (conversationId: string, userId: string) => Buffer.from(`conv:${conversationId}:user:${userId}:title`, 'utf8');
export const summaryAad = (conversationId: string, userId: string) => Buffer.from(`conv:${conversationId}:user:${userId}:summary`, 'utf8');
export const chunkAad = (chunkId: string, conversationId: string, userId: string) =>
  Buffer.from(`chunk:${chunkId}:conv:${conversationId}:user:${userId}`, 'utf8');
export const messageContentAad = (messageId: string, conversationId: string) =>
  Buffer.from(`msg:${messageId}:conv:${conversationId}:content`, 'utf8');
export const messageErrorAad = (messageId: string, conversationId: string) =>
  Buffer.from(`msg:${messageId}:conv:${conversationId}:error`, 'utf8');
export const attachmentNameAad = (attachmentId: string, userId: string) =>
  Buffer.from(`att:${attachmentId}:user:${userId}:name`, 'utf8');
export const attachmentBlobAad = (storageKey: string, userId: string) =>
  Buffer.from(`blob:${userId}:${storageKey}`, 'utf8');
export const feedbackCommentAad = (feedbackId: string, userId: string) =>
  Buffer.from(`fb:${feedbackId}:user:${userId}:comment`, 'utf8');

function cacheDek(userId: string, dek: Buffer) {
  if (dekCache.size >= CACHE_MAX) {
    const oldest = dekCache.keys().next().value;
    if (oldest) dekCache.delete(oldest);
  }
  dekCache.set(userId, dek);
}

export function evictUserDek(userId: string) {
  dekCache.delete(userId);
}

export function clearDekCache() {
  dekCache.clear();
}

/** Generates and wraps a fresh 256-bit DEK for a new user. */
export function createWrappedDek(userId: string): { dek: Buffer; encryptedDek: Buffer<ArrayBuffer> } {
  const dek = crypto.randomBytes(DEK_BYTES);
  const encryptedDek = sealBuffer(dek, getMasterKey(), dekAad(userId), false);
  cacheDek(userId, dek);
  return { dek, encryptedDek };
}

/** Returns the unwrapped 256-bit DEK for a user, provisioning one atomically if absent. */
export async function getUserDek(userId: string): Promise<Buffer> {
  const hit = dekCache.get(userId);
  if (hit) return hit;

  const user = await prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { encryptedDek: true } });
  if (user.encryptedDek) {
    const dek = openBuffer(user.encryptedDek, getMasterKey(), dekAad(userId));
    cacheDek(userId, dek);
    return dek;
  }

  const fresh = crypto.randomBytes(DEK_BYTES);
  const wrapped = sealBuffer(fresh, getMasterKey(), dekAad(userId), false);
  const updated = await prisma.user.updateMany({ where: { id: userId, encryptedDek: null }, data: { encryptedDek: wrapped } });
  if (updated.count === 1) {
    cacheDek(userId, fresh);
    return fresh;
  }
  const after = await prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { encryptedDek: true } });
  const dek = openBuffer(after.encryptedDek!, getMasterKey(), dekAad(userId));
  cacheDek(userId, dek);
  return dek;
}

export const encryptTitle = (conversationId: string, userId: string, dek: Buffer, title: string) =>
  sealText(title, dek, titleAad(conversationId, userId));

export const decryptTitle = (conversationId: string, userId: string, dek: Buffer, blob: Uint8Array) =>
  openText(blob, dek, titleAad(conversationId, userId));

export const encryptSummary = (conversationId: string, userId: string, dek: Buffer, summary: string) =>
  sealText(summary, dek, summaryAad(conversationId, userId));

export const decryptSummary = (conversationId: string, userId: string, dek: Buffer, blob: Uint8Array) =>
  openText(blob, dek, summaryAad(conversationId, userId));

export const encryptChunk = (chunkId: string, conversationId: string, userId: string, dek: Buffer, json: string) =>
  sealText(json, dek, chunkAad(chunkId, conversationId, userId));

export const decryptChunk = (chunkId: string, conversationId: string, userId: string, dek: Buffer, blob: Uint8Array) =>
  openText(blob, dek, chunkAad(chunkId, conversationId, userId));

export const encryptMessageContent = (messageId: string, conversationId: string, dek: Buffer, content: string) =>
  sealText(content, dek, messageContentAad(messageId, conversationId));

export const decryptMessageContent = (messageId: string, conversationId: string, dek: Buffer, blob: Uint8Array) =>
  openText(blob, dek, messageContentAad(messageId, conversationId));

export const encryptMessageError = (messageId: string, conversationId: string, dek: Buffer, errorMessage: string) =>
  sealText(errorMessage, dek, messageErrorAad(messageId, conversationId));

export const decryptMessageError = (messageId: string, conversationId: string, dek: Buffer, blob: Uint8Array) =>
  openText(blob, dek, messageErrorAad(messageId, conversationId));

export const encryptAttachmentName = (attachmentId: string, userId: string, dek: Buffer, name: string) =>
  sealText(name, dek, attachmentNameAad(attachmentId, userId));

export const decryptAttachmentName = (attachmentId: string, userId: string, dek: Buffer, blob: Uint8Array) =>
  openText(blob, dek, attachmentNameAad(attachmentId, userId));

export const encryptAttachmentFile = (storageKey: string, userId: string, dek: Buffer, data: Buffer) =>
  sealBuffer(data, dek, attachmentBlobAad(storageKey, userId), false);

export const decryptAttachmentFile = (storageKey: string, userId: string, dek: Buffer, blob: Uint8Array) =>
  openBuffer(blob, dek, attachmentBlobAad(storageKey, userId));

export const encryptFeedbackComment = (feedbackId: string, userId: string, dek: Buffer, comment: string) =>
  sealText(comment, dek, feedbackCommentAad(feedbackId, userId));

export const decryptFeedbackComment = (feedbackId: string, userId: string, dek: Buffer, blob: Uint8Array) =>
  openText(blob, dek, feedbackCommentAad(feedbackId, userId));
