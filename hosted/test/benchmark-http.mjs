// Real loopback HTTP through src/server/server.ts and through the packaged web + worker.
// Seed PostgreSQL from the exact same rows before opening either application.
import test from 'node:test';
import { journal } from '../../scenarios/setup/journal.mjs';
import { hostedJournal } from '../../scenarios/setup/hosted.mjs';
import { bind, transaction } from '../storage/transaction.ts';
import { insertSource } from '../import/translate.ts';
import { largeJournal } from './benchmark.ts';

test('measure warm learner requests with the same large journal', async t => {
  const instant = new Date().toISOString();
  let source;
  const sqlite = await journal(t, {}, instant, {
    models: 'off', async load(file) {
      source = await largeJournal(file);
      source.sqlite.close();
    },
  });
  const { rows, state, lookups } = source;
  const postgres = await hostedJournal(t, {}, instant, {
    zone: state.settings.timeZone, models: 'off',
    load: (pool, id) => transaction(pool, async db => {
      await bind(db, id);
      await db.query('select journal.lock_import()');
      await insertSource(db, id, rows, { attachments: new Map(), devNotes: new Map(), lookups });
      await db.query('update journal.settings set initialized=true');
    }),
  });
  for (const app of [sqlite, postgres]) {
    const timings = {};
    for (const [name, work] of Object.entries({
      state: app.state, practice: app.practice,
      save: () => app.act({ type: 'capture', captureKind: 'phrase', text: '合影', captureIntent: 'keep' }),
    })) {
      const samples = [];
      for (let i = 0; i < 6; i++) {
        const start = performance.now();
        await work();
        if (i) samples.push(performance.now() - start);
      }
      timings[name] = Math.round(samples.sort((a,b) => a-b)[2] * 10) / 10;
    }
    console.log(app === sqlite ? 'SQLite HTTP' : 'PostgreSQL HTTP', timings);
  }
});
