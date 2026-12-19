import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test, { type TestContext } from 'node:test';
import { setImmediate as turn } from 'node:timers/promises';
import { openJournal, practicePriorities } from './journal.ts';
import { demoFriend, demoTutor } from './practice.ts';
import { events } from './record.ts';
import { comparePair, lookupPair } from './test/contrast.ts';
import { seedCatalogue } from './test/queued.ts';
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
  j.act({ id: randomUUID(), type: 'contrastFeedback', cardId: j.get().practice.card!.id, response });

async function fixture(t: TestContext, options: { pair?: string[]; lookups?: string[]; retry?: boolean } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'contrast-'));
  const path = join(root, 'fixture.sqlite');
  const db = new DatabaseSync(path);
  const writers: TurnContext[] = [];
  const open = () => openJournal(path, {
    mode: 'demo', friend: async ctx => demoFriend(ctx),
    compare: async input => comparePair(input, options.pair),
    async tutor(ctx) {
      if (ctx.learnerRequests) return { reply: '', action: { kind: 'practice', title: 'Contrast', detail: 'Compare',
        exercise: { kind: 'choice', prompt: '我很想去，____没时间。', choices: ['只', '只是'], accepted: [],
          answer: '只是', explanation: '只是 adds a reservation, while 只 limits an action.' } } };
      const result = demoTutor(ctx);
      if (ctx.contrastLesson) {
        writers.push(ctx);
        if (options.retry && !ctx.preparationRetry) result.contrastLesson!.quiz.firstFits = true;
      }
      return result;
    },
  });
  let j = open();
  t.after(() => { j.close(); db.close(); rmSync(root, { recursive: true }); });
  lookupPair(path, options.lookups);
  await idle(j);
  const decision = () => JSON.parse(String(db.prepare("SELECT body_json FROM curation_decisions WHERE body_json->>'introduction'='contrastLesson' ORDER BY rowid DESC").get()?.body_json));
  return { j, db, writers, decision, async reopen() { j.close(); j = open(); await idle(j); return j; } };
}

test('two lookups teach before a spaced choice, repair an ambiguous draft and never admit vocabulary', async t => {
  const { j, writers, db, reopen } = await fixture(t, { retry: true });
  assert.equal(writers.length, 2);
  assert.match(writers[1].preparationRetry!.reason, /Both expressions fit/);
  assert.equal(writers[1].preparationRetry!.step, 'contrastLesson');
  assert.equal(writers[1].contrastLesson!.encounter, '我只买了一张票。\n她想去，只是没空。');
  const lesson = (await start(j)).practice.card!;
  assert.equal(lesson.kind, 'lesson');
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
  const answered = await resumed.act({ id: randomUUID(), type: 'answer', cardId: quiz.id, answer: '只是' });
  assert.equal(answered.practice.result?.correct, true);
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
  assert.deepEqual(writers[0].contrastLesson!.forms, ['只是', '只']);
  await start(j);
  if (quiz) {
    seedCatalogue(db);
    await next(j);
    assert.ok(!(j.get().practice.card?.canDismissContrast));
    assert.equal((await wrap(j)).practice.card!.kind, 'choice');
  }
  const end = await feedback(j, 'known');
  assert.equal(end.practice.card, null);
  assert.equal(end.attempts.length, 0);
  assert.equal(events(db).at(-1)?.kind, 'knownContrast');
  assert.deepEqual(events(db).at(-1)?.targets, []);
  t.mock.timers.tick(86_400_000);
  options.pair = ['只', '只是'];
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
});
