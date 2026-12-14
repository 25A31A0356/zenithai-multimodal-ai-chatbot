// One-time backfill for upgrading existing plaintext chat rows and files
// to Brotli-compressed + AES-256-GCM encrypted storage between Migration 1 and Migration 2.
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { PrismaClient } from '@prisma/client';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(__dirname, '../../.env'), quiet: true });

const FLAG_RAW = 0x01;
const FLAG_BROTLI = 0x03;

function getMasterKey() {
  const raw = (process.env.CHAT_MASTER_KEY ?? '').trim();
  if (raw) {
    return /^[0-9a-f]{64}$/i.test(raw) ? Buffer.from(raw, 'hex') : Buffer.from(raw, 'base64');
  }
  const secret = process.env.SESSION_SECRET ?? '';
  if (secret.length < 16) throw new Error('SESSION_SECRET or CHAT_MASTER_KEY must be configured in .env');
  return Buffer.from(
    crypto.hkdfSync('sha256', secret, 'zenith-ai-chat-master-salt-v1', 'envelope-master-key-v1', 32),
  );
}

function seal(plain, key, aad, compress = true) {
  let flag = FLAG_RAW;
  let body = plain;
  if (compress && plain.length > 0) {
    const comp = zlib.brotliCompressSync(plain, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 5 } });
    if (comp.length < plain.length) {
      flag = FLAG_BROTLI;
      body = comp;
    }
  }
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from(aad, 'utf8'));
  const ct = Buffer.concat([cipher.update(body), cipher.final()]);
  return Buffer.concat([Buffer.from([flag]), iv, cipher.getAuthTag(), ct]);
}

function open(sealed, key, aad) {
  const buf = Buffer.from(sealed);
  const flag = buf[0];
  const iv = buf.subarray(1, 13);
  const tag = buf.subarray(13, 29);
  const ct = buf.subarray(29);
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAAD(Buffer.from(aad, 'utf8'));
  decipher.setAuthTag(tag);
  const out = Buffer.concat([decipher.update(ct), decipher.final()]);
  return flag === FLAG_BROTLI ? zlib.brotliDecompressSync(out) : out;
}

const masterKey = getMasterKey();
const prisma = new PrismaClient();
const storageRoot = path.resolve(__dirname, '..', process.env.LOCAL_STORAGE_DIR || './storage');

try {
  const users = await prisma.$queryRawUnsafe('SELECT id, "encryptedDek" FROM users');
  const deks = new Map();
  for (const u of users) {
    if (u.encryptedDek) {
      deks.set(u.id, open(u.encryptedDek, masterKey, `user:${u.id}:dek`));
    } else {
      const dek = crypto.randomBytes(32);
      const wrapped = seal(dek, masterKey, `user:${u.id}:dek`, false);
      await prisma.$executeRawUnsafe('UPDATE users SET "encryptedDek" = $1 WHERE id = $2::uuid', wrapped, u.id);
      deks.set(u.id, dek);
    }
  }

  const convs = await prisma.$queryRawUnsafe('SELECT id, "userId", title, "titleEncrypted" FROM conversations');
  for (const c of convs) {
    if (!c.titleEncrypted) {
      const dek = deks.get(c.userId);
      const enc = seal(Buffer.from(c.title ?? 'New chat', 'utf8'), dek, `conv:${c.id}:user:${c.userId}:title`, true);
      await prisma.$executeRawUnsafe('UPDATE conversations SET "titleEncrypted" = $1 WHERE id = $2::uuid', enc, c.id);
    }
  }

  const msgs = await prisma.$queryRawUnsafe(`
    SELECT m.id, m."conversationId", c."userId", m.content, m."errorMessage", m."contentEncrypted", m."errorEncrypted"
    FROM messages m JOIN conversations c ON c.id = m."conversationId"
  `);
  for (const m of msgs) {
    const dek = deks.get(m.userId);
    if (!m.contentEncrypted) {
      const encContent = seal(Buffer.from(m.content ?? '', 'utf8'), dek, `msg:${m.id}:conv:${m.conversationId}:content`, true);
      const encErr =
        m.errorMessage != null ? seal(Buffer.from(m.errorMessage, 'utf8'), dek, `msg:${m.id}:conv:${m.conversationId}:error`, true) : null;
      await prisma.$executeRawUnsafe(
        'UPDATE messages SET "contentEncrypted" = $1, "errorEncrypted" = $2 WHERE id = $3::uuid',
        encContent,
        encErr,
        m.id,
      );
    }
  }

  const atts = await prisma.$queryRawUnsafe('SELECT id, "userId", "storageKey", "originalName", "originalNameEncrypted" FROM attachments');
  for (const a of atts) {
    const dek = deks.get(a.userId);
    if (!a.originalNameEncrypted) {
      const encName = seal(Buffer.from(a.originalName ?? 'image', 'utf8'), dek, `att:${a.id}:user:${a.userId}:name`, true);
      await prisma.$executeRawUnsafe('UPDATE attachments SET "originalNameEncrypted" = $1 WHERE id = $2::uuid', encName, a.id);
    }
    if ((process.env.STORAGE_DRIVER || 'local') === 'local') {
      const filePath = path.resolve(storageRoot, a.storageKey);
      try {
        const raw = await fs.readFile(filePath);
        let alreadyEncrypted = false;
        try {
          open(raw, dek, `att:${a.id}:user:${a.userId}:file`);
          alreadyEncrypted = true;
        } catch {
          alreadyEncrypted = false;
        }
        if (!alreadyEncrypted) {
          const encFile = seal(raw, dek, `att:${a.id}:user:${a.userId}:file`, false);
          await fs.writeFile(filePath, encFile, { mode: 0o600 });
        }
      } catch (e) {
        console.warn(`[backfill] skipped file ${a.storageKey}:`, e.message);
      }
    }
  }

  const fbs = await prisma.$queryRawUnsafe('SELECT id, "userId", comment, "commentEncrypted" FROM message_feedback');
  for (const fb of fbs) {
    if (fb.comment != null && !fb.commentEncrypted) {
      const dek = deks.get(fb.userId);
      const encComment = seal(Buffer.from(fb.comment, 'utf8'), dek, `fb:${fb.id}:user:${fb.userId}:comment`, true);
      await prisma.$executeRawUnsafe('UPDATE message_feedback SET "commentEncrypted" = $1 WHERE id = $2::uuid', encComment, fb.id);
    }
  }

  console.log(
    `[backfill] encrypted ${users.length} user(s), ${convs.length} conversation(s), ${msgs.length} message(s), ${atts.length} attachment(s), ${fbs.length} feedback row(s).`,
  );
} finally {
  await prisma.$disconnect();
}
