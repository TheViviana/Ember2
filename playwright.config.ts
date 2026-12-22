import { defineConfig, devices } from '@playwright/test';

const PORT = 5199;
const BASE_URL = `http://127.0.0.1:${PORT}`;

export default defineConfig({
  testDir: './tests/e2e',
  testMatch: '**/*.spec.ts',
  fullyParallel: false,
  workers: 1,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: BASE_URL,
    headless: true,
    trace: 'retain-on-failure',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: {
    command: `node scripts/copy-pdfjs-assets.mjs && pnpm exec vite --host 127.0.0.1 --port ${PORT} --strictPort`,
    url: `${BASE_URL}/tests/e2e/reader-harness.html`,
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
  },
});