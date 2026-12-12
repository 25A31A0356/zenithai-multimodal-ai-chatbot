import type { NextFunction, Request, Response } from 'express';
import multer from 'multer';
import { ZodError } from 'zod';
import { env, isTest } from '../config/env';
import { AppError } from '../utils/errors';

export function notFoundHandler(_req: Request, res: Response) {
  res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Endpoint not found.' } });
}

// Express recognises error handlers by their 4 arguments.
// eslint-disable-next-line @typescript-eslint/no-unused-vars
export function errorHandler(err: unknown, _req: Request, res: Response, _next: NextFunction) {
  let status = 500;
  let code = 'INTERNAL';
  let message = 'Something went wrong on our side. Please try again.';
  let details: unknown;

  if (err instanceof AppError) {
    ({ status, code, message, details } = err);
  } else if (err instanceof ZodError) {
    status = 400;
    code = 'VALIDATION';
    message = err.issues[0]?.message ?? 'Invalid input.';
    details = err.issues.map((i) => ({ field: i.path.join('.'), message: i.message }));
  } else if (err instanceof multer.MulterError) {
    status = 400;
    code = 'UPLOAD';
    message =
      err.code === 'LIMIT_FILE_SIZE'
        ? `File is too large. Images may be up to ${env.MAX_IMAGE_MB} MB, audio up to ${env.MAX_AUDIO_MB} MB.`
        : err.code === 'LIMIT_FILE_COUNT' || err.code === 'LIMIT_UNEXPECTED_FILE'
          ? `Too many files or unexpected field. You can attach up to ${env.MAX_IMAGES_PER_MESSAGE} images.`
          : 'Upload failed.';
  } else if (err && typeof err === 'object' && 'type' in err && (err as { type: string }).type === 'entity.too.large') {
    status = 413;
    code = 'TOO_LARGE';
    message = 'Request is too large.';
  } else if (err instanceof SyntaxError && 'body' in err) {
    status = 400;
    code = 'BAD_JSON';
    message = 'Malformed JSON body.';
  }

  if (status >= 500 && !isTest) console.error('[error]', err);
  if (res.headersSent) return; // streaming responses handle their own errors
  res.status(status).json({ error: { code, message, ...(details ? { details } : {}) } });
}
