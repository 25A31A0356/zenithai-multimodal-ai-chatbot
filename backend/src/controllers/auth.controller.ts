import type { Request, Response } from 'express';
import { issueCsrfToken } from '../middleware/csrf';
import { parse } from '../middleware/validate';
import * as auth from '../services/auth.service';
import { forgotPasswordSchema, loginSchema, resetPasswordSchema, signupSchema } from '../validators/auth.validators';
import { prisma } from '../config/prisma';
import { unauthorized } from '../utils/errors';

export function csrf(req: Request, res: Response) {
  res.json({ csrfToken: issueCsrfToken(req, res) });
}

export async function signup(req: Request, res: Response) {
  const body = parse(signupSchema, req.body);
  await auth.signup(body);
  res.status(201).json({ message: 'Account created successfully. Please log in.' });
}

export async function login(req: Request, res: Response) {
  const body = parse(loginSchema, req.body);
  const user = await auth.login(res, body, req.get('user-agent'));
  res.json({ user: auth.publicUser(user) });
}

export async function logout(req: Request, res: Response) {
  await auth.logout(res, req.sessionId);
  res.json({ message: 'Logged out.' });
}

export async function forgotPassword(req: Request, res: Response) {
  const { email } = parse(forgotPasswordSchema, req.body);
  await auth.forgotPassword(email);
  res.json({ message: 'If an account exists for that email, a password reset link has been sent.' });
}

export async function resetPassword(req: Request, res: Response) {
  const { token, password } = parse(resetPasswordSchema, req.body);
  await auth.resetPassword(token, password);
  res.json({ message: 'Your password has been reset. Please log in with your new password.' });
}

export async function me(req: Request, res: Response) {
  if (!req.user) throw unauthorized();
  const user = await prisma.user.findUniqueOrThrow({ where: { id: req.user.id }, include: { preferences: true } });
  res.json({
    user: auth.publicUser(user),
    preferences: {
      theme: user.preferences?.theme ?? 'SYSTEM',
      voiceLanguage: user.preferences?.voiceLanguage ?? '',
      retentionDays: user.preferences?.retentionDays ?? null,
    },
  });
}
