import { defineConfig } from '@playwright/test';

const host = 'http://127.0.0.1:4381';

export default defineConfig({
  testDir: './e2e',
  workers: 1,
  use: {
    baseURL: host,
    launchOptions: process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : undefined
  },
  webServer: {
    command: 'node src/main.js --demo',
    url: `${host}/api/health`,
    env: { PORT: '4381', DB_PATH: ':memory:', STAFF_FILE: 'e2e/fixtures/staff.json' }
  }
});
