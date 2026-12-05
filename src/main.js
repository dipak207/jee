import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApi } from './api.js';
import { seedDemo } from './demo.js';
import { readStaffFile } from './staff-config.js';
import { openStore } from './store.js';

const dbPath = process.env.DB_PATH || 'data/jee-mock.sqlite';
const staffPath = process.env.STAFF_FILE || 'data/staff.json';
const staffEntries = readStaffFile(staffPath, true);
const staff = new Map(staffEntries.map((entry) => [entry.hash, entry]));
if (dbPath !== ':memory:') mkdirSync(dirname(dbPath), { recursive: true });
const store = openStore(dbPath);
if (process.argv.includes('--demo')) seedDemo(store);
const server = createApi({ store, staff, staticDir: fileURLToPath(new URL('../dist/', import.meta.url)) });
const port = Number(process.env.PORT || '3001');
server.listen(port, process.env.HOST || '127.0.0.1', () => {
  console.log(`JEE Main Mock Tests on http://127.0.0.1:${server.address().port}/`);
});
server.on('close', () => store.close());
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, () => server.close());
}
