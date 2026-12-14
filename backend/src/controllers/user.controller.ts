import type { Request, Response } from 'express';
import { prisma } from '../config/prisma';
import { parse } from '../middleware/validate';
import { clearSessionCookie, hashPassword, publicUser, verifyPassword } from '../services/auth.service';
import { pruneUserExpiredConversations } from '../services/maintenance.service';
import { storage } from '../services/storage.service';
import { evictUserDek } from '../services/vault.service';
import { AppError } from '../utils/errors';
import {
  changePasswordSchema,
  deleteAccountSchema,
  preferencesSchema,
  updateProfileSchema,
} from '../validators/user.validators';

export async function updateProfile(req: Request, res: Response) {
  const { fullName } = parse(updateProfileSchema, req.body);
  const user = await prisma.user.update({ where: { id: req.user!.id }, data: { fullName } });
  res.json({ user: publicUser(user), message: 'Profile updated.' });
}

export async function changePassword(req: Request, res: Response) {
  const { currentPassword, newPassword } = parse(changePasswordSchema, req.body);
  const user = await prisma.user.findUniqueOrThrow({ where: { id: req.user!.id } });
  if (!(await verifyPassword(currentPassword, user.passwordHash))) {
    throw new AppError(400, 'Your current password is incorrect.', 'INVALID_PASSWORD');
  }
  if (await verifyPassword(newPassword, user.passwordHash)) {
    throw new AppError(400, 'The new password must be different from the current one.', 'SAME_PASSWORD');
  }
  await prisma.$transaction([
    prisma.user.update({ where: { id: user.id }, data: { passwordHash: await hashPassword(newPassword) } }),
    // Sign out other devices, keep this session
    prisma.session.deleteMany({ where: { userId: user.id, NOT: { id: req.sessionId } } }),
  ]);
  res.json({ message: 'Password changed. Other devices have been signed out.' });
}

export async function updatePreferences(req: Request, res: Response) {
  const data = parse(preferencesSchema, req.body);
  const prefs = await prisma.userPreferences.upsert({
    where: { userId: req.user!.id },
    create: { userId: req.user!.id, ...data },
    update: data,
  });
  let deletedConversations = 0;
  if (prefs.retentionDays && prefs.retentionDays > 0) {
    deletedConversations = await pruneUserExpiredConversations(req.user!.id, prefs.retentionDays);
  }
  res.json({
    preferences: { theme: prefs.theme, voiceLanguage: prefs.voiceLanguage, retentionDays: prefs.retentionDays },
    deletedConversations,
  });
}

/** Deletes the account, all its data (DB cascades) and all stored files. */
export async function deleteAccount(req: Request, res: Response) {
  const { password } = parse(deleteAccountSchema, req.body);
  const user = await prisma.user.findUniqueOrThrow({ where: { id: req.user!.id } });
  if (!(await verifyPassword(password, user.passwordHash))) {
    throw new AppError(400, 'Password is incorrect. Your account was not deleted.', 'INVALID_PASSWORD');
  }
  const [files, chunks] = await Promise.all([
    prisma.attachment.findMany({ where: { userId: user.id }, select: { storageKey: true } }),
    prisma.conversationChunk.findMany({ where: { conversation: { userId: user.id } }, select: { storageKey: true } }),
  ]);
  await prisma.user.delete({ where: { id: user.id } });
  evictUserDek(user.id);
  await storage
    .removeMany([...new Set([...files.map((f) => f.storageKey), ...chunks.map((c) => c.storageKey)])])
    .catch((e) => console.error('[storage] cleanup failed', e));
  clearSessionCookie(res);
  res.json({ message: 'Your account and all its data have been deleted.' });
}
