import crypto from 'node:crypto';
import sharp from 'sharp';
import { env } from '../config/env';
import { prisma } from '../config/prisma';
import { sha256 } from '../utils/crypto';
import { badRequest } from '../utils/errors';
import { storage } from './storage.service';
import { decryptAttachmentFile, encryptAttachmentFile, encryptAttachmentName, getUserDek } from './vault.service';

const ALLOWED = { jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp' } as const;
type Allowed = keyof typeof ALLOWED;

export interface ValidatedImage {
  buffer: Buffer;
  mimeType: string;
  format: 'webp';
  width: number;
  height: number;
  originalName: string;
}

/**
 * Validates an uploaded image by decoding its real content (the extension and the
 * browser-provided MIME type are not trusted). Normalizes and downscales to WebP
 * (stripping EXIF/GPS metadata) for compact storage.
 */
export async function validateImage(file: { buffer: Buffer; originalname: string }): Promise<ValidatedImage> {
  const name = (file.originalname || 'image').slice(0, 255);
  if (!file.buffer?.length) throw badRequest(`"${name}" is empty.`);
  let meta: sharp.Metadata;
  try {
    meta = await sharp(file.buffer, { limitInputPixels: 268_402_689 }).metadata();
  } catch {
    throw badRequest(`"${name}" is not a valid image or is corrupted. Use JPG, PNG or WEBP.`);
  }
  const format = meta.format as string | undefined;
  if (!format || !(format in ALLOWED)) {
    throw badRequest(`"${name}" is a ${format ? format.toUpperCase() : 'unknown'} file. Only JPG, JPEG, PNG and WEBP images are supported.`);
  }
  if ((meta.pages ?? 1) > 1) throw badRequest(`"${name}" is animated. Please upload a still image.`);
  const origW = meta.autoOrient?.width ?? meta.width ?? 0;
  const origH = meta.autoOrient?.height ?? meta.height ?? 0;
  if (!origW || !origH) throw badRequest(`"${name}" has no readable dimensions.`);
  const max = env.MAX_IMAGE_DIMENSION;
  if (origW > max || origH > max) {
    throw badRequest(`"${name}" is ${origW}×${origH}px. The maximum is ${max}×${max}px.`);
  }
  if (origW < 8 || origH < 8) throw badRequest(`"${name}" is too small (minimum 8×8px).`);

  let buffer: Buffer;
  let width = origW;
  let height = origH;
  try {
    // failOn 'error' makes truncated/corrupted pixel data fail here.
    buffer = await sharp(file.buffer, { failOn: 'error' })
      .rotate()
      .resize({
        width: env.IMAGE_MAX_STORED_PX,
        height: env.IMAGE_MAX_STORED_PX,
        fit: 'inside',
        withoutEnlargement: true,
      })
      .webp({ quality: env.IMAGE_WEBP_QUALITY })
      .toBuffer();
    const outMeta = await sharp(buffer).metadata();
    width = outMeta.width ?? origW;
    height = outMeta.height ?? origH;
  } catch {
    throw badRequest(`"${name}" appears to be corrupted and could not be read.`);
  }
  return { buffer, mimeType: 'image/webp', format: 'webp', width, height, originalName: name };
}

/** Validates all images, deduplicates identical blobs per user, encrypts, and stores them privately. */
export async function storeImages(userId: string, files: { buffer: Buffer; originalname: string }[]) {
  const validated: ValidatedImage[] = [];
  for (const f of files) validated.push(await validateImage(f));
  const dek = await getUserDek(userId);
  const created = [];
  const batchKeys = new Map<string, string>();

  for (const img of validated) {
    const id = crypto.randomUUID();
    const contentHash = sha256(img.buffer);
    let key = batchKeys.get(contentHash);
    if (!key) {
      const existing = await prisma.attachment.findFirst({
        where: { userId, contentHash },
        select: { storageKey: true },
      });
      if (existing) {
        key = existing.storageKey;
      } else {
        key = `users/${userId}/images/${crypto.randomUUID()}.webp`;
        const sealed = encryptAttachmentFile(key, userId, dek, img.buffer);
        await storage.put(key, sealed, 'application/octet-stream');
      }
      batchKeys.set(contentHash, key);
    }

    created.push(
      await prisma.attachment.create({
        data: {
          id,
          userId,
          storageKey: key,
          contentHash,
          mimeType: img.mimeType,
          sizeBytes: img.buffer.length,
          width: img.width,
          height: img.height,
          originalNameEncrypted: encryptAttachmentName(id, userId, dek, img.originalName),
        },
      }),
    );
  }
  return created;
}

/** Removes attachment blobs only when no remaining DB rows still reference their storageKey. */
export async function removeUnreferencedAttachmentKeys(candidateKeys: string[]) {
  const unique = [...new Set(candidateKeys.filter(Boolean))];
  if (!unique.length) return;
  const stillReferenced = await prisma.attachment.findMany({
    where: { storageKey: { in: unique } },
    select: { storageKey: true },
  });
  const keep = new Set(stillReferenced.map((a) => a.storageKey));
  const toDelete = unique.filter((k) => !keep.has(k));
  if (toDelete.length) {
    await storage.removeMany(toDelete).catch((e) => console.error('[storage] cleanup failed', e));
  }
}

/** Image buffer as a JPEG data URL for the vision model. */
export async function bufferAsVisionDataUrl(buf: Buffer, maxDim = 2048, quality = 85) {
  const jpeg = await sharp(buf)
    .resize({ width: maxDim, height: maxDim, fit: 'inside', withoutEnlargement: true })
    .jpeg({ quality })
    .toBuffer();
  return `data:image/jpeg;base64,${jpeg.toString('base64')}`;
}

/** Stored encrypted image as a data URL for the vision model, downscaled to keep requests small. */
export async function imageAsDataUrl(att: { userId: string; storageKey: string }) {
  const [dek, sealed] = await Promise.all([getUserDek(att.userId), storage.get(att.storageKey)]);
  const original = decryptAttachmentFile(att.storageKey, att.userId, dek, sealed);
  return bufferAsVisionDataUrl(original);
}
