import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test, { type TestContext } from 'node:test';
import { setImmediate as turn } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { invalidatePlans } from './curation-worker.ts';
import { demoCuration } from './demo-curation.ts';
import { openJournal } from './journal.ts';
import { catalogue, demoFriend, demoTutor } from './practice.ts';
import { appendEvent, upsertTarget } from './record.ts';
import { newSession } from './session.ts';
import { situations } from './situations/index.ts';
import { seedCatalogue } from './test/queued.ts';
import type { TurnContext } from './tutor.ts';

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

const draft = '通用 means something works across contexts. 互换 means to swap.';
const repaired = '通用 describes broad use. 这两个词基本上可以互换 says the words can usually replace each other.';
function contrastFixture(t: TestContext, rewrite: () => string) {
  const calls: TurnContext[] = [];
  const result = fixture(t, { ...demo, async compare(input) {
    const groups = await demoCuration(input);
    const targets = input.candidates.filter(c => c.target);
    const members = targets.map(({ id }) => ({ id, rationale: 'One contrast' }));
    const others = groups.filter(g => !members.some(m => m.id === g.id));
    return [{ ...groups[0], id: members[0].id, members, rank: 1, decision: 'selected', introduction: 'reminder',
      objectives: ['contrast'], focus: 'When two expressions are interchangeable',
      taughtAt: targets[0].teaching![0].id }, ...others.map(g => ({ ...g, decision: 'deferred' as const, rank: null }))];
  }, async tutor(ctx) {
    calls.push(ctx);
    return { reminder: ctx.preparationFeedback
      ? { headline: 'When words can trade places', body: rewrite() }
      : { headline: 'Two expressions', body: draft } };
  } });
  const at = new Date().toISOString();
  const forms = ['通用', '互换', '基本上可以互换'];
  for (const form of forms) upsertTarget(result.db, { form, origin: 'noticed', at });
  result.db.prepare(`INSERT INTO teaching_events(receipt,kind,at,objective,excerpt,forms_json)
    VALUES ('shown','reply',?,'Compare usage',?,?)`).run(at, '通用 vs 互换. 这两个词基本上可以互换。', JSON.stringify(forms));
  return { ...result, calls };
}

test('the same writer retries the cited contrast and both attempts survive assignment in CLI trace', async t => {
  const { db, j, path, calls } = contrastFixture(t, () => repaired);
  await idle(j);
  assert.deepEqual(calls.map(c => c.trigger), ['reminder', 'reminder']);
  assert.equal(calls[0].preparationFeedback, undefined);
  assert.equal(calls[0].reminder?.previousAttempt, undefined);
  assert.deepEqual(calls[1].reminder, { ...calls[0].reminder, previousAttempt: { headline: 'Two expressions', body: draft } });
  assert.equal(calls[0].reminder?.focus, 'When two expressions are interchangeable');
  assert.match(calls[0].reminder!.teaching, /基本上可以互换/);
  const row = db.prepare('SELECT status, attempts FROM curation_preparations').get()!;
  assert.equal(row.status, 'ready');
  const [first, retry] = JSON.parse(String(row.attempts));
  assert.match(first.reason, /基本上可以互换/);
  assert.ok(calls[1].preparationFeedback?.includes(first.reason));
  assert.equal(retry.outcome, 'ready');
  const card = (await start(j)).practice.card!;
  assert.equal(card.kind, 'reminder');
  assert.equal(card.prompt, 'When words can trade places');
  assert.equal(card.reminder?.meaning, repaired);
  assert.deepEqual(j.get().practice.removalForms, calls[0].reminder?.forms);
  await j.act({ id: randomUUID(), type: 'withdrawAdmission', cardId: card.id, form: '互换' });
  assert.equal(j.get().practice.card, null);
  const trace = execFileSync(process.execPath, [fileURLToPath(new URL('./journal-cli.ts', import.meta.url)),
    'trace', '--form', '通用'], { env: { ...process.env, JOURNAL_DB: path, OPENAI_API_KEY: '' }, encoding: 'utf8' });
  assert.match(trace, /Attempt 1 · rejected · .*基本上可以互换/);
  assert.match(trace, /Attempt 2 · ready · Validated/);
  assert.match(trace, /assigned · Taken from ready pool/);
});

test('a restart before retry recovers the rejected headline, body and reason together', async t => {
  const { db, j, path } = contrastFixture(t, () => repaired);
  await idle(j);
  // Restore the durable state immediately after rejection, before the second call.
  db.exec(`UPDATE curation_preparations SET attempts=json_remove(attempts,'$[1]'),status='selected',card=NULL`);
  const retries: TurnContext[] = [];
  const restarted = openJournal(path, { ...demo, async tutor(ctx) {
    retries.push(ctx);
    return { reminder: { headline: 'When two words can trade places', body: repaired } };
  } });
  try {
    await idle(restarted);
    assert.equal(retries.length, 1);
    assert.deepEqual(retries[0].reminder?.previousAttempt, { headline: 'Two expressions', body: draft });
    assert.match(retries[0].preparationFeedback!, /omitted.*基本上可以互换/);
    assert.equal(db.prepare('SELECT status FROM curation_preparations').get()!.status, 'ready');
  } finally { restarted.close(); }
});

test('a second miss defers the same decision with both reasons and no substitute', async t => {
  const { db, j, calls } = contrastFixture(t, () => '这两个词基本上可以互换。');
  await idle(j);
  assert.equal(calls.length, 2);
  const row = db.prepare('SELECT status,detail,card FROM curation_preparations').get()!;
  assert.equal(row.status, 'deferred');
  assert.match(String(row.detail), /First attempt failed .*基本上可以互换.*Retry failed .*通用/);
  assert.equal(row.card, null);
  assert.equal((await start(j)).practice.card, null);
  // Exhausting a session can trigger a new comparison with a new decision.
  await idle(j);
  for (const attempt of db.prepare('SELECT json_array_length(attempts) AS count FROM curation_preparations').all())
    assert.equal(attempt.count, 2);
});

test('a cooling reminder is final even when the draft also missed a form', async t => {
  const { db, j, calls } = contrastFixture(t, () => repaired);
  const keys = db.prepare('SELECT id FROM targets').all().map(row => 'target:' + row.id).sort();
  appendEvent(db, { kind: 'reminder', id: randomUUID(), at: new Date().toISOString(), surface: 'practice',
    text: 'Good reminder', context: { pieceId: 'focus:' + keys.join('/') + '/1' } });
  await idle(j);
  assert.equal(calls.length, 1);
  const row = db.prepare('SELECT status,detail FROM curation_preparations').get()!;
  assert.equal(row.status, 'deferred');
  assert.equal(row.detail, 'Reminder is cooling down');
});

test('a grouped contrast keeps the teaching receipt and comparison out of the encounter', async t => {
  const focus = 'Restore damaged files';
  const earlierTeaching = '修理 is common for appliances.';
  const encounter = 'Can I say 修理 for damaged data?';
  const forms = ['修复', '修理'];
  const calls: TurnContext[] = [];
  const { db, j } = fixture(t, { ...demo, async compare(input) {
    const groups = await demoCuration(input);
    const targets = input.candidates.filter(c => c.target);
    const members = targets.map(({ id }) => ({ id, rationale: focus }));
    return [{ ...groups[0], id: members[0].id, members, rank: 1, decision: 'selected', introduction: 'direct',
      objectives: ['contrast'], focus, taughtAt: targets[0].teaching![0].id },
      ...groups.filter(g => !members.some(m => m.id === g.id)).map(g => ({ ...g, decision: 'deferred' as const, rank: null }))];
  }, async tutor(ctx) {
    calls.push(ctx);
    if (ctx.trigger === 'practice') return { action: { kind: 'practice', title: 'Data', detail: focus, exercise: {
      kind: 'recall', prompt: 'Restore corrupted data.', answer: '修复', choices: [], accepted: [],
      explanation: '修复 works with data. 修理 fits a broken device.',
    } } };
    if (ctx.trigger === 'miss') return { reply: 'Use 修复 for data.', observation: 'Chose a repair verb for data.' };
    if (ctx.trigger === 'reveal') return { reply: 'Picture lost files returning.' };
    return demoTutor(ctx);
  } });
  const at = new Date().toISOString();
  for (const form of forms) upsertTarget(db, { form, origin: 'noticed', at });
  appendEvent(db, { id: 'exchange', kind: 'chat', surface: 'talk', text: encounter, at });
  db.prepare(`INSERT INTO teaching_events(receipt,event_id,kind,at,objective,excerpt,forms_json)
    VALUES ('shown','exchange','reply',?,'Compare usage',?,?)`).run(at, earlierTeaching, JSON.stringify(forms));
  await idle(j);
  const input = situations.practiceGen.buildInput(calls.find(ctx => ctx.trigger === 'practice')!);
  assert.equal(input.focus, focus);
  assert.equal(input.earlierTeaching, earlierTeaching);
  assert.deepEqual(input.compareForms, forms);
  assert.equal(input.encounter, encounter);
  assert.deepEqual(JSON.parse(JSON.stringify(input.target)), { form: '修复' });
  const card = (await start(j)).practice.card!;
  assert.equal(card.kind, 'recall');
  await j.act({ type: 'answer', id: randomUUID(), cardId: card.id, answer: '修理' });
  await idle(j);
  assert.equal(j.get().attempts.at(-1)?.card.source, encounter);
  const feedback = calls.find(ctx => ctx.trigger === 'miss')!;
  assert.equal(JSON.parse(feedback.source).source, encounter);
  assert.doesNotMatch(JSON.stringify(feedback), /Restore damaged files|common for appliances/);
  assert.equal(j.get().tutor.find(m => m.kind === 'observation')?.source, encounter);
  const retry = (await j.act({ type: 'next', id: randomUUID(), cardId: card.id })).practice.card!;
  await j.act({ type: 'reveal', id: randomUUID(), cardId: retry.id });
  await idle(j);
  assert.equal(j.get().attempts.at(-1)?.card.source, encounter);
  const replay = (await j.act({ type: 'practice', id: randomUUID(), mode: 'Past mistakes' })).practice.card!;
  await j.act({ type: 'reveal', id: randomUUID(), cardId: replay.id });
  await idle(j);
  assert.equal(calls.find(c => c.reveal)?.reveal?.encounter, encounter);
});

test('an older prepared recall grades and reopens without republishing its mixed source', async t => {
  const calls: TurnContext[] = [];
  const { db, j, path } = fixture(t, { ...demo, async tutor(ctx) {
    calls.push(ctx);
    if (ctx.trigger === 'miss') return { reply: 'Try 修复.', observation: 'A repair verb.' };
    return demoTutor(ctx);
  } });
  upsertTarget(db, { form: '修复', origin: 'noticed', at: new Date().toISOString(), gloss: 'Restore.' });
  await idle(j);
  const mixed = 'Target: 修复\nTeaching intention: private plan';
  db.prepare(`UPDATE curation_preparations SET card=json_set(json_remove(card,'$.sourceIsEncounter'),'$.source',?)
    WHERE status='ready'`).run(mixed);
  const card = (await start(j)).practice.card!;
  assert.equal(card.kind, 'recall');
  await j.act({ type: 'answer', id: randomUUID(), cardId: card.id, answer: '忘了' });
  await idle(j);
  assert.equal(JSON.parse(calls.find(c => c.trigger === 'miss')!.source).source, '');
  assert.equal(j.get().tutor.find(m => m.kind === 'observation')?.source, '');
  const reopened = openJournal(path, demo);
  try {
    const state = reopened.get();
    assert.equal(state.practice.card?.prompt, card.prompt);
    assert.equal(state.practice.result?.correct, false);
    assert.equal(state.attempts.at(-1)?.card.source, mixed);
  } finally { reopened.close(); }
});

test('an everyday question cannot replace chosen material, even on retry', async t => {
  const { db, j } = fixture(t, { ...demo, async tutor(ctx) {
    if (!ctx.openWriting) return demoTutor(ctx);
    return demoTutor({ ...ctx, openWriting: { ...ctx.openWriting, material: 'none' } });
  } });
  material(db);
  await idle(j);
  const row = db.prepare(`SELECT status, detail FROM curation_preparations
    WHERE plan->>'$.members[0].material.source' LIKE '%周末%'`).get()!;
  assert.equal(row.status, 'deferred');
  assert.match(String(row.detail), /left the chosen material/);
});

test('a second connection can change evidence during the second draft and invalidate the result', async t => {
  const { db, j, calls } = contrastFixture(t, () => {
    appendEvent(db, { kind: 'admissionWithdrawn', id: randomUUID(), at: new Date().toISOString(), surface: 'practice',
      text: '', targets: ['互换'] });
    return repaired;
  });
  await idle(j);
  assert.equal(calls.length, 2);
  const row = db.prepare('SELECT status,card,attempts FROM curation_preparations').get()!;
  assert.equal(row.status, 'invalidated');
  assert.equal(row.card, null);
  assert.match(String(row.attempts), /基本上可以互换.*Evidence changed during preparation/);
});

test('a retry cannot overwrite a withdrawn selection even if the fingerprint still matches', async t => {
  const { db, j } = contrastFixture(t, () => {
    invalidatePlans(db, ['通用']);
    return repaired;
  });
  await idle(j);
  const row = db.prepare('SELECT status,detail,card,attempts FROM curation_preparations').get()!;
  assert.equal(row.status, 'invalidated');
  assert.equal(row.detail, 'Withdrawn form');
  assert.equal(row.card, null);
  assert.match(String(row.attempts), /基本上可以互换.*Withdrawn form/);
});

test('a direct recall retries a rejected cue once with the validator feedback', async t => {
  const calls: TurnContext[] = [];
  const { db, j } = fixture(t, { ...demo, async tutor(ctx) {
    if (ctx.trigger !== 'practice' || ctx.practiceWord?.title !== '修复') return demoTutor(ctx);
    calls.push(ctx);
    return { reply: '', action: { kind: 'practice', title: 'Recover', detail: 'Data',
      exercise: { kind: 'recall', prompt: calls.length === 1 ? '修复' : 'Restore corrupted data.',
        choices: [], answer: '修复', accepted: [], explanation: 'Repair.' } } };
  } });
  upsertTarget(db, { form: '修复', origin: 'noticed', at: new Date().toISOString() });
  await idle(j);
  assert.equal(calls.length, 2);
  assert.equal(calls[0].preparationFeedback, undefined);
  assert.equal(calls[0].source, '');
  assert.equal(calls[0].writer?.focus, '修复');
  assert.match(calls[1].preparationFeedback!, /A recall cue gives away its answer/);
  assert.equal(db.prepare("SELECT card->>'source' AS source FROM curation_preparations WHERE card->>'answer'='修复'").get()?.source, '');
  assert.equal((await start(j)).practice.card!.kind, 'recall');
});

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
      exercise: { kind: 'recall', prompt: 'Restore a damaged document.', choices: [], answer: '修复', accepted: [], explanation: 'Repair.' } } };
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
  const gaps = db.prepare('SELECT status,detail,card,json_array_length(attempts) AS count FROM curation_preparations').all();
  assert.ok(gaps.length);
  for (const row of gaps) {
    assert.equal(row.status, 'deferred');
    assert.match(String(row.detail), /revision/);
    assert.equal(row.count, 1);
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
    assert.equal(ctx.source, '这个设计还没定型。');
    assert.equal(ctx.writer?.focus, 'A design taking shape');
    assert.equal(ctx.practiceWord?.title, '定型');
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
  assert.equal(db.prepare("SELECT card->>'source' AS source FROM curation_preparations WHERE card->>'id'=?").get(card.id)?.source,
    '这个设计还没定型。');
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
