import crypto from 'node:crypto';
import type { Response } from 'express';
import bcrypt from 'bcryptjs';
import { prisma } from '../config/prisma';
import { env, isProd } from '../config/env';
import { randomToken, sha256 } from '../utils/crypto';
import { AppError, badRequest, conflict } from '../utils/errors';
import { sendPasswordResetEmail } from './email.service';
import { createWrappedDek } from './vault.service';

export const SESSION_COOKIE = 'sid';
const BCRYPT_ROUNDS = 12;
const SHORT_SESSION_MS = 12 * 60 * 60 * 1000; // without "Remember me"
const RESET_TOKEN_MS = 30 * 60 * 1000;

// Used to keep login timing similar whether or not the email exists.
const DUMMY_HASH = bcrypt.hashSync('dummy-password-for-timing', BCRYPT_ROUNDS);

export const hashPassword = (pw: string) => bcrypt.hash(pw, BCRYPT_ROUNDS);
export const verifyPassword = (pw: string, hash: string) => bcrypt.compare(pw, hash);

const cookieBase = () => ({
  httpOnly: true,
  secure: isProd || env.COOKIE_SAMESITE === 'none',
  sameSite: env.COOKIE_SAMESITE,
  path: '/',
});

export function clearSessionCookie(res: Response) {
  res.clearCookie(SESSION_COOKIE, cookieBase());
}

export const publicUser = (u: { id: string; email: string; fullName: string; createdAt?: Date }) => ({
  id: u.id,
  email: u.email,
  fullName: u.fullName,
  createdAt: u.createdAt,
});

export async function signup(input: { fullName: string; email: string; password: string }) {
  const existing = await prisma.user.findUnique({ where: { email: input.email } });
  if (existing) throw conflict('An account with this email already exists. Try logging in instead.');
  const passwordHash = await hashPassword(input.password);
  const id = crypto.randomUUID();
  const { encryptedDek } = createWrappedDek(id);
  try {
    return await prisma.user.create({
      data: {
        id,
        email: input.email,
        fullName: input.fullName,
        passwordHash,
        encryptedDek,
        preferences: { create: {} },
      },
    });
  } catch (e: unknown) {
    // Unique violation from a concurrent signup
    if (e && typeof e === 'object' && 'code' in e && (e as { code: string }).code === 'P2002') {
      throw conflict('An account with this email already exists. Try logging in instead.');
    }
    throw e;
  }
}

export async function login(
  res: Response,
  input: { email: string; password: string; rememberMe: boolean },
  userAgent?: string,
) {
  const user = await prisma.user.findUnique({ where: { email: input.email } });
  const ok = await verifyPassword(input.password, user?.passwordHash ?? DUMMY_HASH);
  if (!user || !ok) throw new AppError(401, 'Incorrect email or password.', 'INVALID_CREDENTIALS');
  await createSession(res, user.id, input.rememberMe, userAgent);
  return user;
}

export async function createSession(res: Response, userId: string, rememberMe: boolean, userAgent?: string) {
  const token = randomToken(32);
  const ttl = rememberMe ? env.SESSION_TTL_DAYS * 24 * 60 * 60 * 1000 : SHORT_SESSION_MS;
  await prisma.session.create({
    data: {
      userId,
      tokenHash: sha256(token),
      expiresAt: new Date(Date.now() + ttl),
      userAgent: userAgent?.slice(0, 255),
    },
  });
  // Without "Remember me" the cookie is a browser-session cookie (no maxAge).
  res.cookie(SESSION_COOKIE, token, { ...cookieBase(), ...(rememberMe ? { maxAge: ttl } : {}) });
  // Opportunistic cleanup of expired sessions
  prisma.session.deleteMany({ where: { expiresAt: { lt: new Date() } } }).catch(() => undefined);
}

export async function logout(res: Response, sessionId?: string) {
  if (sessionId) await prisma.session.deleteMany({ where: { id: sessionId } });
  clearSessionCookie(res);
}

/** Always resolves the same way so attackers can't discover which emails exist. */
export async function forgotPassword(email: string) {
  const user = await prisma.user.findUnique({ where: { email } });
  if (!user) return;
  await prisma.passwordResetToken.deleteMany({ where: { userId: user.id } });
  const token = randomToken(32);
  await prisma.passwordResetToken.create({
    data: { userId: user.id, tokenHash: sha256(token), expiresAt: new Date(Date.now() + RESET_TOKEN_MS) },
  });
  const link = `${env.FRONTEND_URL.replace(/\/$/, '')}/reset-password?token=${encodeURIComponent(token)}`;
  await sendPasswordResetEmail(user.email, user.fullName, link);
}

export async function resetPassword(token: string, password: string) {
  const record = await prisma.passwordResetToken.findUnique({ where: { tokenHash: sha256(token) } });
  if (!record || record.usedAt || record.expiresAt < new Date()) {
    throw badRequest('This reset link is invalid or has expired. Please request a new one.');
  }
  const passwordHash = await hashPassword(password);
  await prisma.$transaction([
    prisma.user.update({ where: { id: record.userId }, data: { passwordHash } }),
    prisma.passwordResetToken.update({ where: { id: record.id }, data: { usedAt: new Date() } }),
    // Log out everywhere after a reset
    prisma.session.deleteMany({ where: { userId: record.userId } }),
  ]);
}
