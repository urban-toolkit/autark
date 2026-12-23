import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './test/playwright',
  outputDir: '../.cache/ui-browser',
  snapshotPathTemplate: '{testDir}/screenshots/{arg}{ext}',
  forbidOnly: true,
  workers: 3,
  reporter: 'list',
  use: {
    baseURL: 'http://127.0.0.1:4179',
    viewport: { width: 1100, height: 840 },
    locale: 'en-US',
    timezoneId: 'UTC',
    reducedMotion: 'reduce',
    trace: 'retain-on-failure',
  },
  webServer: {
    command: 'vite --config test/playwright/vite.config.ts --host 127.0.0.1 --port 4179 --strictPort',
    url: 'http://127.0.0.1:4179/test/playwright/',
  },
  projects: [
    { name: 'chromium', use: { browserName: 'chromium' }, testIgnore: process.platform === 'darwin' ? [] : /visual\.spec\.ts/ },
    { name: 'firefox', testIgnore: /visual\.spec\.ts/, use: { browserName: 'firefox' } },
    { name: 'webkit', testIgnore: /visual\.spec\.ts/, use: { browserName: 'webkit' } },
  ],
});
