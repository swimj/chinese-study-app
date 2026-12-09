import { defineConfig, devices } from '@playwright/test';

const baseURL = 'http://127.0.0.1:4485';
export default defineConfig({
  testDir: './browser-tests',
  outputDir: '.local/browser-results',
  workers: 1,
  use: { baseURL, reducedMotion: 'reduce' },
  projects: [
    { name: 'chrome', use: { channel: 'chrome' } },
    { name: 'firefox', use: { browserName: 'firefox' } },
    { name: 'webkit-phone', use: { ...devices['iPhone 13'], browserName: 'webkit' } },
  ],
  webServer: {
    command: 'node browser-tests/fixture.mjs',
    env: { JOURNAL_PORT: '4485', JOURNAL_DEMO: '1', JOURNAL_LANGUAGE_RELEASE: 'seed' },
    url: baseURL,
  },
});
