import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './browser-tests',
  testMatch: '**/*-benchmark.spec.mjs',
  outputDir: '.local/benchmark-results',
  workers: 1,
  use: { channel: 'chrome', reducedMotion: 'reduce' },
});
