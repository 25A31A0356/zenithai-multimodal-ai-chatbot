import type { NextFunction, Request, Response } from 'express';
import { isProd, env } from '../config/env';
import { hmac, randomToken, safeEqual } from '../utils/crypto';
import { AppError } from '../utils/errors';

/**
 * CSRF protection (signed double-submit):
 *  - GET /api/auth/csrf puts a random secret in an HTTP-only cookie and returns
 *    HMAC(secret) in the JSON body.
 *  - Every state-changing request must send that value in the X-CSRF-Token header.
 * A cross-site attacker can make the browser send the cookie but can never read the
 * token, so forged requests fail. Works when frontend and API are on different domains.
 */
export const CSRF_COOKIE = 'csrf_secret';
const SAFE = new Set(['GET', 'HEAD', 'OPTIONS']);

export function issueCsrfToken(req: Request, res: Response) {
  let secret = req.cookies?.[CSRF_COOKIE];
  if (typeof secret !== 'string' || secret.length < 20) {
    secret = randomToken(24);
    res.cookie(CSRF_COOKIE, secret, {
      httpOnly: true,
      secure: isProd || env.COOKIE_SAMESITE === 'none',
      sameSite: env.COOKIE_SAMESITE,
      path: '/',
    });
  }
  return hmac(`csrf:${secret}`);
}

export function csrfProtection(req: Request, _res: Response, next: NextFunction) {
  if (SAFE.has(req.method)) return next();
  const secret = req.cookies?.[CSRF_COOKIE];
  const header = req.get('x-csrf-token');
  if (typeof secret !== 'string' || !header || !safeEqual(header, hmac(`csrf:${secret}`))) {
    return next(new AppError(403, 'Security token missing or expired. Please refresh the page and try again.', 'CSRF'));
  }
  next();
}
