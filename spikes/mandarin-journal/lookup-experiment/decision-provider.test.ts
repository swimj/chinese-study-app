import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { runDecision } from './decision-provider.ts';

const state = { before: '这串大蒜', focus: '还', after: '没还。' };
const choice = [{ id: 'A', label: 'hái · still' }, { id: 'B', label: 'huán · return' }, { id: 'C', label: 'No fit' }];
const binary = [{ id: 'yes', label: 'Yes' }, { id: 'no', label: 'No' }];
const question = 'Which label fits this occurrence?';
const key = 'test-fixture-token';

function fixture(t: TestContext, raw: unknown, status = 200) {
  const previous = process.env.OPENROUTER_API_KEY;
  process.env.OPENROUTER_API_KEY = key;
  t.after(() => {
    if (previous === undefined) delete process.env.OPENROUTER_API_KEY;
    else process.env.OPENROUTER_API_KEY = previous;
  });
  return t.mock.method(globalThis, 'fetch', async () => Response.json(raw, { status }));
}

test('the Decisions endpoint preserves option scores, provider confidence, trace and billed usage', async t => {
  const scores = { A: 0.7, B: 0.2, C: 0.1 };
  const raw = { model: 'typesafe/jev-1.14-20261014', provider: 'TypeSafe', usage: { input_tokens: 45, output_tokens: 0, cost: 0.0003 },
    answers: { selection: { type: 'choice', choice: 'A', probabilities: scores, confidence: 0.445 } } };
  const http = fixture(t, raw);
  const row = await runDecision('jev', question, choice, state);
  assert.deepEqual(row.request, {
    model: 'typesafe/jev-1.14', state, questions: { selection: { instructions: question, type: 'choice',
      criteria: Object.fromEntries(choice.map(o => [o.id, o.label])) } },
  });
  assert.equal(http.mock.calls[0].arguments[0], 'https://openrouter.ai/api/alpha/decisions');
  assert.deepEqual(row.raw, raw);
  assert.equal(row.selectedId, 'A');
  assert.deepEqual(row.probabilities, scores);
  assert.equal(row.confidence, 0.7);
  assert.equal(row.providerConfidence, 0.445);
  assert.equal(row.costUsd, 0.0003);
  assert.equal(row.outputTokens, 0);
  assert.equal(row.inputTokens, 45);
  assert.equal(row.upstreamProvider, 'TypeSafe');
  assert.equal(row.servedModel, raw.model);
  assert.equal(row.error, null);
  assert.doesNotMatch(JSON.stringify(row), new RegExp(key));
});

test('native binary returns P(yes) and P(no) and handles ties conservatively', async t => {
  for (const [yes, expected] of [[0.98, 'yes'], [0.5, 'no'], [0, 'no']] as const) {
    const http = fixture(t, { answers: { selection: { type: 'noul', noul: yes } } });
    const input = { ...state, candidate: 'hái · still' };
    const row = await runDecision('pplx-decider-v1.3-free', 'Does this label fit?', binary, input);
    assert.deepEqual(row.request, { model: 'perplexity/pplx-decider-v1.3:free', state: input,
      questions: { selection: { type: 'noul', instructions: 'Does this label fit?', criteria: { true: 'Yes', false: 'No' } } } });
    assert.equal(row.selectedId, expected);
    assert.equal(row.confidence, Math.max(yes, 1 - yes));
    assert.equal(row.providerConfidence, null);
    assert.deepEqual(row.probabilities, { yes, no: 1 - yes });
    http.mock.restore();
  }
});

test('an enum baseline uses the existing router effort, schema, options and occurrence without inventing probabilities', async t => {
  const raw = { choices: [{ finish_reason: 'stop', message: { content: '{"choice":"B"}' } }],
    usage: { prompt_tokens: 141, completion_tokens: 33, cost: 0 } };
  const http = fixture(t, raw);
  const row = await runDecision('flash-lite-minimal', question, choice, state);
  assert.equal(row.error, null);
  assert.equal(row.selectedId, 'B');
  assert.equal(row.probabilities, null);
  assert.equal(row.confidence, null);
  assert.equal(row.providerConfidence, null);
  assert.equal(row.costUsd, 0);
  assert.equal(row.inputTokens, 141);
  assert.equal(row.outputTokens, 33);
  assert.equal(http.mock.callCount(), 1);
  const [url, init] = http.mock.calls[0].arguments;
  assert.equal(url, 'https://openrouter.ai/api/v1/chat/completions');
  const body = JSON.parse(String(init?.body));
  assert.equal(body.model, 'google/gemini-3.5-flash-lite');
  assert.deepEqual(body.reasoning, { effort: 'minimal' });
  assert.deepEqual(body.provider, { sort: 'latency', require_parameters: true });
  assert.deepEqual(body.response_format.json_schema.schema.properties.choice.enum, ['A', 'B', 'C']);
  assert.equal(body.messages[0].content, question);
  assert.deepEqual(JSON.parse(body.messages[1].content), { state, criteria: Object.fromEntries(choice.map(o => [o.id, o.label])) });
});

test('malformed or absent native scores are failures with any measured cost', async t => {
  for (const probabilities of [{ A: 1 }, { A: 0.8, B: 0.3, C: 0 }, { A: 0.5, B: 0.7, C: -0.2 }, { A: 0.2, B: 0.7, C: 0.1 }]) {
    const http = fixture(t, { answers: { selection: { type: 'choice', choice: 'A', probabilities } }, usage: { cost: 0.003 } });
    const row = await runDecision('drex-max', question, choice, state);
    assert.ok(row.error);
    assert.equal(row.selectedId, null);
    assert.equal(row.probabilities, null);
    assert.equal(row.costUsd, 0.003);
    http.mock.restore();
  }
  fixture(t, { answers: { selection: { type: 'choice', choice: 'C' } } });
  const row = await runDecision('drex-max', question, choice, state);
  assert.equal(row.selectedId, null);
  assert.equal(row.error, 'Missing native option probabilities');
  assert.equal(row.probabilities, null);
  assert.equal(row.confidence, null);
  assert.equal(row.costUsd, null);
});

test('HTTP failures preserve the private redacted response and expose only safe status text', async t => {
  for (const arm of ['d1-ultra', 'luna-low'] as const) {
    const http = fixture(t, { error: { message: 'provider echoed ' + key } }, 429);
    const row = await runDecision(arm, question, choice, state);
    assert.equal(row.error, 'HTTP 429');
    assert.deepEqual(row.raw, { error: { message: 'provider echoed [redacted]' } });
    assert.equal(row.selectedId, null);
    assert.equal(http.mock.callCount(), 1);
    assert.doesNotMatch(JSON.stringify(row), new RegExp(key));
    http.mock.restore();
  }
});
