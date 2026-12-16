import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test, { type TestContext } from 'node:test';
import { setImmediate as turn } from 'node:timers/promises';
import { demoCuration } from './demo-curation.ts';
import { openJournal } from './journal.ts';
import { demoFriend, demoTutor } from './practice.ts';
import { appendEvent, upsertTarget } from './record.ts';
import { seedCatalogue } from './test/queued.ts';

type Journal = ReturnType<typeof openJournal>;
type Backend = NonNullable<Parameters<typeof openJournal>[1]>;
const demo: Backend = {
  mode: 'demo', friend: async ctx => demoFriend(ctx), tutor: async ctx => demoTutor(ctx),
};
const start = (j: Journal) => j.act({ type: 'practice', id: randomUUID(), mode: 'Daily mix' });
async function idle(j: Journal) {
  for (let i = 0; i < 200 && j.busy(); i++) await turn();
  assert.ok(!j.busy(), 'background work finished');
}
function fixture(t: TestContext, backend: Backend) {
  const root = mkdtempSync(join(tmpdir(), 'journal-worker-'));
  const path = join(root, 'copy.sqlite');
  const j = openJournal(path, backend);
  const db = new DatabaseSync(path);
  t.after(() => { j.close(); db.close(); rmSync(root, { recursive: true }); });
  return { path, j, db };
}
function gate() {
  let resolve!: () => void;
  const promise = new Promise<void>(done => { resolve = done; });
  return { promise, resolve };
}
function material(db: DatabaseSync, n = 1) {
  for (let i = 0; i < n; i++)
    appendEvent(db, { kind: 'chat', surface: 'talk', text: '周末我要去散步。' + i, id: randomUUID(), at: new Date().toISOString() });
}
function writing(onGenerate: (count: number) => Promise<void> = async () => {}) {
  let count = 0;
  const tutor: Backend['tutor'] = async ctx => {
    if (ctx.trigger !== 'practice') return demoTutor(ctx);
    const n = ++count;
    await onGenerate(n);
    return { reply: '', action: { kind: 'practice', title: 'Weekend', detail: 'Plans',
      exercise: { kind: 'open', format: 'question', prompt: '你周末要做什么？ ' + n,
        choices: [], answer: '我想去散步。', accepted: [], explanation: 'Describe a plan.' } } };
  };
  return { tutor, count: () => count };
}

test('a journal has one comparison across handles, releases SQLite, and rejects a withdrawal during comparison', { timeout: 5000 }, async t => {
  const entered = gate();
  const release = gate();
  let calls = 0;
  const backend: Backend = { ...demo, async compare(input) {
    calls++;
    entered.resolve();
    await release.promise;
    return demoCuration(input);
  } };
  const { path, db, j } = fixture(t, backend);
  upsertTarget(db, { form: '修复', origin: 'noticed', at: new Date().toISOString() });
  await entered.promise;
  const other = openJournal(path, backend);
  t.after(() => other.close());
  try {
    await other.curate();
    assert.equal(calls, 1);
    appendEvent(db, { kind: 'admissionWithdrawn', id: randomUUID(), at: new Date().toISOString(), surface: 'practice',
      text: '', targets: ['修复'] });
  } finally { release.resolve(); }
  await idle(j);
  assert.equal(db.prepare('SELECT status FROM curation_preparations').get()?.status, 'invalidated');
  assert.equal(db.prepare('SELECT disposition FROM curation_decisions').get()?.disposition, 'selected');
  assert.equal((await start(j)).practice.done, true);
});

test('withdrawal through a queued exercise immediately retires a matching ready plan', async t => {
  const { db, j } = fixture(t, { ...demo, async tutor(ctx) {
    if (ctx.trigger !== 'practice') return demoTutor(ctx);
    return { reply: '', action: { kind: 'practice', title: 'Recover', detail: 'Data',
      exercise: { kind: 'recall', prompt: '修好这份文件。', choices: [], answer: '修复', accepted: [], explanation: 'Repair.' } } };
  } });
  upsertTarget(db, { form: '修复', origin: 'noticed', at: new Date().toISOString() });
  await idle(j);
  const status = () => db.prepare('SELECT status FROM curation_preparations').get()?.status;
  assert.equal(status(), 'ready');
  seedCatalogue(db);
  const card = (await start(j)).practice.card!;
  await j.act({ type: 'withdrawAdmission', id: randomUUID(), form: '修复', cardId: card.id });
  assert.equal(status(), 'invalidated');
});

test('a quiet interval starts after the last change, rollover and restart reuse valid cards, and session end compares', async t => {
  t.mock.timers.enable({ apis: ['Date', 'setInterval'], now: Date.parse('2026-12-12T14:00:00Z') });
  const minute = 60_000;
  const { tutor, count } = writing();
  const { db, path, j } = fixture(t, { ...demo, tutor });
  material(db);
  const triggers = () => db.prepare('SELECT trigger FROM curation_passes ORDER BY seq').all().map(r => r.trigger);
  await idle(j);
  assert.deepEqual(triggers(), ['restart']);
  const first = count();
  assert.ok(first);
  t.mock.timers.setTime(Date.now() + 24 * 60 * minute);
  t.mock.timers.tick(15_000);
  await idle(j);
  assert.equal(count(), first);
  assert.deepEqual(triggers(), ['restart']);
  const other = openJournal(path, { ...demo, tutor });
  await idle(other);
  other.close();
  assert.deepEqual(triggers(), ['restart']);
  material(db);
  t.mock.timers.tick(15_000);
  t.mock.timers.tick(9 * minute);
  material(db);
  t.mock.timers.tick(15_000);
  t.mock.timers.tick(9 * minute);
  await idle(j);
  assert.deepEqual(triggers(), ['restart']);
  t.mock.timers.tick(2 * minute);
  await idle(j);
  assert.deepEqual(triggers(), ['restart', 'quiet']);
  const firstCard = (await start(j)).practice.card!;
  await j.act({ type: 'answer', cardId: firstCard.id, id: randomUUID(), answer: '我想去散步。' });
  await j.act({ type: 'wrapPractice', id: randomUUID(), sessionId: j.get().practice.session!.id });
  await idle(j);
  assert.deepEqual(triggers(), ['restart', 'quiet', 'session end']);
});

test('a stalled top-up cannot block the next opening and a failed pass retains the last pool', { timeout: 6000 }, async t => {
  const entered = gate();
  const release = gate();
  const { tutor, count } = writing(async n => {
    if (n === 8) { entered.resolve(); await release.promise; }
  });
  let fail = false;
  const { j, db } = fixture(t, { ...demo, tutor, async compare(input) {
    if (fail) throw new Error('Provider unavailable');
    return demoCuration(input);
  } });
  material(db, 12);
  await idle(j);
  assert.equal(count(), 7);
  fail = true;
  await j.curate();
  assert.equal(db.prepare('SELECT failure FROM curation_passes ORDER BY seq DESC LIMIT 1').get()?.failure, 'Provider unavailable');
  const advance = async () => {
    const cardId = j.get().practice.card!.id;
    await j.act({ type: 'answer', cardId, id: randomUUID(), answer: '我想去散步。' });
    return (await j.act({ type: 'next', cardId, id: randomUUID() })).practice.card;
  };
  try {
    await start(j);
    for (let i = 0; i < 4; i++) assert.ok(await advance());
    await entered.promise;
    assert.ok(await advance(), 'a sixth card is delivered while generation is still held');
    assert.equal(count(), 8);
  } finally { release.resolve(); }
  await idle(j);
  assert.ok(count() > 8);
});

test('a selected unsupported introduction is an explicit preparation gap and never a refresh', async t => {
  const { j, db } = fixture(t, { ...demo, async compare(input) {
    const groups = await demoCuration(input);
    return groups.map(g => ({ ...g, introduction: 'revision' as const }));
  }, async tutor() { assert.fail('no generator for standalone revision'); } });
  material(db);
  await idle(j);
  const gaps = db.prepare('SELECT status,detail,card FROM curation_preparations').all();
  assert.ok(gaps.length);
  for (const row of gaps) {
    assert.equal(row.status, 'deferred');
    assert.match(String(row.detail), /revision/);
    assert.equal(row.card, null);
  }
  const result = await start(j);
  assert.ok(result.practice.done);
  assert.equal(result.practice.card, null);
});
