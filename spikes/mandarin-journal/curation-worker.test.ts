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
import { catalogue, demoFriend, demoTutor } from './practice.ts';
import { appendEvent, upsertTarget } from './record.ts';
import { newSession } from './session.ts';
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

test('carried cards cannot fill the preparation target ahead of a new number one', async t => {
  const { tutor, count } = writing();
  let promote = false;
  const { db, j } = fixture(t, { ...demo, tutor, async compare(input) {
    const groups = await demoCuration(input);
    if (promote) {
      const newHead = groups[8];
      for (const group of groups) group.rank = group === newHead ? 1 : group.rank! + 1;
    }
    return groups;
  } });
  material(db, 9);
  await idle(j);
  assert.equal(count(), 7);
  promote = true;
  await j.curate();
  assert.equal(count(), 8, 'prepare the new leader and reuse the rest');
  const opening = (await start(j)).practice.card!;
  assert.match(opening.prompt, / 8$/);
  assert.equal(db.prepare('SELECT rank FROM curation_decisions d JOIN curation_servings s ON d.id=s.decision').get()?.rank, 1);
});

test('the last usable preparation stays available during a slow replacement and after a provider failure', async t => {
  const entered = gate();
  const release = gate();
  let replace = false;
  const { tutor } = writing(async () => {
    if (replace) {
      entered.resolve();
      await release.promise;
      throw new Error('Provider unavailable');
    }
  });
  const { db, j } = fixture(t, { ...demo, tutor, async compare(input) {
    const groups = await demoCuration(input);
    if (replace) for (const group of groups) group.focus += ' with a new situation';
    return groups;
  } });
  material(db, 3);
  await idle(j);
  const original = db.prepare("SELECT card->>'id' AS id FROM curation_preparations WHERE status='ready' ORDER BY rowid").all();
  replace = true;
  const work = j.curate();
  try {
    await entered.promise;
    assert.equal((await start(j)).practice.card!.id, original[0].id);
  } finally { release.resolve(); }
  await work;
  assert.ok(db.prepare("SELECT 1 FROM curation_preparations WHERE status='deferred' AND detail LIKE '%Provider unavailable%'").get());
  const cardId = j.get().practice.card!.id;
  await j.act({ type: 'answer', cardId, id: randomUUID(), answer: '我想去散步。' });
  const next = await j.act({ type: 'next', id: randomUUID(), cardId });
  assert.equal(next.practice.card!.id, original[1].id);
});

test('a reading selection can support open writing without creating an admission, target, lesson or grade', async t => {
  const { db, j } = fixture(t, { ...demo, async compare(input) {
    const groups = await demoCuration(input);
    const selected = input.candidates.find(c => c.forms.includes('定型'))!;
    return groups.map(g => g.id === selected.id
      ? { ...g, rank: 1, decision: 'selected', objectives: ['production', 'refinement'], introduction: 'direct', focus: 'A design taking shape' }
      : { ...g, rank: null, decision: 'deferred' });
  }, async tutor(ctx) {
    if (ctx.trigger !== 'practice') return demoTutor(ctx);
    assert.deepEqual(ctx.exerciseForms, ['open']);
    assert.match(ctx.source, /这个设计还没定型。/);
    return { reply: '', action: { kind: 'practice', title: 'Design', detail: 'New plan', exercise: {
      kind: 'open', format: 'express', prompt: '这个设计还没定型。 Tell a colleague if the layout has settled.',
      answer: '版式已经定型了。', accepted: [], choices: [], explanation: 'Give an update.' } } };
  } });
  const reading = { positions: { paper: 'p' }, imports: [{ id: 'paper', title: 'Plans',
    paragraphs: [{ id: 'p', text: '这个设计还没定型。' }] }] };
  const threads = [{ id: 'selection', capturedAt: new Date().toISOString(), messages: [], anchor: {
    surface: 'read', ownerId: 'paper', quote: '定型', startId: 'p', endId: 'p', startOffset: 6, endOffset: 8 } }];
  db.prepare("UPDATE journal SET body=json_set(body,'$.reading',json(?),'$.annotationThreads',json(?))")
    .run(JSON.stringify(reading), JSON.stringify(threads));
  await idle(j);
  const card = (await start(j)).practice.card!;
  assert.equal(card.kind, 'open');
  assert.match(card.prompt, /这个设计还没定型/);
  for (const table of ['targets', 'events', 'judgments', 'teaching_events'])
    assert.equal(db.prepare('SELECT count(*) AS n FROM ' + table).get()?.n, 0);
});

test('first upgrade discards unseen mechanical picks while keeping the visible card and a personal request', async t => {
  const root = mkdtempSync(join(tmpdir(), 'journal-cutover-'));
  const path = join(root, 'copy.sqlite');
  t.after(() => rmSync(root, { recursive: true }));
  openJournal(path, demo).close();
  using db = new DatabaseSync(path);
  db.exec('DROP TABLE curation_worker');
  const old = { ...catalogue[1], purpose: 'review', id: 'prior-pick' };
  const request = { ...catalogue[1], id: 'asked-for-it' };
  const session = newSession(new Date());
  const practice = { started: true, mode: 'Daily mix', session: { ...session, shownAt: session.startedAt },
    cards: [catalogue[0], old, catalogue[2]], index: 0, result: null };
  db.prepare('UPDATE practice_state SET practice=?,pending=?').run(JSON.stringify(practice),
    JSON.stringify([{ ...old, id: 'parked-pick' }, request]));
  const j = openJournal(path, demo);
  try {
    await idle(j);
    assert.equal(db.prepare('SELECT count(*) AS n FROM events').get()!.n, 0);
    const cardId = j.get().practice.card!.id;
    assert.equal(cardId, catalogue[0].id);
    await j.act({ type: 'answer', id: randomUUID(), answer: catalogue[0].answer, cardId });
    const next = (await j.act({ type: 'next', id: randomUUID(), cardId })).practice.card!;
    assert.equal(next.id, request.id);
    await j.act({ type: 'answer', id: randomUUID(), answer: request.answer, cardId: next.id });
    assert.equal((await j.act({ type: 'next', id: randomUUID(), cardId: next.id })).practice.done, true);
    assert.deepEqual(db.prepare('SELECT card FROM curation_servings ORDER BY rowid').all().map(row => row.card), [cardId, next.id]);
  } finally { j.close(); }
});
