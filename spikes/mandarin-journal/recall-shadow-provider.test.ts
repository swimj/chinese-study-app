import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { setTimeout } from 'node:timers/promises';
import { loadRecallCases } from './lookup-experiment/recall-cases.ts';
import { recallQuestion } from './lookup-experiment/recall-questions.ts';
import { recallShadowArms, recallShadowPolicy, runRecallShadow } from './recall-shadow-provider.ts';

const card = loadRecallCases().find(item => item.id === 'reports')!;
const key = 'private-fixture-key';

function setRouterKey(t: TestContext, value?: string) {
  const previous = process.env.OPENROUTER_API_KEY;
  if (value === undefined) delete process.env.OPENROUTER_API_KEY;
  else process.env.OPENROUTER_API_KEY = value;
  t.after(() => {
    if (previous === undefined) delete process.env.OPENROUTER_API_KEY;
    else process.env.OPENROUTER_API_KEY = previous;
  });
}

test('shadow arms use the frozen meaning questions and retain complete decisions and usage', async t => {
  setRouterKey(t, key);
  const graded = { fits: 0.94, typo: 0.01, cue_mismatch: 0.03, miss: 0.02 };
  const binary = { yes: 0.875, no: 0.125 };
  const responses = [{ type: 'noul', noul: binary.yes }, { type: 'choice', choice: 'fits', probabilities: graded }];
  const http = t.mock.method(globalThis, 'fetch', async () => Response.json({
    model: 'liquid/d1-ultra-20261015',
    usage: { input_tokens: 170, output_tokens: 0, cost: 0.00000714 },
    answers: { selection: responses.shift() },
  }));
  assert.deepEqual(recallShadowArms, ['meaning-binary', 'meaning-graded']);
  for (const [index, arm] of recallShadowArms.entries()) {
    const result = await runRecallShadow(arm, card);
    const [url, init] = http.mock.calls[index].arguments;
    const body = JSON.parse(String(init?.body));
    const historical = recallQuestion(arm, card);
    assert.equal(url, 'https://openrouter.ai/api/alpha/decisions');
    assert.equal(body.model, 'liquid/d1-ultra');
    assert.deepEqual(body.state, { passage: '两份报告**毫无关系**。', cue: card.cue, accepted: card.accepted });
    assert.equal(body.questions.selection.instructions, historical.question);
    assert.deepEqual(body.questions.selection.criteria, arm === 'meaning-binary'
      ? { true: historical.options[0].label, false: historical.options[1].label }
      : Object.fromEntries(historical.options.map(({ id, label }) => [id, label])));
    assert.equal(result.arm, arm);
    assert.equal(result.policyVersion, recallShadowPolicy.version);
    assert.equal(result.servedModel, 'liquid/d1-ultra-20261015');
    assert.equal(result.error, null);
    assert.equal(result.elapsedMs >= 0, true);
    assert.equal(result.selectedId, arm === 'meaning-binary' ? 'yes' : 'fits');
    assert.deepEqual(result.probabilities, arm === 'meaning-binary' ? binary : graded);
    assert.equal(result.confidence, arm === 'meaning-binary' ? binary.yes : graded.fits);
    assert.equal(result.inputTokens, 170);
    assert.equal(result.outputTokens, 0);
    assert.equal(result.costUsd, 0.00000714);
    assert.equal(Object.hasOwn(result, 'request'), false);
    assert.equal(Object.hasOwn(result, 'raw'), false);
  }
  assert.equal(http.mock.callCount(), 2);
});

test('an invalid distribution or HTTP failure produces no decision and keeps the error safe', async t => {
  setRouterKey(t, key);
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
  setRouterKey(t);
  const http = t.mock.method(globalThis, 'fetch', async () => assert.fail('Unexpected provider request'));
  const result = await runRecallShadow('meaning-binary', card);
  assert.equal(http.mock.callCount(), 0);
  assert.equal(result.error, 'Missing OPENROUTER_API_KEY');
  assert.equal(result.probabilities, null);
});

test('the deadline aborts the provider request while its response body is pending', async t => {
  setRouterKey(t, key);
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
