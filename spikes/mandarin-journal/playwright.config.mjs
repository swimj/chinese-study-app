import { defineConfig, devices } from '@playwright/test';

const baseURL = 'http://127.0.0.1:4485';
export default defineConfig({
  testDir: './browser-tests',
  testIgnore: '**/*-benchmark.spec.mjs',
  outputDir: '.local/browser-results',
  workers: 1,
  use: { baseURL, reducedMotion: 'reduce' },
  projects: [
    { name: 'chrome', grepInvert: /@phone-only\b/, use: { channel: 'chrome' } },
    { name: 'chrome-phone', grep: /@chrome-phone\b/, use: {
      channel: 'chrome', viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true,
    } },
    { name: 'webkit-phone', grep: /@webkit-phone\b/, use: { ...devices['iPhone 13'], browserName: 'webkit' } },
  ],
  webServer: {
    command: 'node browser-tests/fixture.mjs',
    env: { JOURNAL_PORT: '4485', JOURNAL_DEMO: '1', JOURNAL_LANGUAGE_RELEASE: 'seed' },
    url: baseURL,
  },
});
