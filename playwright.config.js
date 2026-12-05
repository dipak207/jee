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
    env: {
      PORT: '4381',
      DB_PATH: ':memory:',
      DATABASE_URL: process.env.TEST_DATABASE_URL || '',
      REQUIRE_DATABASE_URL: 'false',
      PUBLISHER_TOKEN: '',
      PUBLISHER_TOKEN_SHA256: '',
      STAFF_FILE: 'e2e/fixtures/staff.json'
    }
  }
});
