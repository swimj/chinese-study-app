// Disposable cluster only. Compare the same rule calls, including JSON
// serialization and saving changed rows, without HTTP or provider latency.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { buildFixture } from '../../src/tools/fixture.ts';
import { createActivity } from '../../src/activity/activity.ts';
import { openJournal, type State } from '../../src/journal.ts';
import { collectCuration } from '../../src/practice/curation-pool.ts';
import { curationView } from '../../src/practice/curation-view.ts';
import { demoCuration } from '../../src/tools/demo-curation.ts';
import { readerLedger } from '../../src/reading/reader-ledger.ts';
import { readTables } from '../source/tables.ts';
import { provision } from '../storage/admin.ts';
import { queue, scoped } from '../storage/transaction.ts';
import { insertSource } from '../import/translate.ts';
import { detach, hydrate } from '../storage/records.ts';
import { database } from './database.ts';

if (import.meta.main) await compareRules();

async function compareRules() {
  const dir = mkdtempSync(join(tmpdir(), 'large-journal-'));
  const file = join(dir, 'synthetic.sqlite');
  let cleanup: () => Promise<void>;
  const pools = await database({ after(f) { cleanup = async () => { await f(); }; } });
  const owner = crypto.randomUUID();
  try {
    const { sqlite, rows, state, lookups } = await largeJournal(file);
    console.log({ bytes: Buffer.byteLength(JSON.stringify(rows)), attempts: rows.practice_attempts.length,
      events: rows.events.length, saved: state.saved.length, turns: state.threads.flatMap(t => t.turns).length });
    await provision(pools.migrator, owner, state.settings.timeZone!);
    const [scope] = await queue(pools.worker);
    await scoped(pools.worker, scope, async client => {
      await insertSource(client, owner, rows, { attachments: new Map(), devNotes: new Map(), lookups,
        catalog: undefined, previousCatalog: undefined, historicalSenses: [] });
      await client.query('update journal.settings set initialized=true');
    });
    const start = performance.now();
    const workspace = await scoped(pools.worker, scope, client => hydrate(client, owner, state.settings.timeZone!, true, {workingSet:true}));
    console.log('cold load (ms)', Math.round(performance.now() - start));
    for (const storage of [file, workspace]) {
      const db = typeof storage === 'string' ? sqlite : storage.db;
      const journal = openJournal(storage, undefined, createActivity(db));
      const publish = async () => {
        const batch = typeof storage !== 'string' && detach(storage);
        if (batch) await scoped(pools.worker, scope, batch);
      };
      await journal.curate();
      await publish();
      const timings: Record<string, number> = {};
      for (const [name, work] of Object.entries({
        state: () => journal.get(),
        practice: () => journal.getPractice(),
        save: () => journal.act({ id: crypto.randomUUID(), type: 'capture', captureKind: 'phrase', text: '合影', captureIntent: 'keep' }),
        selection: () => demoCuration(curationView(collectCuration(db, storage, new Date()).input)),
        curate: () => journal.curate(),
      })) {
        const samples = [];
        for (let i = 0; i < 6; i++) {
          const start = performance.now();
          JSON.stringify(await work());
          await publish();
          if (i) samples.push(performance.now() - start);
        }
        timings[name] = Math.round(samples.sort((a,b) => a-b)[2] * 10) / 10;
      }
      console.log(typeof storage === 'string' ? 'SQLite' : 'PostgreSQL', timings);
      journal.close();
      db.close();
    }
  } finally {
    await cleanup!();
    rmSync(dir, { recursive: true, force: true });
  }
}

export async function largeJournal(file: string) {
  await buildFixture(file);
  const sqlite = new DatabaseSync(file);
  createActivity(sqlite);
  const state: State = JSON.parse(String(sqlite.prepare('select body from journal').get()!.body));
  state.settings = { timeZone: 'America/New_York' };
  const attempt = JSON.parse(String(sqlite.prepare('select body from practice_attempts limit 1').get()!.body));
  const save = sqlite.prepare('insert into practice_attempts(id,body) values (?,?)');
  const event = sqlite.prepare(`insert into events(id,at,kind,surface,ref,text,context_json,targets_json)
    select ?,at,kind,surface,?,text,context_json,targets_json from events where id=?`);
  sqlite.exec('begin');
  for (let i = 0; i < 5000; i++) {
    const id = crypto.randomUUID(), card = { ...attempt.card, id: crypto.randomUUID() };
    save.run(id, JSON.stringify({ ...attempt, id, card }));
    if (!event.run(id, card.id, attempt.id).changes) throw new Error('Missing sample event');
    if (i < 1000) state.saved.push({ ...state.saved[0], id, title: '练习' + i });
    if (i < 4000) state.threads[0].turns.push({ ...state.threads[0].turns[i % 2], id });
  }
  sqlite.prepare('update journal set body=?').run(JSON.stringify(state));
  sqlite.exec('commit');
  const rows = readTables(sqlite);
  const lookups = new Map([...readerLedger(file).rows()].map(row => [row.id, row]));
  return { sqlite, rows, state, lookups };
}
