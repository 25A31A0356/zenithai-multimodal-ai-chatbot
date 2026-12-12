import fs from 'node:fs/promises';
import path from 'node:path';
import { DeleteObjectsCommand, GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { env } from '../config/env';

/**
 * Private file storage. Files are never public: they're streamed to their owner
 * through GET /api/attachments/:id after an ownership check.
 *  - local: a folder on disk outside any static/public directory (development)
 *  - s3:    a private S3 bucket (production)
 */
export interface StorageDriver {
  put(key: string, data: Buffer, contentType: string): Promise<void>;
  get(key: string): Promise<Buffer>;
  removeMany(keys: string[]): Promise<void>;
}

const SAFE_KEY = /^[a-zA-Z0-9/_.-]+$/;
const assertKey = (key: string) => {
  if (!SAFE_KEY.test(key) || key.includes('..')) throw new Error('Unsafe storage key');
};

class LocalStorage implements StorageDriver {
  private root = path.resolve(path.join(__dirname, '../..'), env.LOCAL_STORAGE_DIR);
  private file(key: string) {
    assertKey(key);
    const full = path.resolve(this.root, key);
    if (!full.startsWith(this.root + path.sep)) throw new Error('Unsafe storage key');
    return full;
  }
  async put(key: string, data: Buffer) {
    const f = this.file(key);
    await fs.mkdir(path.dirname(f), { recursive: true });
    await fs.writeFile(f, data, { mode: 0o600 });
  }
  async get(key: string) {
    return fs.readFile(this.file(key));
  }
  async removeMany(keys: string[]) {
    await Promise.all(keys.map((k) => fs.rm(this.file(k), { force: true })));
  }
}

class S3Storage implements StorageDriver {
  private client = new S3Client({ region: env.S3_REGION });
  async put(key: string, data: Buffer, contentType: string) {
    assertKey(key);
    await this.client.send(
      new PutObjectCommand({ Bucket: env.S3_BUCKET, Key: key, Body: data, ContentType: contentType, ServerSideEncryption: 'AES256' }),
    );
  }
  async get(key: string) {
    assertKey(key);
    const out = await this.client.send(new GetObjectCommand({ Bucket: env.S3_BUCKET, Key: key }));
    return Buffer.from(await out.Body!.transformToByteArray());
  }
  async removeMany(keys: string[]) {
    for (let i = 0; i < keys.length; i += 1000) {
      const batch = keys.slice(i, i + 1000);
      if (!batch.length) continue;
      await this.client.send(
        new DeleteObjectsCommand({ Bucket: env.S3_BUCKET, Delete: { Objects: batch.map((Key) => ({ Key })) } }),
      );
    }
  }
}

export const storage: StorageDriver = env.STORAGE_DRIVER === 's3' ? new S3Storage() : new LocalStorage();
