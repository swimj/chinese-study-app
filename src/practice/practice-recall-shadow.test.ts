import '../../test/enable-open-writing.ts';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import test, { type TestContext } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { createActivity } from '../activity/activity.ts';
import { demoCuration } from '../tools/demo-curation.ts';
import { openJournal } from '../journal.ts';
import { demoTutor, demoFriend } from './practice.ts';
import { recallShadowPolicy, runRecallShadow, type RecallShadowProvider } from './recall-shadow-provider.ts';
import { setDecisionKey, decisionResponse } from '../../test/decision-client.ts';
import { feedback } from '../tutor/situations/feedback.ts';
import { events } from '../storage/record.ts';
import type { TurnContext } from '../tutor/tutor.ts';
import { seedQueued } from '../../test/queued.ts';

const prompt = '两份报告____。';
const hint = 'completely unrelated';
const translation = 'The two reports have nothing to do with each other.';
const submitted = '毫无关系';
const tutorReply = '毫无关系 also conveys that the reports are unrelated.';

async function cardFixture(t: TestContext, options: {
  mode?: 'live' | 'demo'; recallShadow?: RecallShadowProvider; prompt?: string; kind?: 'choice' | 'open';
}) {
  const db = new DatabaseSync(':memory:');
  const activity = createActivity(db);
  const tutorInputs: unknown[] = [];
  const journal = openJournal(':memory:', {
    compare: demoCuration,
    recallShadow: options.recallShadow, mode: options.mode ?? 'demo', friend: async ctx => demoFriend(ctx),
    async tutor(ctx: TurnContext) {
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
  seedQueued(db, [{
    kind: options.kind ?? 'recall', ...(options.kind === 'open' && { format: 'express' }),
    title: 'Two reports', rationale: 'Describe the relationship.',
    prompt: options.prompt ?? prompt, ...(!options.kind && !options.prompt && { hint, translation }),
    answer: '毫不相关', explanation: 'Completely unrelated.',
    choices: options.kind === 'choice' ? ['毫不相关', submitted] : [], accepted: options.kind ? [] : ['不相干'],
  }]);
  const { practice } = await journal.act({ id: 'start', type: 'practice', mode: 'Daily mix' });
  assert.equal(practice.card?.kind, options.kind ?? 'recall');
  const answer = (id: string, text: string, translationOpened = false) => journal.act({ id, type: 'answer', cardId: practice.card!.id, answer: text, translationOpened });
  return { answer, activity, tutorInputs, journal, db, sessionId: practice.session!.id };
}

function providerKeys(t: TestContext) {
  setDecisionKey(t, 'OPENAI_API_KEY', 'test-openai');
  setDecisionKey(t, 'OPENROUTER_API_KEY', 'test-openrouter');
}

const openAI = 'https://api.openai.com/v1/decisions';
const openRouter = 'https://openrouter.ai/api/alpha/decisions';
const graded = { fits: 0.62, typo: 0.14, cue_mismatch: 0.18, miss: 0.06 };

async function until(check: () => boolean) {
  const end = Date.now() + 5_000;
  while (!check() && Date.now() < end) await delay(5);
  assert.ok(check());
}

test('a tutor-credited answer returns with feedback while both shadow requests are held', { timeout: 8000 }, async t => {
  providerKeys(t);
  const states: unknown[] = [];
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  t.after(() => release());
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    const request = JSON.parse(String(init.body));
    states.push(url === openAI ? request.input[0].content[0].data : request.state);
    await held;
    if (url === openAI) return Response.json({ model: 'gpt-6-luna',
      answers: [{ type: 'predicate', name: 'selection', probability: 0.87 }],
      usage: { input_tokens: 169, input_tokens_details: { cached_tokens: 9 }, output_tokens: 2 } });
    return decisionResponse({ type: 'choice', choice: 'fits', probabilities: graded });
  });
  const { answer, activity, tutorInputs, db, sessionId } = await cardFixture(t, { mode: 'live' });
  const state = await answer('miss-1', submitted, true);
  assert.equal(state.practice.result?.correct, true);
  assert.ok(state.practice.result.feedback.endsWith(tutorReply));
  assert.doesNotMatch(JSON.stringify(state), /recall-shadow|probabilities|meaning-graded|shadow-model/i);
  assert.equal(tutorInputs.length, 1);
  assert.equal(state.attempts.find(a => a.id === 'miss-1')?.translationOpened, true);
  assert.ok(JSON.stringify(tutorInputs).includes(translation));
  assert.doesNotMatch(JSON.stringify(tutorInputs), /translationOpened/);
  assert.doesNotMatch(JSON.stringify(events(db)), /translationOpened/);
  assert.doesNotMatch(JSON.stringify(tutorInputs), /shadow|liquid\/d1|probabilities|meaning-binary|meaning-graded|0\.87/i);
  await until(() => states.length === 2);
  for (const state of states) assert.deepEqual(state, { passage: '两份报告**毫无关系**。',
    cue: hint, translation, accepted: ['毫不相关', '不相干'] });
  const action = activity.sessionActions(sessionId).find(row => row.reference === 'miss-1')!;
  await answer('miss-1', submitted, true); // Lost response and a retry during shadow work.
  release();
  await until(() => !!activity.trace(action.id)?.typedRecallShadow?.fourWay);
  const { typedRecallShadow: shadow, spans } = activity.trace(action.id)!;
  assert.ok(shadow?.binary && shadow.fourWay);
  assert.equal(shadow.judgment, 'valid_alternative');
  assert.equal(shadow.version, recallShadowPolicy.version);
  assert.equal(shadow.binary.probabilities?.yes, 0.87);
  assert.deepEqual(shadow.fourWay.probabilities, graded);
  assert.equal(shadow.fourWay.selectedId, 'fits');
  assert.equal(shadow.binary.provider, 'openai');
  assert.equal(shadow.binary.model, 'gpt-6-luna');
  assert.equal(shadow.fourWay.provider, 'openrouter');
  assert.equal(shadow.fourWay.model, 'liquid/d1-ultra');
  const lunaCost = (160 * 0.1 + 9 * 0.01) / 1_000_000;
  assert.equal(shadow.binary.costUsd, lunaCost);
  assert.deepEqual(spans.filter(s => s.kind === 'model').map(s => [s.phase, s.provider, s.costSource, s.costUsd]),
    [['background', 'openai', 'estimated', lunaCost], ['background', 'openrouter', 'reported', 0.0001]]);
  assert.equal(states.length, 2);
  assert.equal(events(db).filter(e => e.id === 'miss-1').length, 1);
  assert.equal(activity.report(1).typedRecallShadow[0].endorsedBelowThreshold, 0);
});

test('an HTTP error and a held request timeout settle independently of a successfully answered turn', async t => {
  providerKeys(t);
  const states: unknown[] = [];
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    const request = JSON.parse(String(init.body));
    states.push(url === openAI ? request.input[0].content[0].data : request.state);
    if (url === openRouter) return new Response('private provider details', { status: 503 });
    return new Promise<Response>((_, reject) => init.signal!.addEventListener('abort', () => reject(init.signal!.reason), { once: true }));
  });
  const { answer, activity, sessionId } = await cardFixture(t, { recallShadow: runRecallShadow, prompt: 'Completely unrelated.' });
  const state = await answer('provider-errors', submitted);
  assert.ok(state.practice.result?.feedback.endsWith(tutorReply));
  const action = activity.sessionActions(sessionId).find(row => row.reference === 'provider-errors')!;
  const shadow = () => activity.trace(action.id)!.typedRecallShadow;
  await until(() => !!shadow()?.fourWay);
  assert.equal(shadow()?.fourWay?.error, 'HTTP 503');
  await until(() => !!shadow()?.binary);
  assert.equal(shadow()?.binary?.error, 'Decision timed out');
  assert.equal(shadow()?.binary?.probabilities, null);
  assert.equal(states.length, 2);
  for (const state of states) assert.deepEqual(state, { passage: '**毫无关系**', cue: 'Completely unrelated.',
    accepted: ['毫不相关', '不相干'] });
});

test('a missing OpenAI key records a binary error while the four-way call and tutor grade complete', async t => {
  setDecisionKey(t, 'OPENAI_API_KEY');
  setDecisionKey(t, 'OPENROUTER_API_KEY', 'test-openrouter');
  const http = t.mock.method(globalThis, 'fetch', async () =>
    decisionResponse({ type: 'choice', choice: 'fits', probabilities: graded }));
  const { answer, activity, journal, db, tutorInputs, sessionId } = await cardFixture(t, { mode: 'live' });
  const state = await answer('missing-openai', submitted);
  assert.equal(state.practice.result?.correct, true);
  assert.ok(state.practice.result.feedback.endsWith(tutorReply));
  await until(() => !journal.busy());
  assert.equal(http.mock.callCount(), 1);
  assert.equal(http.mock.calls[0].arguments[0], openRouter);
  const hidden = JSON.stringify([tutorInputs, http.mock.calls[0].arguments[1]!.body]);
  assert.ok(hidden.includes(hint));
  assert.ok(!hidden.includes(translation));
  assert.ok(!hidden.includes('translationOpened'));
  assert.equal(state.attempts.at(-1)?.translationOpened, false);
  assert.equal(state.attempts.at(-1)?.card.translation, translation);
  const action = activity.sessionActions(sessionId).find(row => row.reference === 'missing-openai')!;
  const shadow = activity.trace(action.id)!.typedRecallShadow!;
  assert.equal(shadow.version, 'recall-shadow-v3');
  assert.equal(shadow.binary?.provider, 'openai');
  assert.equal(shadow.binary?.model, 'gpt-6-luna');
  assert.equal(shadow.binary?.error, 'Missing OPENAI_API_KEY');
  assert.equal(shadow.binary?.probabilities, null);
  assert.deepEqual(shadow.fourWay?.probabilities, graded);
  assert.equal(shadow.judgment, 'valid_alternative');
  const event = events(db).find(event => event.id === 'missing-openai')!;
  assert.equal(event.context.correct, true);
  assert.equal(event.context.gradeSource, 'tutor');
});

test('a failed shadow write preserves its peer and marks only the missing result interrupted', async t => {
  providerKeys(t);
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  t.after(() => release());
  const http = t.mock.method(globalThis, 'fetch', async (url: string) => {
    if (url === openAI) return Response.json({ answers: [{ type: 'predicate', name: 'selection', probability: 0.87 }] });
    await held;
    return decisionResponse({ type: 'choice', choice: 'fits', probabilities: graded });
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
    providerKeys(t);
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
