import '../../test/enable-open-writing.ts';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { createActivity } from './activity.ts';

process.env.OPENAI_API_KEY = 'offline-test';
process.env.OPENAI_BASE_URL = 'http://127.0.0.1:1/v1';
process.env.OPENAI_AGENTS_DISABLE_TRACING = '1';
process.env.LOOKUP_FAST_PROVIDER = 'openrouter';
process.env.OPENROUTER_API_KEY = 'offline-router-test';

const { tutorTurn, friendTurn } = await import('../tutor/tutor.ts');
const { FEEDBACK_PROMPT } = await import('../tutor/situations/feedback.ts');
const { runReaderModel } = await import('../reading/reader-model.ts');
const input = {
  trigger: 'ask', message: 'private request content', source: '', surface: 'home',
  saved: [], tutorHistory: [], chatHistory: [],
};

function fixture(t) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  return createActivity(db);
}
function completed(output, tokens) {
  return {
    id: 'r' + tokens, object: 'response', model: 'gpt-5.4-mini-2026-03-17', status: 'completed',
    output, usage: { input_tokens: tokens, output_tokens: 10, input_tokens_details: { cached_tokens: 3 } },
  };
}
function message(text) {
  return { type: 'message', role: 'assistant', id: 'm1', status: 'completed',
    content: [{ type: 'output_text', text, annotations: [] }] };
}
function trace(store) {
  return store.trace(store.report(24).actions[0].id).spans;
}

test('Model activity identifies the prompt used for open-answer feedback', async t => {
  const store = fixture(t);
  const result = { reply: 'Your request is clear.', landed: true, observation: null, callback: null,
    retry: null, valid_alternative: null, ambiguous_cue: null };
  t.mock.method(globalThis, 'fetch', async () => Response.json(completed([message(JSON.stringify(result))], 100)));
  await store.action('Answer practice card', 'answer-1', () => tutorTurn({
    ...input, trigger: 'answer', surface: 'practice', message: '我可以先用英文说吗？',
    source: JSON.stringify({ kind: 'open', format: 'express', prompt: 'Ask to explain your idea in English first.' }),
  }));
  assert.equal(trace(store).find(row => row.kind === 'model')?.label, FEEDBACK_PROMPT);
});

test('Model activity distinguishes ordinary practice and the Daily mix material prompt', async t => {
  const store = fixture(t);
  const practice = { ...input, trigger: 'practice', surface: 'Daily mix' };
  const openWriting = { material: 'none', recentPrompts: [], preferences: [] };
  const result = { reply: '', action: null, everydayQuestion: false };
  t.mock.method(globalThis, 'fetch', async () => Response.json(completed([message(JSON.stringify(result))], 100)));
  await store.action('Prepare practice', 'practice-1', async () => {
    await tutorTurn(practice);
    await tutorTurn({ ...practice, openWriting });
  });
  assert.deepEqual(trace(store).filter(row => row.kind === 'model').map(row => row.label),
    ['practiceGen-v15', 'practiceGen-material-v16']);
});

test('Model activity labels the paired recall and word retry prompts', async t => {
  const { demoTutor } = await import('../practice/practice.ts');
  const store = fixture(t);
  const word = { form: '分心', gloss: 'Get distracted.', previousPrompts: [] };
  const turns = [
    { ...input, trigger: 'correctionLesson', correctionLesson: {
      form: '又', line: '昨天再下雨了。', flawedForm: '再', relatedForms: [], note: 'It rained again.', previousPrompts: [],
    } },
    { ...input, trigger: 'contrastLesson', contrastLesson: {
      forms: ['只', '只是'], focus: 'Add a reservation', encounter: '我只买了一张票。', previousPrompts: [],
    } },
    { ...input, trigger: 'refresh', refresh: { ...word, taughtWith: [] } },
    { ...input, trigger: 'wordVariant', wordVariant: { ...word, original: { prompt: word.gloss, explanation: word.gloss } } },
  ];
  const outputs = turns.map(turn => demoTutor(turn));
  t.mock.method(globalThis, 'fetch', async () => Response.json(completed([message(JSON.stringify(outputs.shift()))], 100)));
  await store.action('Prepare practice', 'paired', async () => {
    for (const turn of turns) await tutorTurn(turn);
  });
  assert.deepEqual(trace(store).filter(row => row.kind === 'model').map(row => row.label),
    ['correctionLesson-v12', 'contrastLesson-v4', 'refresh-v10', 'wordVariant-v8']);
});

test('Model activity distinguishes screenshot routing, direct answers and guided answers without retaining pixels', async t => {
  const store = fixture(t);
  const image = Buffer.from('private synthetic pixels');
  const imageUrl = 'data:image/jpeg;base64,' + image.toString('base64');
  const imageEvidence = { transcription: '本月预算', description: 'Private budget label.' };
  const route = { kind: 'tutor', imageEvidence };
  const requests = [];
  const outputs = [{ capture: route }, { reply: 'This month’s budget.', action: null }, { reply: 'The label is a budget.' }];
  t.mock.method(globalThis, 'fetch', async (_url, init) => {
    requests.push(JSON.parse(init.body));
    return Response.json(completed([message(JSON.stringify(outputs.shift()))], 118));
  });
  await store.action('Home capture', 'picture-1', async () => {
    assert.deepEqual(await tutorTurn({ ...input, image, trigger: 'capture' }), { capture: route });
    await tutorTurn({ ...input, image });
    await tutorTurn({ ...input, image, trigger: 'guidedAsk', captureTask: { intent: 'sense' } });
  });
  assert.equal(requests.length, 3);
  for (const request of requests) {
    assert.equal(request.store, false);
    const content = request.input.find(item => item.role === 'user').content;
    assert.deepEqual(content.map(part => part.type), ['input_text', 'input_image']);
    assert.equal(JSON.parse(content[0].text).message, input.message);
    assert.equal(JSON.parse(content[0].text).image, undefined);
    assert.equal(content[1].image_url, imageUrl);
    assert.equal(content[1].detail, 'high');
  }
  assert.deepEqual(trace(store).filter(row => row.kind === 'model').map(row => [row.label, row.inputTokens]),
    [['capture-v2', 118], ['ask-v8', 118], ['guided-ask-v1', 118]]);
  const recorded = JSON.stringify({ trace: trace(store), report: store.report(24) });
  assert.ok(!recorded.includes(image.toString('base64')));
  assert.doesNotMatch(recorded, /private|本月预算|data:image/i);
  await assert.rejects(tutorTurn({ ...input, image, trigger: 'reflect' }), /Unexpected screenshot/);
});

test('one retry and a recall round trip retain each HTTP attempt and the tool dependencies', async t => {
  const store = fixture(t);
  const responses = [
    Response.json({ error: { message: 'transient private detail' } }, { status: 429, headers: { 'retry-after-ms': '1' } }),
    Response.json(completed([{ type: 'function_call', call_id: 'call_fixture', id: 'f1', name: 'recall',
      arguments: JSON.stringify({ query: 'private lookup', from: 'saved' }), status: 'completed' }], 100)),
    Response.json(completed([message(JSON.stringify({ reply: 'private tutor reply', action: null }))], 240)),
  ];
  t.mock.method(globalThis, 'fetch', async () => {
    const response = responses.shift();
    assert.ok(response, 'unexpected provider request');
    return response;
  });
  await store.action('Ask', 'action-1', () => tutorTurn(input));
  const spans = trace(store);
  assert.deepEqual(spans.map(s => s.kind), ['run', 'model', 'model', 'tool', 'model']);
  const [run, retry, first, tool, second] = spans;
  assert.ok(spans.slice(1).every(s => s.parentId === run.id && s.finishedAt));
  assert.equal(retry.outcome, 'HTTP 429');
  assert.equal(retry.inputTokens, null);
  assert.equal(retry.costUsd, null);
  assert.equal(first.inputTokens, 100);
  assert.equal(first.model, 'gpt-5.4-mini-2026-03-17');
  assert.equal(second.inputTokens, 240);
  assert.equal(second.cachedTokens, 3);
  assert.deepEqual(first.dependsOn, [retry.id]);
  assert.deepEqual(tool.dependsOn, [first.id]);
  assert.equal(tool.reference, 'call_fixture');
  assert.deepEqual(second.dependsOn, [tool.id]);
  assert.doesNotMatch(JSON.stringify(spans), /private/);
});

test('SDK tool validation errors link the producing request to the recovery request', async t => {
  const store = fixture(t);
  // Exercise both the tool schema and the SDK's separate malformed JSON path.
  const args = ['{"query":"private lookup","from":"unknown"}', '{"query":'];
  for (const [index, invalidArgs] of args.entries()) {
    const callId = 'invalid_' + index;
    const responses = [
      completed([{ type: 'function_call', call_id: callId, id: 'f1', name: 'recall',
        arguments: invalidArgs, status: 'completed' }], 100),
      completed([message(JSON.stringify({ reply: 'Recovered', action: null }))], 240),
    ];
    const requests = [];
    const fetch = t.mock.method(globalThis, 'fetch', async (_url, init) => {
      requests.push(JSON.parse(init.body));
      return Response.json(responses.shift());
    });
    const answer = await store.action('Ask', callId, () => tutorTurn(input));
    fetch.mock.restore();
    assert.equal(answer.reply, 'Recovered');
    assert.ok(requests[1].input.some(item => item.type === 'function_call_output' && item.call_id === callId));
    const spans = trace(store);
    assert.deepEqual(spans.map(s => s.kind), ['run', 'model', 'tool', 'model']);
    const [run, first, tool, second] = spans;
    assert.equal(tool.parentId, run.id);
    assert.equal(tool.label, 'recall');
    assert.equal(tool.reference, callId);
    assert.equal(tool.outcome, 'Rejected before execution');
    assert.deepEqual(tool.dependsOn, [first.id]);
    assert.deepEqual(second.dependsOn, [tool.id]);
    assert.doesNotMatch(JSON.stringify(spans), /private/);
  }
});

test('a failed usage write cannot cause the SDK to retry a completed billable request', async t => {
  const store = fixture(t);
  store.db.exec("CREATE TRIGGER reject_usage BEFORE UPDATE OF costUsd ON activity_spans BEGIN SELECT RAISE(FAIL, 'broken meter'); END;");
  const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json(
    completed([message(JSON.stringify({ reply: 'Completed', action: null }))], 42),
  ));
  const answer = await store.action('Ask', 'meter-broken', () => tutorTurn(input));
  assert.equal(answer.reply, 'Completed');
  assert.equal(fetch.mock.callCount(), 1);
});

test('streamed chat displays deltas and meters its terminal response once', async t => {
  const store = fixture(t);
  const terminal = { ...completed([message('你好。')], 50), model: 'gpt-6.1-terra' };
  const events = [
    { type: 'response.output_text.delta', delta: '你好。', item_id: 'm1', output_index: 0 },
    { type: 'response.completed', response: terminal },
  ];
  const image = Buffer.from('chat picture');
  t.mock.method(globalThis, 'fetch', async (_url, init) => {
    const request = JSON.parse(init.body);
    assert.equal(request.model, terminal.model);
    assert.equal(request.stream, true);
    const content = request.input.find(item => item.role === 'user').content;
    assert.equal(content[1].image_url, 'data:image/jpeg;base64,' + image.toString('base64'));
    return new Response(events.map(event => 'data: ' + JSON.stringify(event) + '\n\n').join(''),
      { headers: { 'content-type': 'text/event-stream' } });
  });
  const deltas = [];
  const answer = await store.action('Chat', 'chat-1', () => friendTurn({ ...input, image }, delta => deltas.push(delta)));
  assert.equal(answer, '你好。');
  assert.deepEqual(deltas, ['你好。']);
  const calls = store.report(24).calls;
  assert.equal(calls.length, 1);
  assert.equal(calls[0].inputTokens, 50);
  assert.equal(calls[0].costSource, 'estimated');
  assert.equal(calls[0].model, terminal.model);
  assert.equal(calls[0].outcome, 'ok');
});

test('reader records provider-reported cost even when the application rejects the answer', async t => {
  const store = fixture(t);
  t.mock.method(globalThis, 'fetch', async () => Response.json({
    model: 'reader-fixture', usage: { prompt_tokens: 35, completion_tokens: 4, cost: 0.002 },
    choices: [{ finish_reason: 'stop', message: { content: 'private invalid answer' } }],
  }));
  await assert.rejects(store.action('Lookup', 'tap-1', () => runReaderModel('fast', {
    prompt: 'private instructions', message: input.message,
    format: { name: 'reader_sense', strict: true, schema: {} }, parse: JSON.parse, maxTokens: 100,
  })));
  const [call] = store.report(24).calls;
  assert.equal(call.label, 'Sense selection');
  assert.equal(call.provider, 'openrouter');
  assert.equal(call.model, 'reader-fixture');
  assert.equal(call.inputTokens, 35);
  assert.equal(call.costUsd, 0.002);
  assert.equal(call.costSource, 'reported');
  assert.equal(call.outcome, 'Invalid response');
  assert.doesNotMatch(JSON.stringify(call), /private/);
});

test('failed and interrupted chat streams close their attempt, preserving any terminal usage', async t => {
  const store = fixture(t);
  const failed = { ...completed([], 22), status: 'failed', error: { code: 'server_error', message: 'fixture failure' } };
  const streams = [
    'data: ' + JSON.stringify({ type: 'response.failed', response: failed }) + '\n\n',
    'data: ' + JSON.stringify({ type: 'response.output_text.delta', item_id: 'm1', output_index: 0, delta: '你' }) + '\n\n',
  ];
  t.mock.method(globalThis, 'fetch', async () => new Response(streams.shift(), { headers: { 'content-type': 'text/event-stream' } }));
  for (const reference of ['failed', 'interrupted']) {
    await assert.rejects(store.action('Chat', reference, () => friendTurn(input, () => {})));
  }
  const [interrupted, terminal] = store.report(24).calls;
  assert.ok(interrupted.finishedAt && terminal.finishedAt);
  assert.equal(interrupted.inputTokens, null);
  assert.equal(interrupted.outcome, 'error');
  assert.equal(terminal.inputTokens, 22);
  assert.equal(terminal.outcome, 'failed');
});

for (const failure of ['schema-invalid', 'unreadable', 'incomplete']) {
  test('practice preparation through the SDK handles ' + failure + ' output', async t => {
    const { openJournal } = await import('../journal.ts');
    const { upsertTarget } = await import('../storage/record.ts');
    const { demoCuration } = await import('../tools/demo-curation.ts');
    const root = mkdtempSync(join(tmpdir(), 'journal-sdk-repair-'));
    const path = join(root, 'fixture.sqlite');
    const requests = [];
    const action = { kind: 'practice', title: 'Restore', detail: 'Data', exercise: {
      kind: 'recall', prompt: 'Restore corrupted data.', choices: [], answer: '修复', accepted: [], explanation: 'Repair.',
    } };
    const draft = { action }; // Missing the required reply.
    t.mock.method(globalThis, 'fetch', async (_url, init) => {
      requests.push(JSON.parse(init.body));
      const output = requests.length > 1 ? JSON.stringify({ reply: '', action })
        : failure === 'unreadable' ? '{' : JSON.stringify(draft);
      const response = completed([message(output)], 100);
      if (failure === 'incomplete') response.status = 'incomplete';
      return Response.json(response);
    });
    const db = new DatabaseSync(path);
    const store = createActivity(db);
    const journal = openJournal(path, { mode: 'live', tutor: tutorTurn, compare: input => demoCuration(input) }, store);
    t.after(() => { journal.close(); db.close(); rmSync(root, { recursive: true }); });
    upsertTarget(db, { form: '修复', origin: 'noticed', at: new Date().toISOString() });
    for (let i = 0; i < 200 && journal.busy(); i++) await new Promise(resolve => setImmediate(resolve));
    assert.equal(journal.busy(), false);
    const row = db.prepare('SELECT status, attempts, card FROM curation_preparations').get();
    if (failure === 'incomplete') {
      assert.equal(requests.length, 1);
      assert.equal(row.status, 'deferred');
      assert.deepEqual(JSON.parse(row.attempts).map(a => a.step), ['exercise']);
      return;
    }
    assert.equal(requests.length, 2);
    const payloads = requests.map(r => JSON.parse(r.input.find(item => item.role === 'user').content));
    assert.equal(payloads[0].preparationRetry, undefined);
    const retry = payloads[1].preparationRetry;
    assert.equal(retry.step, 'exercise');
    assert.match(retry.reason, failure === 'schema-invalid' ? /schema.*reply/ : /No readable JSON/);
    if (failure === 'schema-invalid') assert.deepEqual(retry.rejectedDraft, draft);
    else assert.ok(!('rejectedDraft' in retry));
    assert.equal(row.status, 'ready');
    const { writing } = JSON.parse(row.card);
    const jobId = JSON.parse(row.attempts).at(-1).activitySpanId;
    const run = db.prepare("SELECT label FROM activity_spans WHERE parentId=? AND kind='run'").get(jobId);
    assert.equal(writing.writerVersion, run.label);
    assert.doesNotMatch(JSON.stringify(requests), /writerVersion|writtenAt/);
  });
}

test('context and chat overrides are independent of each other and the shared model settings', async t => {
  const terra = 'gpt-6.1-terra';
  const sol = 'gpt-6.2-sol';
  const original = process.env;
  t.after(() => { process.env = original; });
  t.mock.method(globalThis, 'fetch', async (_url, init) => {
    const { model } = JSON.parse(init.body);
    return Response.json({ ...completed([message('好。')], 10), model });
  });
  for (const [settings, context, chat] of [
    [{}, terra, terra],
    [{ LOOKUP_CONTEXT_MODEL: sol }, sol, terra],
    [{ JOURNAL_CHAT_MODEL: sol }, terra, sol],
  ]) {
    process.env = { ...original, LOOKUP_CONTEXT_MODEL: '', JOURNAL_CHAT_MODEL: '',
      LOOKUP_STRONG_MODEL: 'growth-model', JOURNAL_MODEL: 'tutor-model', ...settings };
    // A fresh module instance reads the settings as it would after a restart.
    const key = context + '-' + chat;
    const reader = await import('../reading/reader-model.ts?' + key);
    const tutor = await import('../tutor/tutor.ts?' + key);
    assert.equal(reader.modelIds.strong, 'growth-model');
    const lookup = await reader.runReaderModel('context', {
      prompt: 'test', message: 'test', format: { name: 'reading_lookup', strict: true, schema: {} },
      parse: text => text, maxTokens: 10,
    });
    assert.equal(lookup.request.model, context);
    assert.equal(tutor.TUTOR_MODEL, 'tutor-model');
    const store = fixture(t);
    await store.action('Talk', key, () => tutor.friendTurn(input));
    assert.equal(trace(store).find(span => span.kind === 'model').model, chat);
  }
});

test('Talk and Tutor receive labelled earlier images without putting images or replies in Model activity', async t => {
  const store = fixture(t);
  const image = Buffer.from('private current picture');
  const earlierImage = { label: 'Earlier image from turn 1 of 2', bytes: Buffer.from('private earlier picture') };
  const requests = [];
  t.mock.method(globalThis, 'fetch', async (_url, init) => {
    const request = JSON.parse(init.body);
    requests.push(request);
    const reply = '还剩五十元。';
    const text = request.text?.format?.type === 'json_schema' ? JSON.stringify({ reply, action: null }) : reply;
    return Response.json(completed([message(text)], 118));
  });
  await store.action('Conversation', 'picture-2', async () => {
    for (const answer of [friendTurn, tutorTurn]) {
      await answer({ ...input, earlierImage, image });
      await answer({ ...input, earlierImage });
    }
  });
  assert.equal(requests.length, 4);
  for (const [i, request] of requests.entries()) {
    assert.equal(request.store, false);
    assert.equal(request.model, i < 2 ? 'gpt-6.1-terra' : 'gpt-6.2-sol');
    const parts = request.input.find(item => item.role === 'user').content;
    assert.equal(JSON.parse(parts[0].text).message, input.message);
    assert.equal(parts[1].text, earlierImage.label);
    assert.equal(parts[2].image_url, 'data:image/jpeg;base64,' + earlierImage.bytes.toString('base64'));
    assert.equal(parts.length, i % 2 === 0 ? 5 : 3);
    if (i % 2 === 0) {
      assert.match(parts[3].text, /latest message/);
      assert.equal(parts[4].image_url, 'data:image/jpeg;base64,' + image.toString('base64'));
    }
  }
  const recorded = JSON.stringify({ trace: trace(store), report: store.report(24) });
  assert.doesNotMatch(recorded, /private|还剩五十元|data:image/i);
  for (const bytes of [image, earlierImage.bytes]) assert.ok(!recorded.includes(bytes.toString('base64')));
  await assert.rejects(tutorTurn({ ...input, earlierImage, trigger: 'notice' }), /Unexpected earlier image/);
});
