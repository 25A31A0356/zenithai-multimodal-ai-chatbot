import crypto from 'node:crypto';
import zlib from 'node:zlib';
import { env } from '../config/env';

const FLAG_RAW = 0x01;
const FLAG_BROTLI = 0x03;
const IV_LEN = 12;
const TAG_LEN = 16;

export const randomToken = (bytes = 32) => crypto.randomBytes(bytes).toString('base64url');

export const sha256 = (value: string | Buffer) => crypto.createHash('sha256').update(value).digest('hex');

export const hmac = (value: string) => crypto.createHmac('sha256', env.SESSION_SECRET).update(value).digest('base64url');

export const safeEqual = (a: string, b: string) => {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  return ab.length === bb.length && crypto.timingSafeEqual(ab, bb);
};

/**
 * Compresses (optional, Brotli) then encrypts bytes with AES-256-GCM + AAD.
 * Binary layout: [1B flags (0x01 raw | 0x03 brotli)] [12B IV] [16B GCM auth tag] [ciphertext].
 * Only stores compressed bytes when Brotli actually shrinks the payload.
 */
export function sealBuffer(plain: Buffer, key: Buffer, aad: Buffer, compress = true): Buffer<ArrayBuffer> {
  let flag = FLAG_RAW;
  let body = plain;
  if (compress && plain.length > 0) {
    const compressed = zlib.brotliCompressSync(plain, {
      params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 5 },
    });
    if (compressed.length < plain.length) {
      flag = FLAG_BROTLI;
      body = compressed;
    }
  }
  const iv = crypto.randomBytes(IV_LEN);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(aad);
  const c1 = cipher.update(body);
  const c2 = cipher.final();
  const tag = cipher.getAuthTag();

  const out = Buffer.allocUnsafe(1 + IV_LEN + TAG_LEN + c1.length + c2.length);
  out[0] = flag;
  iv.copy(out, 1);
  tag.copy(out, 1 + IV_LEN);
  c1.copy(out, 1 + IV_LEN + TAG_LEN);
  c2.copy(out, 1 + IV_LEN + TAG_LEN + c1.length);
  return out;
}

/** Authenticates (AES-256-GCM + AAD), decrypts, and decompresses a sealed buffer. */
export function openBuffer(sealed: Uint8Array, key: Buffer, aad: Buffer): Buffer {
  const buf = Buffer.isBuffer(sealed) ? sealed : Buffer.from(sealed);
  if (buf.length < 1 + IV_LEN + TAG_LEN) {
    throw new Error('Corrupted encrypted payload (too short)');
  }
  const flag = buf[0];
  if (flag !== FLAG_RAW && flag !== FLAG_BROTLI) {
    throw new Error(`Unsupported encrypted payload version/flags: ${flag}`);
  }
  const iv = buf.subarray(1, 1 + IV_LEN);
  const tag = buf.subarray(1 + IV_LEN, 1 + IV_LEN + TAG_LEN);
  const ciphertext = buf.subarray(1 + IV_LEN + TAG_LEN);

  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAAD(aad);
  decipher.setAuthTag(tag);
  const body = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  return flag === FLAG_BROTLI ? zlib.brotliDecompressSync(body) : body;
}

export function sealText(text: string, key: Buffer, aad: Buffer): Buffer<ArrayBuffer> {
  return sealBuffer(Buffer.from(text, 'utf8'), key, aad, true);
}

export function openText(sealed: Uint8Array, key: Buffer, aad: Buffer): string {
  return openBuffer(sealed, key, aad).toString('utf8');
}
