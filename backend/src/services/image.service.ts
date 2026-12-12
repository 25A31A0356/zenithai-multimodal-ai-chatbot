import crypto from 'node:crypto';
import sharp from 'sharp';
import { env } from '../config/env';
import { prisma } from '../config/prisma';
import { badRequest } from '../utils/errors';
import { storage } from './storage.service';

const ALLOWED = { jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp' } as const;
type Allowed = keyof typeof ALLOWED;
const EXT: Record<Allowed, string> = { jpeg: 'jpg', png: 'png', webp: 'webp' };

export interface ValidatedImage {
  buffer: Buffer;
  mimeType: string;
  format: Allowed;
  width: number;
  height: number;
  originalName: string;
}

/**
 * Validates an uploaded image by decoding its real content (the extension and the
 * browser-provided MIME type are not trusted). The image is re-encoded, which strips
 * EXIF/GPS metadata before it is stored or sent to the AI.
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
  const width = meta.autoOrient?.width ?? meta.width ?? 0;
  const height = meta.autoOrient?.height ?? meta.height ?? 0;
  if (!width || !height) throw badRequest(`"${name}" has no readable dimensions.`);
  const max = env.MAX_IMAGE_DIMENSION;
  if (width > max || height > max) {
    throw badRequest(`"${name}" is ${width}×${height}px. The maximum is ${max}×${max}px.`);
  }
  if (width < 8 || height < 8) throw badRequest(`"${name}" is too small (minimum 8×8px).`);

  const fmt = format as Allowed;
  let buffer: Buffer;
  try {
    // failOn 'error' makes truncated/corrupted pixel data fail here.
    const pipeline = sharp(file.buffer, { failOn: 'error' }).rotate();
    buffer =
      fmt === 'jpeg'
        ? await pipeline.jpeg({ quality: 90 }).toBuffer()
        : fmt === 'png'
          ? await pipeline.png().toBuffer()
          : await pipeline.webp({ quality: 90 }).toBuffer();
  } catch {
    throw badRequest(`"${name}" appears to be corrupted and could not be read.`);
  }
  return { buffer, mimeType: ALLOWED[fmt], format: fmt, width, height, originalName: name };
}

/** Validates all images first (so nothing is stored if one is bad), then stores them privately. */
export async function storeImages(userId: string, files: { buffer: Buffer; originalname: string }[]) {
  const validated: ValidatedImage[] = [];
  for (const f of files) validated.push(await validateImage(f));
  const created = [];
  for (const img of validated) {
    const key = `users/${userId}/images/${crypto.randomUUID()}.${EXT[img.format]}`;
    await storage.put(key, img.buffer, img.mimeType);
    created.push(
      await prisma.attachment.create({
        data: {
          userId,
          storageKey: key,
          mimeType: img.mimeType,
          sizeBytes: img.buffer.length,
          width: img.width,
          height: img.height,
          originalName: img.originalName,
        },
      }),
    );
  }
  return created;
}

/** Image as a data URL for the vision model, downscaled to keep requests small. */
export async function imageAsDataUrl(storageKey: string) {
  const original = await storage.get(storageKey);
  const jpeg = await sharp(original)
    .resize({ width: 2048, height: 2048, fit: 'inside', withoutEnlargement: true })
    .jpeg({ quality: 85 })
    .toBuffer();
  return `data:image/jpeg;base64,${jpeg.toString('base64')}`;
}
