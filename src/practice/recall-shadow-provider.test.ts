import assert from 'node:assert/strict';
import test from 'node:test';
import { setTimeout } from 'node:timers/promises';
import { setDecisionKey } from '../../test/decision-client.ts';
import { loadRecallCases } from '../../lookup-experiment/recall-cases.ts';
import { recallQuestion } from '../../lookup-experiment/recall-questions.ts';
import { recallShadowArms, recallShadowPolicy, runRecallShadow } from './recall-shadow-provider.ts';

const card = loadRecallCases().find(item => item.id === 'reports')!;
const key = 'private-fixture-key';

test('each arm sends the frozen meaning question to its provider and retains the decision and usage', async t => {
  setDecisionKey(t, 'OPENAI_API_KEY', 'fixture-direct');
  setDecisionKey(t, 'OPENROUTER_API_KEY', key);
  const graded = { fits: 0.94, typo: 0.01, cue_mismatch: 0.03, miss: 0.02 };
  const state = { passage: '两份报告**毫无关系**。', cue: card.cue, accepted: card.accepted };
  const usage = { input_tokens: 170, output_tokens: 0 };
  const responses = [
    { model: 'gpt-6-luna', usage, answers: [{ type: 'predicate', name: 'selection', probability: 0.85 }] },
    { model: 'liquid/d1-ultra-20261015', usage: { ...usage, cost: 0.00000714 },
      answers: { selection: { type: 'choice', choice: 'fits', probabilities: graded } } },
  ];
  const http = t.mock.method(globalThis, 'fetch', async () => Response.json(responses.shift()));
  assert.deepEqual(recallShadowArms, ['meaning-binary', 'meaning-graded']);
  for (const [index, arm] of recallShadowArms.entries()) {
    const result = await runRecallShadow(arm, card);
    const [url, init] = http.mock.calls[index].arguments;
    const body = JSON.parse(String(init?.body));
    const historical = recallQuestion(arm, card);
    if (arm === 'meaning-binary') {
      assert.equal(url, 'https://api.openai.com/v1/decisions');
      assert.equal(new Headers(init?.headers).get('authorization'), 'Bearer fixture-direct');
      assert.equal(body.model, 'gpt-6-luna');
      assert.deepEqual(body.input, [{ role: 'user', content: [{ type: 'input_json', data: state }] }]);
      assert.deepEqual(body.questions, [{ type: 'predicate', name: 'selection',
        instructions: [historical.question, 'True: ' + historical.options[0].label, 'False: ' + historical.options[1].label].join('\n') }]);
      assert.equal(result.provider, 'openai');
      assert.equal(result.servedModel, 'gpt-6-luna');
      assert.deepEqual(result.probabilities, { yes: 0.85, no: 1 - 0.85 });
      assert.equal(result.selectedId, 'yes');
      assert.equal(result.confidence, 0.85);
      assert.equal(result.costUsd, 0.000017);
    } else {
      assert.equal(url, 'https://openrouter.ai/api/alpha/decisions');
      assert.equal(new Headers(init?.headers).get('authorization'), 'Bearer ' + key);
      assert.equal(body.model, 'liquid/d1-ultra');
      assert.deepEqual(body.state, state);
      assert.deepEqual(body.questions.selection, { type: 'choice', instructions: historical.question,
        criteria: Object.fromEntries(historical.options.map(({ id, label }) => [id, label])) });
      assert.equal(result.provider, 'openrouter');
      assert.equal(result.servedModel, 'liquid/d1-ultra-20261015');
      assert.deepEqual(result.probabilities, graded);
      assert.equal(result.selectedId, 'fits');
      assert.equal(result.confidence, graded.fits);
      assert.equal(result.costUsd, 0.00000714);
    }
    assert.equal(result.arm, arm);
    assert.equal(result.model, body.model);
    assert.equal(result.policyVersion, 'recall-shadow-v3');
    assert.equal(result.error, null);
    assert.ok(result.elapsedMs >= 0);
    assert.equal(result.inputTokens, 170);
    assert.equal(result.outputTokens, 0);
    assert.equal(Object.hasOwn(result, 'request'), false);
    assert.equal(Object.hasOwn(result, 'raw'), false);
  }
  assert.equal(http.mock.callCount(), 2);
});

test('an invalid distribution or HTTP failure produces no decision and keeps the error safe', async t => {
  setDecisionKey(t, 'OPENROUTER_API_KEY', key);
  const responses = [
    Response.json({ answers: { selection: { type: 'choice', choice: 'fits', probabilities: { fits: 1 } } } }),
    Response.json({ error: { message: 'private response ' + key } }, { status: 429 }),
  ];
  t.mock.method(globalThis, 'fetch', async () => responses.shift()!);
  for (const error of ['Incomplete native probability distribution', 'HTTP 429']) {
    const result = await runRecallShadow('meaning-graded', card);
    assert.equal(result.error, error);
    assert.equal(result.selectedId, null);
    assert.equal(result.probabilities, null);
    assert.equal(result.confidence, null);
    assert.doesNotMatch(JSON.stringify(result), /private/);
  }
});

test('a missing provider key returns a safe failure without a request', async t => {
  setDecisionKey(t, 'OPENROUTER_API_KEY');
  const http = t.mock.method(globalThis, 'fetch', async () => assert.fail('Unexpected provider request'));
  const result = await runRecallShadow('meaning-graded', card);
  assert.equal(http.mock.callCount(), 0);
  assert.equal(result.error, 'Missing OPENROUTER_API_KEY');
  assert.equal(result.probabilities, null);
});

test('the deadline aborts the provider request while its response body is pending', async t => {
  setDecisionKey(t, 'OPENAI_API_KEY', key);
  let signal: AbortSignal | undefined;
  t.mock.method(globalThis, 'fetch', async (_url: string, init: RequestInit) => {
    const requestSignal = init?.signal;
    assert.ok(requestSignal);
    signal = requestSignal;
    const body = new ReadableStream({
      start(controller) {
        requestSignal.addEventListener('abort', () => {
          controller.error(new DOMException('Private transport error', 'AbortError'));
        }, { once: true });
      },
    });
    return new Response(body);
  });
  // AbortSignal.timeout uses an unref'ed timer. Keep this fake transport's event loop alive.
  const [result] = await Promise.all([runRecallShadow('meaning-binary', card), setTimeout(recallShadowPolicy.timeoutMs + 10)]);
  assert.equal(signal?.aborted, true);
  assert.equal(result.error, 'Decision timed out');
  assert.equal(result.selectedId, null);
  assert.equal(result.probabilities, null);
});
