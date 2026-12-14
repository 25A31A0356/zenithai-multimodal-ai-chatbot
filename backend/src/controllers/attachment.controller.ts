import type { Request, Response } from 'express';
import { prisma } from '../config/prisma';
import { parse } from '../middleware/validate';
import { storage } from '../services/storage.service';
import { decryptAttachmentFile, getUserDek } from '../services/vault.service';
import { notFound } from '../utils/errors';
import { idParam } from '../validators/chat.validators';

/** Streams a decrypted private image to its owner only. */
export async function get(req: Request, res: Response) {
  const { id } = parse(idParam, req.params);
  const att = await prisma.attachment.findFirst({ where: { id, userId: req.user!.id } });
  if (!att) throw notFound('Image');
  let data: Buffer;
  try {
    const [dek, sealed] = await Promise.all([getUserDek(req.user!.id), storage.get(att.storageKey)]);
    data = decryptAttachmentFile(att.storageKey, req.user!.id, dek, sealed);
  } catch {
    throw notFound('Image file');
  }
  res.setHeader('Content-Type', att.mimeType);
  res.setHeader('Content-Length', String(data.length));
  res.setHeader('Cache-Control', 'private, max-age=86400');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Disposition', 'inline');
  res.end(data);
}
