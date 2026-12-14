import { aiConfigured, aiSettings, env } from './config/env';
import { prisma } from './config/prisma';
import { createApp } from './app';
import { startMaintenanceScheduler, stopMaintenanceScheduler } from './services/maintenance.service';

async function main() {
  try {
    await prisma.$queryRaw`SELECT 1`;
  } catch (e) {
    console.error('\n[db] Could not connect to PostgreSQL. Check DATABASE_URL in .env and that PostgreSQL is running.');
    console.error(`[db] ${(e as Error).message.split('\n').slice(-2).join(' ')}\n`);
    process.exit(1);
  }

  const app = createApp();
  startMaintenanceScheduler();
  const server = app.listen(env.PORT, () => {
    console.log(`\n✔ API running on http://localhost:${env.PORT}`);
    console.log(`  Frontend expected at ${env.FRONTEND_URL}`);
    console.log(`  Storage: ${env.STORAGE_DRIVER}`);
    if (aiConfigured()) {
      const ai = aiSettings();
      console.log(`  AI: ${ai.provider} (chat=${ai.chatModel}, transcribe=${ai.transcribeModel})\n`);
    } else {
      console.warn('  ⚠ AI is NOT configured: set OPENAI_API_KEY or GROQ_API_KEY in .env to enable answers, image questions and voice.\n');
    }
  });

  const shutdown = () => {
    stopMaintenanceScheduler();
    server.close(() => prisma.$disconnect().finally(() => process.exit(0)));
    setTimeout(() => process.exit(0), 5000).unref();
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

void main();
