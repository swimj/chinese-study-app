import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import test, { type TestContext } from 'node:test';
import { traceReport } from './curation-history.ts';
import { openJournal, practicePriorities } from './journal.ts';
import { addJudgment, appendEvent, upsertTarget } from './record.ts';
import { demo, fixture, idle, start, type Backend } from './test/curation.ts';
import { seedQueued } from './test/queued.ts';
import { cleanRecall, scheduledWord } from './test/preparation-run.ts';
import type { TurnContext } from './tutor.ts';

const form = '在用法上有什么区别';
const other = '当中有什么用法的区别';
const first = '2026-12-10T04:55:00Z'; // Dec 9, New York
const second = '2026-12-10T05:05:00Z';
const midnight = Date.parse('2026-12-11T05:00:00Z');
const original = '“预约”和“预订”这两个词____？';
const fresh = '老师，“才”和“就”____？';
const later = '这两个量词____？';

function choice(db: DatabaseSync, at: string, options = [form, other]) {
  const id = randomUUID();
  upsertTarget(db, { form, origin: 'noticed', kind: 'expression', at });
  appendEvent(db, { id, at, kind: 'answer', surface: 'practice', text: form, targets: [form],
    context: { kind: 'choice', choices: options, reference: form, prompt: original, correct: true } });
  addJudgment(db, { id: randomUUID(), eventId: id, at, source: 'rule:choice-v1', body: { correct: true, targets: [form] } });
  return id;
}

function mixup(db: DatabaseSync, at: string) {
  const id = randomUUID();
  appendEvent(db, { id, at, kind: 'answer', surface: 'practice', text: other, targets: [form],
    context: { kind: 'recall', reference: form, correct: false } });
  addJudgment(db, { id: randomUUID(), eventId: id, at, source: 'rule:recall-v1', body: { correct: false, targets: [form] } });
}

function state(db: DatabaseSync) {
  return practicePriorities(db).states().find(r => r.target.form === form);
}

const reviews = (db: DatabaseSync) => db.prepare(`SELECT status, card->>'id' AS id FROM curation_preparations
  WHERE plan->>'$.members[0].practice.stage'='comparison' ORDER BY rowid`).all();

async function setup(t: TestContext, options: { now?: number; repeat?: boolean; plain?: boolean } = {}) {
  t.mock.timers.enable({ apis: ['Date'], now: options.now ?? midnight });
  const calls: TurnContext[] = [];
  const backend: Backend = { ...demo, compare: async () => [], async tutor(ctx) {
    if (ctx.trigger !== 'practice' || ctx.practiceWord?.title !== form) return demo.tutor(ctx);
    calls.push(ctx);
    const seen = ctx.previousPrompts?.includes(fresh);
    const prompt = options.plain ? 'How do they differ in usage?' :
      options.repeat && !ctx.preparationRetry ? original : seen ? later : fresh;
    return { action: { kind: 'practice', title: 'Usage', detail: 'Ask about usage.', exercise: {
      kind: 'recall', choices: [], prompt, answer: form, accepted: [], explanation: '在用法上 specifies the respect in which they differ.',
      ...(!options.plain && { hint: seen ? 'how do they differ in usage' : 'how do they differ in use',
        translation: seen ? 'How do these classifiers differ in usage?' : 'Teacher, how do cai and jiu differ in use?' }),
    } } };
  } };
  const { j, path, db } = fixture(t, backend);
  await j.act({ type: 'timeZone', id: randomUUID(), timeZone: 'America/New_York' });
  await idle(j);
  const reopen = async () => {
    j.close();
    const resumed = openJournal(path, backend);
    t.after(() => resumed.close());
    await idle(resumed);
    return resumed;
  };
  const retire = () => { choice(db, first); return choice(db, second); };
  return { j, path, db, calls, reopen, retire };
}

test('two local days earn one fresh sentence at midnight, retained over restart and settled by a correct grade', async t => {
  const { j, path, db, calls, reopen } = await setup(t, { now: midnight - 1, repeat: true });
  const options = [form, other, '有什么用法的不同'];
  choice(db, first, options);
  choice(db, second, options);
  choice(db, '2026-12-10T22:00:00Z', options);
  assert.equal(state(db)?.comparisonRecall?.due, '2026-12-11');
  await j.curate();
  assert.equal(calls.length, 0);
  t.mock.timers.tick(1);
  await j.curate();
  assert.equal(calls.length, 2);
  assert.ok(calls[0].previousPrompts?.includes(original), 'includes choice outside recent attempt history');
  assert.deepEqual(calls[0].exerciseForms, ['recall']);
  assert.match(calls[1].preparationRetry!.reason, /repeated/);
  const resumed = await reopen();
  const card = (await start(resumed)).practice.card!;
  assert.equal(card.kind, 'recall');
  assert.equal(card.prompt, fresh);
  assert.deepEqual(reviews(db).map(r => r.id), [card.id]);
  assert.match(traceReport(path, ['--session', 'latest']), /Comparison retired · one typed recall due 2026-12-11/);
  const result = await resumed.act({ type: 'answer', id: randomUUID(), cardId: card.id, answer: form });
  assert.equal(result.practice.result?.correct, true);
  assert.equal(state(db)?.comparisonRecall, undefined);
  assert.equal(state(db)?.life, undefined);
  t.mock.timers.tick(7 * 86_400_000);
  choice(db, new Date().toISOString(), options);
  await resumed.curate();
  assert.equal(reviews(db).length, 1);
});

for (const action of ['miss', 'reveal'] as const) test(action + ' settles the review and keeps the usual retry', async t => {
  const { j, db, retire } = await setup(t);
  retire();
  await j.curate();
  const cardId = (await start(j)).practice.card!.id;
  const id = randomUUID();
  const result = await j.act(action === 'miss' ? { type: 'answer', id, cardId, answer: '完全不同' } : { type: 'reveal', id, cardId });
  assert.equal(result.practice.result?.correct, false);
  await idle(j);
  const retry = (await j.act({ type: 'next', id: randomUUID(), cardId })).practice;
  assert.equal(retry.card?.kind, 'recall');
  assert.deepEqual(retry.skipItems, [{ form, attemptId: id }]);
  assert.equal(state(db)?.contrasts?.[0].state, 'retired');
  assert.equal(state(db)?.comparisonRecall, undefined);
  assert.equal(state(db)?.life, undefined);
  t.mock.timers.tick(7 * 86_400_000);
  await j.curate();
  assert.equal(reviews(db).length, 1);
});

for (const action of ['skip', 'flag'] as const) test(action + ' leaves one review owed after restart', async t => {
  const { j, db, retire, reopen } = await setup(t);
  retire();
  await j.curate();
  const cardId = (await start(j)).practice.card!.id;
  if (action === 'skip') {
    await j.act({ type: 'skipExercise', id: randomUUID(), cardId });
    await idle(j);
    assert.equal((await start(j)).practice.card, null);
  } else {
    const attemptId = randomUUID();
    await j.act({ type: 'answer', id: attemptId, cardId, answer: form });
    await j.act({ type: 'flagExercise', id: randomUUID(), attemptId });
    await j.act({ type: 'next', id: randomUUID(), cardId });
  }
  await idle(j);
  assert.ok(state(db)?.comparisonRecall);
  t.mock.timers.tick(86_400_000);
  const resumed = await reopen();
  const replacement = (await start(resumed)).practice.card!;
  assert.equal(replacement.prompt, later);
  assert.notEqual(replacement.id, cardId);
  await idle(resumed);
  assert.equal(reviews(db).length, 2);
});

for (const reason of ['typed', 'withdrawn', 'known', 'flag', 'reopened'] as const)
  test(reason + ' cancels a prepared comparison recall', async t => {
    const { j, db, retire } = await setup(t);
    const ref = retire();
    await j.curate();
    assert.equal(reviews(db)[0].status, 'ready');
    if (reason === 'flag') assert.ok((await start(j)).practice.card);
    const at = new Date().toISOString();
    if (reason === 'typed') cleanRecall(db, form, at);
    else if (reason === 'reopened') mixup(db, at);
    else appendEvent(db, { id: randomUUID(), at, surface: 'practice', text: '', ref,
      kind: reason === 'flag' ? 'flag' : reason === 'known' ? 'knownContrast' : 'admissionWithdrawn',
      targets: reason === 'withdrawn' ? [form] : [], context: reason === 'known' ? { contrastPair: [other, form] } : {} });
    assert.equal(state(db)?.comparisonRecall, undefined);
    if (reason === 'flag') assert.equal(j.get().practice.card, null, 'remove the unattempted card from the deck');
    await j.curate();
    if (reason !== 'flag') assert.equal(reviews(db)[0].status, 'invalidated');
    assert.equal((await start(j)).practice.card, null);
    if (reason === 'reopened') {
      assert.equal(state(db)?.contrasts?.[0].state, 'open');
      choice(db, at);
      choice(db, '2026-12-12T06:00:00Z');
      t.mock.timers.tick(2 * 86_400_000);
      await j.curate();
      assert.deepEqual(reviews(db).map(r => r.status), ['invalidated', 'ready']);
    }
  });

test('a vocabulary schedule owns its expression even between due dates', async t => {
  const { db, j, retire } = await setup(t, { now: midnight - 1 });
  scheduledWord(db, form, 'usage', '2026-12-09');
  retire();
  cleanRecall(db, form, '2026-12-10T05:01:00Z');
  assert.equal(state(db)?.life?.due, '2026-12-24');
  assert.equal(state(db)?.comparisonRecall, undefined);
  await j.curate();
  assert.deepEqual(reviews(db), []);
});

test('newly due vocabulary takes the sole opening ahead of an older prepared comparison', async t => {
  const { db, j, retire } = await setup(t);
  retire();
  await j.curate();
  assert.equal(reviews(db)[0].status, 'ready');
  scheduledWord(db, '窗台', 'windowsill', '2026-12-11');
  t.mock.timers.tick(86_400_000);
  await j.curate();
  const first = (await start(j)).practice.card!;
  assert.equal(first.prompt, 'windowsill.');
  await j.act({ type: 'answer', cardId: first.id, id: randomUUID(), answer: '窗台' });
  const next = await j.act({ type: 'next', cardId: first.id, id: randomUUID() });
  assert.equal(next.practice.card, null);
  assert.equal(reviews(db)[0].status, 'ready');
});

test('upgrade does not backfill retired pairs, and a lesson quiz opens no recall', async t => {
  const { db, retire, reopen } = await setup(t);
  retire();
  db.exec("DELETE FROM record_meta WHERE key='comparison_recall_after'");
  const resumed = await reopen();
  choice(db, new Date().toISOString());
  assert.equal(state(db)?.comparisonRecall, undefined);
  mixup(db, '2026-12-11T06:00:00Z');
  choice(db, '2026-12-11T07:00:00Z');
  appendEvent(db, { id: randomUUID(), at: '2026-12-12T06:00:00Z', surface: 'practice', kind: 'answer', text: form,
    context: { kind: 'choice', reference: form, choices: [form, other], correct: true, contrastPair: [form, other] } });
  t.mock.timers.tick(2 * 86_400_000);
  await resumed.curate();
  assert.equal(state(db)?.comparisonRecall, undefined);
  assert.deepEqual(reviews(db), []);
});

test('an English-only draft gets one repair and then waits for another check', async t => {
  const { j, db, calls, retire } = await setup(t, { plain: true });
  retire();
  await j.curate();
  assert.equal(calls.length, 2);
  assert.match(calls[1].preparationRetry!.reason, /Mandarin sentence/);
  assert.equal(reviews(db)[0].status, 'deferred');
  assert.ok(state(db)?.comparisonRecall);
});

test('the first choice can predate rollout, and another pair can keep the shared recall alive', async t => {
  const { db, reopen } = await setup(t);
  choice(db, first, [form, other, '有什么用法的不同']);
  db.exec("DELETE FROM record_meta WHERE key='comparison_recall_after'");
  const j = await reopen();
  const retired = choice(db, second);
  const secondPair = choice(db, '2026-12-10T05:20:00Z', [form, '有什么用法的不同']);
  assert.equal(state(db)?.comparisonRecall?.eventId, retired);
  mixup(db, '2026-12-10T06:00:00Z');
  assert.equal(state(db)?.comparisonRecall?.eventId, secondPair);
  await j.curate();
  assert.equal(reviews(db).length, 1);
  const cardId = (await start(j)).practice.card!.id;
  await j.act({ type: 'withdrawAdmission', id: randomUUID(), cardId });
  assert.equal(j.get().practice.card, null);
  assert.equal(state(db), undefined);
});

test('a miss in Past mistakes on an earlier review does not settle a new retirement', async t => {
  const { j, db, retire } = await setup(t);
  retire();
  await j.curate();
  const cardId = (await start(j)).practice.card!.id;
  await j.act({ type: 'reveal', id: randomUUID(), cardId });
  await idle(j);
  mixup(db, '2026-12-11T06:00:00Z');
  choice(db, '2026-12-11T07:00:00Z');
  const next = choice(db, '2026-12-12T06:00:00Z');
  t.mock.timers.tick(2 * 86_400_000);
  const replay = await j.act({ type: 'practice', id: randomUUID(), mode: 'Past mistakes' });
  assert.equal(replay.practice.card?.id, cardId);
  await j.act({ type: 'reveal', id: randomUUID(), cardId });
  assert.equal(state(db)?.comparisonRecall?.eventId, next);
});

test('a good answer another way cancels a prepared comparison recall without changing recognition', async t => {
  const { j, db, retire } = await setup(t);
  retire();
  await j.curate();
  assert.equal(reviews(db)[0].status, 'ready');
  seedQueued(db, [{ kind: 'recall', choices: [], prompt: '这两个词____？', answer: form,
    targets: [form], accepted: ['用法有什么不同'], explanation: 'Ask about usage.' }]);
  const cardId = (await start(j)).practice.card!.id;
  const answer = await j.act({ type: 'answer', id: 'another-way', cardId, answer: '用法有什么不同' });
  assert.equal(answer.practice.result?.correct, true);
  assert.equal(state(db)?.comparisonRecall, undefined);
  assert.equal(state(db)?.contrasts?.[0].state, 'retired');
  assert.equal(reviews(db)[0].status, 'invalidated');
  await j.act({ type: 'flagExercise', id: 'flag-answer', attemptId: 'another-way' });
  assert.equal(state(db)?.comparisonRecall?.due, '2026-12-11');
});
