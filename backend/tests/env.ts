// Loaded first by setup.ts: configures the test environment before app modules read it.
import os from 'node:os';
import path from 'node:path';
import dotenv from 'dotenv';

// Must run before any app module reads the environment.
dotenv.config({ path: path.resolve(__dirname, '../../.env'), quiet: true });
if (!process.env.TEST_DATABASE_URL || process.env.TEST_DATABASE_URL === process.env.DATABASE_URL) {
  throw new Error('Set TEST_DATABASE_URL in .env to a separate database (tests wipe it).');
}
process.env.NODE_ENV = 'test';
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
process.env.OPENAI_API_KEY = ''; // tests never call a real AI API
process.env.GROQ_API_KEY = '';
process.env.AI_PROVIDER = 'auto';
process.env.RATE_LIMIT_DISABLED = 'true';
process.env.STORAGE_DRIVER = 'local';
process.env.LOCAL_STORAGE_DIR = path.join(os.tmpdir(), `chatbot-test-storage-${process.pid}`);
process.env.SESSION_SECRET ||= 'test-secret-test-secret-test-secret';
process.env.CHAT_MASTER_KEY ||= '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';

