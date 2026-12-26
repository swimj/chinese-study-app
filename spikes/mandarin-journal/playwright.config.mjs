import { defineConfig, devices } from '@playwright/test';

// Playwright reloads this config in each worker. Relative page and API requests
// must reach the same disposable journal, never another worker's writes.
const servers = [4485, 4486].map(port => ({
  command: 'node browser-tests/fixture.mjs',
  env: { JOURNAL_PORT: String(port), JOURNAL_DEMO: '1', JOURNAL_LANGUAGE_RELEASE: 'seed' },
  url: 'http://127.0.0.1:' + port,
}));
const slot = process.env.TEST_PARALLEL_INDEX ?? 0;
if (!servers[slot]) throw new Error('Each parallel worker needs its own Journal fixture server.');
const baseURL = servers[slot].url;

export default defineConfig({
  testDir: './browser-tests',
  testIgnore: '**/*-benchmark.spec.mjs',
  outputDir: '.local/browser-results',
  workers: servers.length,
  use: { baseURL, reducedMotion: 'reduce' },
  projects: [
    { name: 'chrome', grepInvert: /@phone-only\b/, use: { channel: 'chrome' } },
    { name: 'chrome-phone', grep: /@chrome-phone\b/, use: {
      channel: 'chrome', viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true,
    } },
    {
      name: 'webkit-phone',
      grep: [
        /@webkit-phone\b/,
        // #908 is on main but absent from the stack base. Opt in just its touch selection journey.
        /practice-cloze\.spec\.mjs keep a phrase or ask about it without leaving a draft, then revisit the saved answer$/,
      ],
      use: { ...devices['iPhone 13'], browserName: 'webkit' },
    },
  ],
  webServer: servers,
});
