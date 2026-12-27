import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { LookupModelError, lookupPrompt, modelIds, runModel, type LookupInput } from './models.ts';
import { selectReaderSense } from '../src/reading/reader-sense.ts';
import { senseCases } from './sense-cases.ts';

const tap: LookupInput = { kind: 'tap', text: '快走，后来他走进了车站。', start: 6, end: 7 };
const selection: LookupInput = { ...tap, kind: 'selection', end: 9 };
const answer = { span: '走进', pinyin: 'zǒujìn', gloss: 'walk into', chunks: [] };
function responseFor(answerText: string) {
  return { status: 'completed', output: [{ type: 'reasoning' }, {
    type: 'message', content: [{ type: 'output_text', text: answerText }],
  }] };
}

function withProvider(t: TestContext, body: unknown, status = 200) {
  const secret = 'dummy-lookup-key-for-tests';
  for (const name of ['OPENAI_API_KEY', 'OPENROUTER_API_KEY']) {
    const previous = process.env[name];
    process.env[name] = secret;
    t.after(() => { if (previous === undefined) delete process.env[name]; else process.env[name] = previous; });
  }
  return t.mock.method(globalThis, 'fetch', async () => Response.json(body, { status }));
}

test('the contextual lookup marks the occurrence and retains reproducible, credential-free evidence', async (t) => {
  const raw = responseFor(JSON.stringify(answer));
  const fetch = withProvider(t, raw);
  const result = await runModel('strong', tap, '走');
  assert.deepEqual(result.answer, answer);
  assert.deepEqual(result.raw, raw);
  assert.equal(result.model, modelIds.strong);
  assert.equal(result.provider, 'openai');
  assert.deepEqual(result.request.reasoning, { effort: 'medium' });
  assert.ok(result.elapsedMs >= 0);
  const [url, init] = fetch.mock.calls[0].arguments;
  assert.equal(url, 'https://api.openai.com/v1/responses');
  assert.equal(new Headers(init?.headers).has('X-OpenRouter-Metadata'), false);
  assert.deepEqual(JSON.parse(String(init?.body)), result.request);
  assert.equal(result.request.instructions, lookupPrompt);
  assert.deepEqual(JSON.parse(String(result.request.input)), {
    kind: 'tap', before: '快走，后来他', focus: '走', after: '进了车站。', suggestedSpan: '走',
  });
  assert.doesNotMatch(JSON.stringify(result), /dummy-lookup-key/);
});

test('fast arm accepts its configured provider and keeps exact selected text with optional internal groups', async (t) => {
  const expected = { ...answer, span: '走进了', chunks: ['走进', '了'] };
  const output = JSON.stringify(expected);
  const direct = process.env.LOOKUP_FAST_PROVIDER === 'openai';
  const raw = direct ? responseFor(output) : { choices: [{ finish_reason: 'stop', message: { content: output } }] };
  const fetch = withProvider(t, raw);
  const result = await runModel('fast', selection);
  assert.deepEqual(result.answer, expected);
  assert.equal(result.model, modelIds.fast);
  assert.equal(result.provider, direct ? 'openai' : 'openrouter');
  assert.deepEqual(result.request.reasoning, { effort: direct ? 'low' : 'minimal' });
  assert.equal(fetch.mock.callCount(), 1);
  if (!direct) {
    const [url, init] = fetch.mock.calls[0].arguments;
    assert.equal(url, 'https://openrouter.ai/api/v1/chat/completions');
    assert.equal(new Headers(init?.headers).get('X-OpenRouter-Metadata'), 'enabled');
    assert.deepEqual(result.request.provider, { sort: 'latency', require_parameters: true });
    const messages = result.request.messages as { role: string; content: string }[];
    assert.equal(messages[0].content, lookupPrompt);
    assert.equal(JSON.parse(messages[1].content).focus, '走进了');
  }
});

test('both lookup stages send the explicit model and effort through the same OpenRouter route', async t => {
  const target = { model: 'fixture/alternative', effort: 'none' } as const;
  const { occurrence, candidates } = senseCases[0];
  for (const stage of ['context', 'selector'] as const) {
    const content = JSON.stringify(stage === 'context' ? answer : { ref: null });
    const transport = withProvider(t, { choices: [{ finish_reason: 'stop', message: { content } }] });
    if (stage === 'context') await runModel(target, tap);
    else assert.equal(await selectReaderSense(occurrence, candidates, { arm: target }), null);
    const [url, init] = transport.mock.calls[0].arguments;
    assert.equal(url, 'https://openrouter.ai/api/v1/chat/completions');
    const request = JSON.parse(String(init?.body));
    assert.equal(request.model, target.model);
    assert.deepEqual(request.reasoning, { effort: target.effort });
    assert.deepEqual(request.provider, { sort: 'latency', require_parameters: true });
    assert.equal(request.response_format.type, 'json_schema');
    assert.equal(request.response_format.json_schema.name, stage === 'context' ? 'reading_lookup' : 'reader_sense');
    transport.mock.restore();
  }
});

test('rejects an unattached dictionary hit, an edited selection, and non-partitioning chunks', async (t) => {
  for (const [input, invalid, reason] of [
    [tap, { ...answer, span: '快走' }, 'pointed occurrence'],
    [selection, answer, 'selected span'],
    [tap, { ...answer, chunks: ['进', '走'] }, 'reconstruct'],
    [tap, { ...answer, pinyin: ' ' }, 'empty'],
  ] as const) {
    const raw = responseFor(JSON.stringify(invalid));
    const fetch = withProvider(t, raw);
    await assert.rejects(runModel('strong', input), (error: unknown) => {
      assert.ok(error instanceof LookupModelError);
      assert.match(error.message, new RegExp(reason));
      assert.deepEqual(error.raw, raw);
      return true;
    });
    fetch.mock.restore();
  }
});

test('incomplete, refused, and malformed responses retain evidence and prompt no retry', async (t) => {
  for (const raw of [
    { ...responseFor(JSON.stringify(answer)), status: 'incomplete' },
    { status: 'completed', output: [{ type: 'message', content: [{ type: 'refusal', refusal: 'declined' }] }] },
    responseFor('invalid data'),
  ]) {
    const fetch = withProvider(t, raw);
    await assert.rejects(runModel('strong', tap), (error: unknown) => {
      assert.ok(error instanceof LookupModelError);
      assert.deepEqual(error.raw, raw);
      return true;
    });
    assert.equal(fetch.mock.callCount(), 1);
    fetch.mock.restore();
  }
});

test('rejects split surrogate pairs before transport and accepts whole supplementary-plane characters', async (t) => {
  const input: LookupInput = { kind: 'tap', text: '读𠮷字', start: 1, end: 2 };
  const fetch = withProvider(t, responseFor(JSON.stringify({ ...answer, span: '𠮷' })));
  await assert.rejects(runModel('strong', input), /exactly one/);
  assert.equal(fetch.mock.callCount(), 0);
  assert.equal((await runModel('strong', { ...input, end: 3 })).answer.span, '𠮷');
});

test('provider errors keep the failed request and redact an echoed credential', async (t) => {
  const fetch = withProvider(t, { error: 'Invalid key: dummy-lookup-key-for-tests' }, 401);
  await assert.rejects(runModel('strong', tap), (error: unknown) => {
    assert.ok(error instanceof LookupModelError);
    assert.match(error.message, /HTTP 401/);
    assert.deepEqual(error.raw, { error: 'Invalid key: [redacted]' });
    assert.equal(error.request.instructions, lookupPrompt);
    return true;
  });
  assert.equal(fetch.mock.callCount(), 1);
});
