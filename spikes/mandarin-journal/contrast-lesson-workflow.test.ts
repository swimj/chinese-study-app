import assert from 'node:assert/strict';
import { checkWriting } from './test/card-writing.ts';
import { promptVersions } from './situations/index.ts';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test, { type TestContext } from 'node:test';
import { setImmediate as turn } from 'node:timers/promises';
import { openJournal, practicePriorities } from './journal.ts';
import { demoFriend, demoTutor } from './practice.ts';
import { dailyOpenings } from './curation-supply.ts';
import { traceReport } from './curation-history.ts';
import { appendEvent, events, upsertTarget } from './record.ts';
import { comparePair, lookupPair } from './test/contrast.ts';
import { seedCatalogue, seedQueued } from './test/queued.ts';
import type { TurnContext } from './tutor.ts';

type Journal = ReturnType<typeof openJournal>;
async function idle(j: Journal) {
  for (let i = 0; i < 200 && j.busy(); i++) await turn();
  assert.equal(j.busy(), false);
}
const start = (j: Journal) => j.act({ id: randomUUID(), type: 'practice', mode: 'Daily mix' });
const next = (j: Journal) => j.act({ id: randomUUID(), type: 'next', cardId: j.get().practice.card!.id });
const wrap = (j: Journal) => j.act({ id: randomUUID(), type: 'wrapPractice', sessionId: j.get().practice.session!.id });
const feedback = (j: Journal, response: 'known' | 'skip') =>
  j.actPractice({ id: randomUUID(), type: 'contrastFeedback', cardId: j.get().practice.card!.id, response });

async function fixture(t: TestContext, options: {
  pair?: string[]; lookups?: string[]; retry?: boolean; seed?: (db: DatabaseSync) => void;
  freshQuiz?: boolean; compete?: boolean;
} = {}) {
  const root = mkdtempSync(join(tmpdir(), 'contrast-'));
  const path = join(root, 'fixture.sqlite');
  const db = new DatabaseSync(path);
  const writers: TurnContext[] = [];
  const open = () => openJournal(path, {
    mode: 'demo', friend: async ctx => demoFriend(ctx),
    async compare(input) {
      const groups = comparePair(input, options.pair);
      if (options.compete) for (const c of input.candidates) {
        if (!['终于', '分心'].includes(c.label)) continue;
        const group = { ...groups[0], pair: undefined, id: c.id, members: [{ id: c.id, rationale: 'Another possibility.' }] };
        groups.push(group);
        if (c.label === '终于') Object.assign(group, { introduction: 'contrastLesson', pair: ['终于', '总算'],
          objectives: ['contrast'], decision: 'selected', rank: 2 });
        if (c.label === '分心') Object.assign(group, { introduction: 'lesson',
          objectives: ['production'], decision: 'selected', rank: 3 });
      }
      return groups;
    },
    async tutor(ctx) {
      if (ctx.learnerRequests) return { reply: '', action: { kind: 'practice', title: 'Contrast', detail: 'Compare',
        exercise: { kind: 'choice', prompt: '我很想去，____没时间。', choices: ['只', '只是'], accepted: [],
          answer: '只是', explanation: '只是 adds a reservation, while 只 limits an action.' } } };
      const result = demoTutor(ctx);
      if (ctx.contrastLesson) {
        writers.push(ctx);
        if (options.freshQuiz && ctx.contrastLesson.previousPrompts.some(prompt => prompt.includes('房租')))
          result.contrastLesson!.quiz.prompt = '我也想参加，____那天我得上班。';
        if (options.retry && !ctx.preparationRetry) result.contrastLesson!.quiz.firstFits = true;
      }
      return result;
    },
  });
  let j = open();
  t.after(() => { j.close(); db.close(); rmSync(root, { recursive: true }); });
  options.seed?.(db);
  lookupPair(path, options.lookups);
  await idle(j);
  const decision = () => JSON.parse(String(db.prepare("SELECT body_json FROM curation_decisions WHERE body_json->>'introduction'='contrastLesson' ORDER BY rowid DESC").get()?.body_json));
  return { j, db, path, writers, decision, async reopen() { j.close(); j = open(); await idle(j); return j; } };
}

test('two lookups teach before a spaced choice, repair an ambiguous draft and never admit vocabulary', async t => {
  const { j, writers, db, path, reopen } = await fixture(t, { retry: true });
  assert.equal(writers.length, 2);
  assert.match(writers[1].preparationRetry!.reason, /Both expressions fit/);
  assert.equal(writers[1].preparationRetry!.step, 'contrastLesson');
  assert.equal(writers[1].contrastLesson!.onlyFirstMet, false);
  assert.equal(writers[1].contrastLesson!.encounter, '我只买了一张票。\n她想去，只是没空。');
  const lesson = (await start(j)).practice.card!;
  assert.equal(lesson.kind, 'lesson');
  const written = checkWriting(path, lesson.id, promptVersions.contrastLesson);
  assert.ok(lesson.canDismissContrast);
  assert.equal(lesson.teaching?.length, 2);
  assert.ok(!JSON.stringify(lesson).includes('房租'));
  seedCatalogue(db);
  await next(j);
  const resumed = await reopen();
  for (const answer of ['修复', 'Step out for some air.']) {
    const card = resumed.get().practice.card!;
    assert.ok(!card.canDismissContrast);
    assert.ok(card.choices.includes(answer), card.prompt);
    await resumed.act({ id: randomUUID(), type: 'answer', cardId: card.id, answer });
    await next(resumed);
  }
  const quiz = resumed.get().practice.card!;
  assert.deepEqual(quiz.choices, ['只', '只是']);
  assert.match(quiz.prompt, /房租/);
  assert.equal(quiz.canDismissContrast, true);
  checkWriting(path, quiz.id, promptVersions.contrastLesson, written);
  assert.equal(dailyOpenings(db, 'UTC'), 8.2, 'the lesson and quiz consume one opening');
  const answered = await resumed.act({ id: randomUUID(), type: 'answer', cardId: quiz.id, answer: '只是' });
  assert.equal(answered.practice.result?.correct, true);
  checkWriting(path, answered.attempts.at(-1)!.id, promptVersions.contrastLesson, written);
  assert.ok(!answered.practice.card?.canDismissContrast);
  await assert.rejects(feedback(resumed, 'known'), /no longer waiting/);
  assert.deepEqual(events(db).at(-1)?.targets, []);
  assert.equal(practicePriorities(db).corrections().waiting.length, 0);
  assert.equal(db.prepare('SELECT count(*) AS n FROM targets').get()!.n, 0);
});

test('neither expression is attributable to the group, so the decision records a deferral', async t => {
  const { j, writers, decision } = await fixture(t, { pair: ['买', '卖'] });
  assert.equal(writers.length, 0);
  assert.equal(decision().decision, 'deferred');
  assert.match(decision().infeasibilityReason, /Neither expression/);
  assert.equal((await start(j)).practice.card, null);
});

for (const quiz of [false, true]) test('already known on ' + (quiz ? 'the quiz' : 'the lesson') + ' frees both words and persists', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  const options = { lookups: ['只是'], pair: ['只', '只是'] };
  const { j, db, writers, reopen, decision } = await fixture(t, options);
  assert.equal(writers[0].contrastLesson!.onlyFirstMet, true);
  assert.deepEqual(writers[0].contrastLesson!.forms, ['只是', '只']);
  await start(j);
  if (quiz) {
    seedCatalogue(db);
    const spacer = (await next(j)).practice.card!;
    assert.ok(!spacer.canDismissContrast);
    assert.equal((await wrap(j)).practice.card?.id, spacer.id);
    const skipped = await j.act({ id: randomUUID(), type: 'skipExercise', cardId: spacer.id });
    assert.ok(skipped.practice.card?.canDismissContrast);
  }
  const end = await feedback(j, 'known');
  assert.equal(end.practice.card, null);
  assert.equal(end.attempts.length, 0);
  assert.equal(events(db).at(-1)?.kind, 'knownContrast');
  assert.deepEqual(events(db).at(-1)?.targets, []);
  t.mock.timers.tick(86_400_000);
  options.pair = quiz ? ['只', '只是'] : ['只是', '只'];
  const resumed = await reopen();
  await resumed.curate();
  assert.equal(decision().decision, 'deferred');
  assert.match(decision().infeasibilityReason, /already knows/);
  const input = JSON.parse(String(db.prepare('SELECT input_json FROM curation_passes ORDER BY seq DESC').get()?.input_json));
  assert.deepEqual(input.knownContrasts, [['只是', '只']]);
  assert.deepEqual(input.excluded, []);
  assert.equal(practicePriorities(db).corrections().waiting.length, 0);
  assert.equal(writers.length, 1);
  await resumed.act({ id: randomUUID(), type: 'tutor', surface: 'home', source: '', message: 'Can I practise 只 vs 只是?' });
  await idle(resumed);
  await resumed.curate();
  const request = db.prepare('SELECT card FROM practice_requests r JOIN curation_preparations p ON r.decision=p.decision').get();
  assert.deepEqual(JSON.parse(String(request?.card)).choices, ['只', '只是']);
  const direct = (await start(resumed)).practice.card!;
  assert.equal(direct.kind, 'choice');
  assert.deepEqual(direct.choices, ['只', '只是']);
  assert.ok(!direct.canDismissContrast);
});

test('a missed quiz can be reviewed, but the pair can be closed there without adding a word lapse', async t => {
  const { j, db } = await fixture(t);
  await start(j);
  const quiz = (await next(j)).practice.card!;
  assert.equal(quiz.kind, 'choice');
  const miss = await j.act({ id: randomUUID(), type: 'answer', cardId: quiz.id, answer: '只' });
  assert.equal(miss.practice.result?.correct, false);
  assert.equal(miss.practice.canReviewMisses, true);
  assert.equal((await next(j)).practice.card, null);
  const replay = await j.act({ id: randomUUID(), type: 'practice', mode: 'Past mistakes' });
  assert.equal(replay.practice.card!.id, quiz.id);
  const end = await feedback(j, 'known');
  assert.equal(end.practice.canReviewMisses, false);
  assert.equal(end.attempts.length, 1);
  assert.equal(db.prepare('SELECT count(*) AS n FROM targets').get()!.n, 0);
});

test('skipping the quiz sets both forms aside today and keeps the earned quiz for tomorrow', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  const { j, db, reopen } = await fixture(t);
  await start(j);
  const quiz = (await next(j)).practice.card!;
  const end = await feedback(j, 'skip');
  assert.equal(end.practice.card, null);
  assert.equal(end.attempts.length, 0);
  assert.deepEqual(events(db).at(-1)?.context.forms, ['只', '只是']);
  assert.equal((await start(j)).practice.card, null);
  t.mock.timers.tick(86_400_000);
  const resumed = await reopen();
  assert.equal((await start(resumed)).practice.card?.id, quiz.id);
});

for (const quiz of [false, true]) test('withdrawing one expression on the ' + (quiz ? 'quiz' : 'lesson') + ' closes the pair', async t => {
  const { j, db } = await fixture(t);
  await start(j);
  if (quiz) await next(j);
  const cardId = j.get().practice.card!.id;
  assert.deepEqual(j.get().practice.removalForms, ['只', '只是']);
  const end = await j.act({ id: randomUUID(), type: 'withdrawAdmission', cardId, form: '只是' });
  assert.equal(end.practice.card, null);
  assert.equal(end.attempts.length, 0);
  assert.deepEqual([...practicePriorities(db).learnerWithdrawals.keys()], ['只是']);
  assert.equal(practicePriorities(db).corrections().waiting.length, 0);
});

const hosted = { mode: 'unstudied', inStash: true, dismissed: false, addedAt: null, lastPractisedAt: null,
  dueAt: null, intervalHours: null, attempts: 0, incorrect: 0, lastIncorrectAt: null, recentMistakes: [] };

test('the second contrast loses its rank and an unrelated vocabulary lesson waits until the quiz closes', async t => {
  const { j, db, path } = await fixture(t, { compete: true, seed(db) {
    const at = new Date().toISOString();
    appendEvent(db, { id: 'save', kind: 'capture', surface: 'read', text: '终于', at });
    upsertTarget(db, { form: '分心', origin: 'imported', gloss: 'get distracted', at, hosted });
  } });
  const ranked = db.prepare("SELECT rank,body_json->>'infeasibilityReason' AS reason FROM curation_decisions ORDER BY rank").all();
  assert.deepEqual(ranked.map(r => r.rank), [null, 1, 2]);
  assert.match(String(ranked[0].reason), /one contrast lesson/);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM curation_preparations WHERE status='ready'").get()?.n, 2);
  assert.equal((await start(j)).practice.card!.kind, 'lesson');
  const quiz = (await next(j)).practice.card!;
  assert.equal(quiz.kind, 'choice');
  const waiting = db.prepare("SELECT card->>'id' AS id FROM curation_preparations WHERE status='ready'").get()!;
  await j.curate();
  const pass = JSON.parse(traceReport(path, ['--pass', 'latest', '--json'])).passes[0];
  assert.equal(pass.summary.supply, 1);
  assert.equal(pass.summary.held, 1);
  assert.equal(pass.stock.held[0].reason, 'One lesson already outstanding');
  assert.equal(pass.summary.written, 0);
  const lesson = (await feedback(j, 'known')).practice.card!;
  assert.equal(lesson.id, waiting.id);
  assert.equal(lesson.prompt, '分心');
});

test('the tutor cannot supply an excluded companion from outside the group', async t => {
  const { decision, writers } = await fixture(t, { lookups: ['只'], seed(db) {
    upsertTarget(db, { form: '只是', origin: 'imported', at: new Date().toISOString(), hosted: { ...hosted, dismissed: true } });
  } });
  assert.equal(writers.length, 0);
  assert.match(decision().infeasibilityReason, /Excluded/);
});

test('both words can be practised today after dismissing a one-sided contrast', async t => {
  const { j, db, path } = await fixture(t, { lookups: ['只'] });
  await start(j);
  await feedback(j, 'known');
  assert.match(traceReport(path, ['--form', '只是']), /Limit an action or add a reservation/);
  seedQueued(db, ['只', '只是'].map(form => ({ kind: 'recall', answer: form, choices: [], targets: [form],
    prompt: 'Cue for ' + form, explanation: 'Separate reason.' })));
  assert.equal((await start(j)).practice.card?.prompt, 'Cue for 只');
  await j.act({ type: 'answer', id: randomUUID(), cardId: j.get().practice.card!.id, answer: '只' });
  assert.equal((await next(j)).practice.card?.prompt, 'Cue for 只是');
});

test('skip on the lesson records no teaching or quiz and expires on a new learner day', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  const { j, db, reopen } = await fixture(t);
  await start(j);
  await feedback(j, 'skip');
  assert.deepEqual(events(db).map(e => e.kind), ['skip']);
  assert.equal(practicePriorities(db).corrections().waiting.length, 0);
  assert.equal((await start(j)).practice.card, null);
  t.mock.timers.tick(86_400_000);
  const resumed = await reopen();
  await resumed.curate();
  assert.equal((await start(resumed)).practice.card?.kind, 'lesson');
});

test('Skip exercise keeps the contrast owed but replaces its stored quiz', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  const { j, db, reopen } = await fixture(t, { freshQuiz: true });
  await start(j);
  const quiz = (await next(j)).practice.card!;
  const end = await j.actPractice({ id: randomUUID(), type: 'skipExercise', cardId: quiz.id });
  assert.equal(end.practice.card, null);
  assert.deepEqual(events(db).at(-1)?.targets, ['只', '只是']);
  assert.equal((await start(j)).practice.card, null);
  t.mock.timers.tick(86_400_000);
  const resumed = await reopen();
  await start(resumed);
  await idle(resumed);
  const fresh = resumed.get().practice.card!;
  assert.equal(fresh.kind, 'choice');
  assert.notEqual(fresh.id, quiz.id);
  assert.match(fresh.prompt, /上班/);
  await resumed.act({ id: randomUUID(), type: 'answer', cardId: fresh.id, answer: '只是' });
  assert.equal(practicePriorities(db).corrections().waiting.length, 0);
  assert.equal(events(db).filter(event => event.kind === 'lesson').length, 1);
});
