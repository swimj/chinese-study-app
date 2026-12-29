import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { fileURLToPath } from 'node:url';
import { test } from '@playwright/test';

// Journeys that change journal history each run against their own disposable fixture.
export const fixtureTest = test.extend({
  fixtureDeck: ['week', { option: true }],
  devNotes: [false, { option: true }],
  fixtureURL: async ({ fixtureServer }, use) => use(fixtureServer.url),
  fixtureSnapshot: async ({ fixtureServer }, use) => use(fixtureServer.snapshot),
  fixtureServer: async ({ fixtureDeck, devNotes }, use) => {
    const reservation = createServer().listen(0, '127.0.0.1');
    await once(reservation, 'listening');
    const { port } = reservation.address();
    await new Promise(resolve => reservation.close(resolve));

    const fixtureURL = 'http://127.0.0.1:' + port;
    const child = spawn(process.execPath, [fileURLToPath(new URL('./fixture.mjs', import.meta.url)), fixtureDeck], {
      env: { ...process.env, JOURNAL_OPEN_WRITING: ['open-writing', 'saved-expression'].includes(fixtureDeck) ? '1' : '0',
        JOURNAL_DEV_NOTES: devNotes ? '1' : '0', JOURNAL_DEMO: '1', JOURNAL_LANGUAGE_RELEASE: 'seed', JOURNAL_PORT: String(port) },
      cwd: fileURLToPath(new URL('../', import.meta.url)),
      stdio: ['ignore', 'pipe', 'inherit', 'ipc'],
    });
    const closed = once(child, 'close');
    let startup = '';
    child.stdout.setEncoding('utf8').on('data', chunk => { startup += chunk; });
    const listening = once(child, 'message');
    async function snapshot() {
      const result = once(child, 'message');
      child.send('snapshot');
      const [state] = await result;
      return state;
    }
    try {
      await Promise.race([listening, closed.then(([code]) => {
        throw new Error('Journal fixture exited before listening (' + code + '). ' + startup);
      })]);
      await use({ url: fixtureURL, snapshot });
    } finally {
      child.kill();
      await closed;
    }
  },
});
