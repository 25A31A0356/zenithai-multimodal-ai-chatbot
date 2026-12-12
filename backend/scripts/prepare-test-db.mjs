// Creates the test database (if needed) and applies all migrations to it.
// Used by `npm test`. Requires TEST_DATABASE_URL in .env and a DB user with CREATEDB.
import { execSync } from 'node:child_process';
import { PrismaClient } from '@prisma/client';

const testUrl = process.env.TEST_DATABASE_URL;
if (!testUrl) {
  console.error('TEST_DATABASE_URL is not set in .env');
  process.exit(1);
}
if (testUrl === process.env.DATABASE_URL) {
  console.error('TEST_DATABASE_URL must be different from DATABASE_URL (tests wipe their database).');
  process.exit(1);
}

const url = new URL(testUrl);
const dbName = url.pathname.replace(/^\//, '');
if (!/^[a-zA-Z0-9_]+$/.test(dbName)) {
  console.error('Unsupported test database name');
  process.exit(1);
}
const adminUrl = new URL(testUrl);
adminUrl.pathname = '/postgres';

const admin = new PrismaClient({ datasourceUrl: adminUrl.toString() });
try {
  const rows = await admin.$queryRaw`SELECT 1 FROM pg_database WHERE datname = ${dbName}`;
  if (rows.length === 0) {
    // Identifier validated above; CREATE DATABASE cannot be parameterised.
    await admin.$executeRawUnsafe(`CREATE DATABASE "${dbName}"`);
    console.log(`[test-db] created database ${dbName}`);
  }
} finally {
  await admin.$disconnect();
}

execSync('npx prisma migrate deploy', {
  stdio: 'inherit',
  env: { ...process.env, DATABASE_URL: testUrl },
});
