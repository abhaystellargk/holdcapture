import { defineConfig, devices } from '@playwright/test';

// e2e against the BUILT explorer (vite build + vite preview). Reads live Stellar testnet data.
// E2E_URL=https://.../ runs the same tests against a published copy instead.
export default defineConfig({
  testDir: './e2e',
  timeout: 180_000,
  expect: { timeout: 60_000 },
  fullyParallel: true,
  workers: 3,
  reporter: [['list']],
  use: { baseURL: process.env.E2E_URL || 'http://127.0.0.1:4173/', trace: 'off' },
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'] } },
    { name: 'firefox', use: { ...devices['Desktop Firefox'] } },
    { name: 'webkit', use: { ...devices['Desktop Safari'] } },
  ],
  webServer: process.env.E2E_URL ? undefined : { command: 'npm run build && npm run preview -- --host 127.0.0.1', url: 'http://127.0.0.1:4173', reuseExistingServer: false, timeout: 120_000 },
});
