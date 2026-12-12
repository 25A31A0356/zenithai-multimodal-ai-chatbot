import type { NextFunction, Request, Response } from 'express';
import { prisma } from '../config/prisma';
import { sha256 } from '../utils/crypto';
import { unauthorized } from '../utils/errors';
import { SESSION_COOKIE, clearSessionCookie } from '../services/auth.service';

/** Loads the user from the HTTP-only session cookie, if any. */
export async function loadUser(req: Request, res: Response, next: NextFunction) {
  const token = req.cookies?.[SESSION_COOKIE];
  if (typeof token !== 'string' || token.length < 20) return next();
  const session = await prisma.session.findUnique({
    where: { tokenHash: sha256(token) },
    include: { user: { select: { id: true, email: true, fullName: true } } },
  });
  if (!session || session.expiresAt < new Date()) {
    if (session) await prisma.session.delete({ where: { id: session.id } }).catch(() => undefined);
    clearSessionCookie(res);
    return next();
  }
  req.user = session.user;
  req.sessionId = session.id;
  // Touch the session at most once per 5 minutes.
  if (Date.now() - session.lastUsedAt.getTime() > 5 * 60_000) {
    prisma.session.update({ where: { id: session.id }, data: { lastUsedAt: new Date() } }).catch(() => undefined);
  }
  next();
}

export function requireAuth(req: Request, _res: Response, next: NextFunction) {
  if (!req.user) return next(unauthorized());
  next();
}
