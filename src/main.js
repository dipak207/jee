import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApi } from './api.js';
import { tokenHash } from './access.js';
import { seedDemo } from './demo.js';
import { readStaffFile } from './staff-config.js';
import { openPostgresStore } from './postgres-store.js';
import { openStore } from './store.js';

const dbPath = process.env.DB_PATH || 'data/jee-mock.sqlite';
const staffPath = process.env.STAFF_FILE || 'data/staff.json';
const staffEntries = readStaffFile(staffPath, true);
const publisherToken = process.env.PUBLISHER_TOKEN;
if (publisherToken && !/^[A-Za-z0-9_-]{43}$/.test(publisherToken)) {
  throw new Error('Set PUBLISHER_TOKEN to a 43-character base64url token.');
}
const publisherHash = process.env.PUBLISHER_TOKEN_SHA256 || (publisherToken && tokenHash(publisherToken));
if (publisherHash) {
  if (!/^[0-9a-f]{64}$/.test(publisherHash)
    || staffEntries.some((entry) => entry.hash === publisherHash || entry.id === 'hosted-publisher')) {
    throw new Error('Set PUBLISHER_TOKEN_SHA256 to a unique lowercase SHA-256 hash.');
  }
  staffEntries.push({ id: 'hosted-publisher', hash: publisherHash, roles: ['publisher'], subjects: [] });
}
const staff = new Map(staffEntries.map((entry) => [entry.hash, entry]));
const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl && process.env.REQUIRE_DATABASE_URL === 'true') {
  throw new Error('Set DATABASE_URL before starting the hosted app.');
}
const store = databaseUrl ? await openPostgresStore(databaseUrl).catch((error) => {
  throw new Error(`PostgreSQL startup failed (${error.code || error.name}). Check DATABASE_URL and database availability.`);
}) : openLocalStore();
if (process.argv.includes('--demo')) await seedDemo(store);

function openLocalStore() {
  if (dbPath !== ':memory:') mkdirSync(dirname(dbPath), { recursive: true });
  return openStore(dbPath);
}
const server = createApi({ store, staff, staticDir: fileURLToPath(new URL('../dist/', import.meta.url)) });
const port = Number(process.env.PORT || '3001');
server.listen(port, process.env.HOST || '127.0.0.1', () => {
  console.log(`JEE Main Mock Tests on http://127.0.0.1:${server.address().port}/`);
});
server.on('close', () => store.close());
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, () => server.close());
}
