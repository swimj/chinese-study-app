import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import test, { type TestContext } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { createActivity } from './activity.ts';
import { openJournal } from './journal.ts';
import { demoTutor, demoFriend } from './practice.ts';
import { recallShadowPolicy, runRecallShadow, type RecallShadowProvider } from './recall-shadow-provider.ts';
import { feedback } from './situations/feedback.ts';
import { events } from './record.ts';
import type { TurnContext } from './tutor.ts';

const prompt = '两份报告____。 The two reports have nothing to do with each other.';
const submitted = '毫无关系';
const tutorReply = '毫无关系 also conveys that the reports are unrelated.';

async function cardFixture(t: TestContext, options: {
  mode?: 'live' | 'demo'; recallShadow?: RecallShadowProvider; prompt?: string; kind?: 'choice' | 'open';
}) {
  const db = new DatabaseSync(':memory:');
  const activity = createActivity(db);
  const tutorInputs: unknown[] = [];
  const journal = openJournal(':memory:', {
    recallShadow: options.recallShadow, mode: options.mode ?? 'demo', friend: async ctx => demoFriend(ctx),
    async tutor(ctx: TurnContext) {
      if (ctx.trigger === 'ask') return { reply: 'Queued.', action: { kind: 'practice',
        title: 'Two reports', detail: 'Describe the relationship.', exercise: {
          ...(options.kind === 'open' ? { kind: 'open', format: 'express' } as const : { kind: options.kind ?? 'recall' }),
          prompt: options.prompt ?? prompt, answer: '毫不相关', explanation: 'Completely unrelated.',
          choices: options.kind === 'choice' ? ['毫不相关', submitted] : [], accepted: options.kind ? [] : ['不相干'] } } };
      if (ctx.trigger === 'miss') {
        tutorInputs.push({ context: structuredClone(ctx), request: feedback.buildInput(ctx) });
        return { reply: tutorReply, valid_alternative: { answer: ctx.message, reason: tutorReply } };
      }
      return demoTutor(ctx);
    },
  }, activity, () => ({
    maxLength: 1, readingsFor: () => [], hasForm: form => form !== '濠',
  }));
  t.after(() => { journal.close(); db.close(); });
  await journal.act({ id: 'queue', type: 'tutor', message: 'Queue recall.', surface: 'home', source: '' });
  const { practice } = await journal.act({ id: 'start', type: 'practice', mode: 'Daily mix' });
  assert.equal(practice.card?.kind, options.kind ?? 'recall');
  const answer = (id: string, text: string) => journal.act({ id, type: 'answer', cardId: practice.card!.id, answer: text });
  return { answer, activity, tutorInputs, journal, db };
}

function routerKey(t: TestContext) {
  const previous = process.env.OPENROUTER_API_KEY;
  process.env.OPENROUTER_API_KEY = 'fake-key';
  t.after(() => {
    if (previous === undefined) delete process.env.OPENROUTER_API_KEY;
    else process.env.OPENROUTER_API_KEY = previous;
  });
}

async function until(check: () => boolean) {
  const end = Date.now() + 5_000;
  while (!check() && Date.now() < end) await delay(5);
  assert.ok(check());
}

test('a live rule miss returns the independent tutor feedback while both shadow requests are held', { timeout: 8000 }, async t => {
  routerKey(t);
  const requests: { state: unknown }[] = [];
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  t.after(() => release());
  const graded = { fits: 0.62, typo: 0.14, cue_mismatch: 0.18, miss: 0.06 };
  t.mock.method(globalThis, 'fetch', async (_url: string, init: RequestInit) => {
    const request = JSON.parse(String(init.body));
    requests.push(request);
    await held;
    const selection = request.questions.selection.type === 'noul' ? { type: 'noul', noul: 0.873 }
      : { type: 'choice', choice: 'fits', probabilities: graded };
    return Response.json({ model: 'private-shadow-model', answers: { selection },
      usage: { input_tokens: 169, output_tokens: 0, cost: 0.0000071 } });
  });
  const { answer, activity, tutorInputs, db } = await cardFixture(t, { mode: 'live' });
  const state = await answer('miss-1', submitted);
  assert.equal(state.practice.result?.correct, false);
  assert.ok(state.practice.result.feedback.endsWith(tutorReply));
  assert.doesNotMatch(JSON.stringify(state), /recall-shadow|probabilities|meaning-graded|shadow-model/i);
  assert.equal(tutorInputs.length, 1);
  assert.doesNotMatch(JSON.stringify(tutorInputs), /shadow|liquid\/d1|probabilities|meaning-binary|meaning-graded|0\.873/i);
  await until(() => requests.length === 2);
  for (const request of requests) assert.deepEqual(request.state, { passage: '两份报告**毫无关系**。',
    cue: 'The two reports have nothing to do with each other.', accepted: ['毫不相关', '不相干'] });
  const action = activity.report(1).actions.find(row => row.reference === 'miss-1')!;
  await answer('miss-1', submitted); // Lost response and a retry during shadow work.
  release();
  await until(() => !!activity.trace(action.id)?.typedRecallShadow?.fourWay);
  const { typedRecallShadow: shadow, spans } = activity.trace(action.id)!;
  assert.ok(shadow?.binary && shadow.fourWay);
  assert.equal(shadow.judgment, 'valid_alternative');
  assert.equal(shadow.version, recallShadowPolicy.version);
  assert.equal(shadow.binary.probabilities?.yes, 0.873);
  assert.deepEqual(shadow.fourWay.probabilities, graded);
  assert.equal(shadow.fourWay.selectedId, 'fits');
  for (const arm of [shadow.binary, shadow.fourWay]) {
    assert.equal(arm.servedModel, 'private-shadow-model');
    assert.ok(arm.elapsedMs >= 0);
  }
  assert.deepEqual(spans.filter(s => s.kind === 'model').map(s => [s.phase, s.costUsd]),
    [['background', 0.0000071], ['background', 0.0000071]]);
  assert.equal(requests.length, 2);
  assert.equal(events(db).filter(e => e.id === 'miss-1').length, 1);
  assert.equal(activity.report(1).typedRecallShadow[0].endorsedBelowThreshold, 1);
});

test('an HTTP error and a held request timeout settle independently of a successfully answered turn', async t => {
  routerKey(t);
  const requests: { state: unknown }[] = [];
  t.mock.method(globalThis, 'fetch', async (_url: string, init: RequestInit) => {
    const request = JSON.parse(String(init.body));
    requests.push(request);
    if (request.questions.selection.type === 'choice') return new Response('private provider details', { status: 503 });
    return new Promise<Response>((_, reject) => init.signal!.addEventListener('abort', () => reject(init.signal!.reason), { once: true }));
  });
  const { answer, activity } = await cardFixture(t, { recallShadow: runRecallShadow, prompt: 'Completely unrelated.' });
  const state = await answer('provider-errors', submitted);
  assert.ok(state.practice.result?.feedback.endsWith(tutorReply));
  const action = activity.report(1).actions.find(row => row.reference === 'provider-errors')!;
  const shadow = () => activity.trace(action.id)!.typedRecallShadow;
  await until(() => !!shadow()?.fourWay);
  assert.equal(shadow()?.fourWay?.error, 'HTTP 503');
  await until(() => !!shadow()?.binary);
  assert.equal(shadow()?.binary?.error, 'Decision timed out');
  assert.equal(shadow()?.binary?.probabilities, null);
  assert.equal(requests.length, 2);
  for (const request of requests) assert.deepEqual(request.state, { passage: '**毫无关系**', cue: 'Completely unrelated.',
    accepted: ['毫不相关', '不相干'] });
});

test('a failed shadow write preserves its peer and marks only the missing result interrupted', async t => {
  routerKey(t);
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  t.after(() => release());
  const http = t.mock.method(globalThis, 'fetch', async (_url: string, init: RequestInit) => {
    const request = JSON.parse(String(init.body));
    if (request.questions.selection.type === 'choice') await held;
    return Response.json({ answers: { selection: request.questions.selection.type === 'choice'
      ? { type: 'choice', choice: 'fits', probabilities: { fits: 1, typo: 0, miss: 0, cue_mismatch: 0 } }
      : { type: 'noul', noul: 0.873 } } });
  });
  const { answer, activity, journal, db } = await cardFixture(t, { recallShadow: runRecallShadow });
  db.exec(`CREATE TRIGGER reject_binary BEFORE UPDATE OF binary ON activity_recall_shadows
    BEGIN SELECT RAISE(ABORT, 'fixture write failure'); END`);
  const warn = t.mock.method(console, 'warn', () => {});
  const result = await answer('write-failure', submitted);
  assert.ok(result.practice.result?.feedback.endsWith(tutorReply));
  await until(() => http.mock.callCount() === 2);
  assert.ok(journal.busy());
  release();
  await until(() => !journal.busy());
  assert.equal(warn.mock.callCount(), 1);
  const [summary] = activity.report(1).typedRecallShadow;
  assert.equal(summary.binary.interrupted, 1);
  assert.equal(summary.binary.pending, 0);
  assert.equal(summary.fourWay.calls, 1);
  await answer('write-failure', submitted);
  assert.equal(http.mock.callCount(), 2);
});

for (const scenario of ['reference', 'listed alternative', 'typo fix', 'demo miss', 'disabled live miss', 'reveal', 'choice', 'open'] as const) {
  test('no shadow record or calls for ' + scenario, async t => {
    const optOut = scenario === 'disabled live miss';
    if (optOut) {
      const previous = process.env.JOURNAL_TYPED_RECALL_SHADOW;
      process.env.JOURNAL_TYPED_RECALL_SHADOW = '0';
      t.after(() => {
        if (previous === undefined) delete process.env.JOURNAL_TYPED_RECALL_SHADOW;
        else process.env.JOURNAL_TYPED_RECALL_SHADOW = previous;
      });
    }
    routerKey(t);
    const fetch = t.mock.method(globalThis, 'fetch', async () => { throw new Error('Unexpected model request'); });
    const { answer, journal, activity } = await cardFixture(t, scenario === 'demo miss' ? {} :
      optOut ? { mode: 'live' } : { recallShadow: runRecallShadow,
        kind: scenario === 'choice' || scenario === 'open' ? scenario : undefined });
    if (scenario === 'typo fix') {
      assert.equal((await answer('first', '濠')).recallPaused, true);
      assert.equal((await answer('corrected', '毫不相关')).practice.result?.correct, true);
    } else if (scenario === 'reveal') {
      await journal.act({ type: 'reveal', id: 'reveal', cardId: journal.get().practice.card!.id });
    } else await answer('submission', scenario === 'reference' ? '毫不相关' :
      scenario === 'listed alternative' ? '不相干' : submitted);
    await until(() => !journal.busy());
    assert.deepEqual(activity.report(1).typedRecallShadow, []);
    assert.equal(fetch.mock.callCount(), 0);
  });
}
