import './env';
import { afterAll, beforeEach } from 'vitest';
import { prisma } from '../src/config/prisma';
import { __setAIProviderForTests } from '../src/services/ai.service';
import { clearDekCache } from '../src/services/vault.service';

beforeEach(async () => {
  __setAIProviderForTests(null);
  clearDekCache();
  // Users cascade to everything else.
  await prisma.user.deleteMany();
});

afterAll(async () => {
  await prisma.$disconnect();
});
