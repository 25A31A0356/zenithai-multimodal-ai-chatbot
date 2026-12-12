import type { Request } from 'express';
import { ipKeyGenerator, rateLimit } from 'express-rate-limit';
import { env } from '../config/env';

const make = (windowMs: number, limit: number, message: string, keyByUser = false) =>
  rateLimit({
    windowMs,
    limit,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    skip: () => env.RATE_LIMIT_DISABLED,
    ...(keyByUser
      ? { keyGenerator: (req: Request) => (req.user ? `user:${req.user.id}` : ipKeyGenerator(req.ip ?? '')) }
      : {}),
    message: { error: { code: 'RATE_LIMITED', message } },
  });

export const apiLimiter = make(15 * 60_000, 600, 'Too many requests. Please slow down.');
export const authLimiter = make(15 * 60_000, 20, 'Too many attempts. Please wait 15 minutes and try again.');
export const aiLimiter = make(60_000, 20, 'You are sending messages too quickly. Please wait a minute.', true);
