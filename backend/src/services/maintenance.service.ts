import { prisma } from '../config/prisma';
import { deleteConversations } from '../controllers/conversation.controller';
import { removeUnreferencedAttachmentKeys } from './image.service';

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

/** Deletes conversations belonging to one user that have been inactive longer than `retentionDays`. */
export async function pruneUserExpiredConversations(userId: string, retentionDays: number): Promise<number> {
  const cutoff = new Date(Date.now() - retentionDays * DAY_MS);
  return deleteConversations({ userId, updatedAt: { lt: cutoff } });
}

/**
 * Cleans up expired sessions, old reset tokens, orphaned attachments (> 1 hour),
 * and conversations past each user's configured retention TTL.
 */
export async function pruneExpiredData() {
  const now = new Date();
  const oneDayAgo = new Date(now.getTime() - DAY_MS);
  const oneHourAgo = new Date(now.getTime() - HOUR_MS);

  const [sessions, tokens, orphans, prefs] = await Promise.all([
    prisma.session.deleteMany({ where: { expiresAt: { lt: now } } }),
    prisma.passwordResetToken.deleteMany({
      where: { OR: [{ expiresAt: { lt: now } }, { usedAt: { lt: oneDayAgo } }] },
    }),
    prisma.attachment.findMany({
      where: { messageId: null, chunkId: null, createdAt: { lt: oneHourAgo } },
      select: { id: true, storageKey: true },
    }),
    prisma.userPreferences.findMany({
      where: { retentionDays: { not: null } },
      select: { userId: true, retentionDays: true },
    }),
  ]);

  if (orphans.length) {
    await prisma.attachment.deleteMany({ where: { id: { in: orphans.map((o) => o.id) } } });
    await removeUnreferencedAttachmentKeys(orphans.map((o) => o.storageKey));
  }

  let expiredConversations = 0;
  for (const p of prefs) {
    if (p.retentionDays && p.retentionDays > 0) {
      expiredConversations += await pruneUserExpiredConversations(p.userId, p.retentionDays);
    }
  }

  return {
    sessionsDeleted: sessions.count,
    tokensDeleted: tokens.count,
    orphansDeleted: orphans.length,
    conversationsDeleted: expiredConversations,
  };
}

let timer: NodeJS.Timeout | null = null;
let bootTimer: NodeJS.Timeout | null = null;

export function startMaintenanceScheduler() {
  stopMaintenanceScheduler();
  bootTimer = setTimeout(() => {
    void pruneExpiredData().catch((e) => console.error('[maintenance]', e));
  }, 15_000);
  bootTimer.unref();

  timer = setInterval(() => {
    void pruneExpiredData().catch((e) => console.error('[maintenance]', e));
  }, HOUR_MS);
  timer.unref();
}

export function stopMaintenanceScheduler() {
  if (bootTimer) clearTimeout(bootTimer);
  if (timer) clearInterval(timer);
  bootTimer = null;
  timer = null;
}
