import { tutorTurnView } from '../../history-view.ts';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { replyProvider } from '../provider.ts';
import { fakeProvider, provider, settings, syntheticKey } from './fake-provider.ts';
import { image } from './fixture.ts';

test('worker refuses partial or invalid credentials before connecting, without echoing values', () => {
  assert.equal(replyProvider({}), 'off');
  assert.equal(replyProvider({ JOURNAL_REPLIES: 'synthetic' }), 'synthetic');
  for (const env of [{ OPENAI_API_KEY: syntheticKey }, { JOURNAL_REPLIES: 'openai' },
    { ...settings(), JOURNAL_REPLIES: 'synthetic' }, { JOURNAL_REPLIES: syntheticKey }]) {
    const child = spawnSync(process.execPath, ['hosted/run-worker.ts'], { env, encoding: 'utf8' });
    assert.equal(child.status, 1);
    assert.match(child.stderr, /Error: .*JOURNAL_REPLIES/);
    assert.ok(!(child.stdout + child.stderr).includes(syntheticKey));
  }
});

test('local Agents SDK and hosted requests agree on the same text, history, image and model', async t => {
  const { calls, responses, redirects } = await fakeProvider(t);
  Object.assign(process.env, settings(), { OPENAI_AGENTS_DISABLE_TRACING: '1' });
  delete process.env.OPENAI_BASE_URL;
  delete process.env.JOURNAL_MODEL;
  delete process.env.JOURNAL_CHAT_MODEL;
  const { friendTurn, tutorTurn } = await import('../../tutor.ts');
  const { askOpening, screenshotAskInstructions, voice } = await import('../../reply-prompts.ts');
  const live = provider();
  const history = [{ role: 'user' as const, text: '火车站', source: 'Train' }];
  const context = {
    trigger: 'ask' as const, topic: 'Train', source: 'Train', message: '出口在哪儿？', surface: 'home',
    recentReadings: ['车站 · 请从东门出站。'], tutorHistory: history, chatHistory: history, saved: [],
  };
  const quick = live.prepare({ kind: 'quick', source: context.source, topic: context.topic,
    message: context.message, recentChatTurns: history });
  assert.equal(await friendTurn(context), '我看到了。');
  assert.equal((await quick.send()).answer?.reply, '我看到了。');
  const jpeg = image(7);
  const ask = live.prepare({ kind: 'tutor', trigger: 'ask', surface: 'home', topic: context.topic, piece: null,
    note: context.source, jpeg, recentReadings: context.recentReadings, message: context.message, recentTutorTurns: history.map(tutorTurnView) });
  assert.equal((await tutorTurn({ ...context, earlierImage: { label: 'Original capture', bytes: jpeg } })).reply,
    '出口 means exit.');
  assert.deepEqual((await ask.send()).answer, { reply: '出口 means exit.', action: null });
  assert.equal(calls.length, 4);
  const [friend, hosted, tutor, screenshot] = calls;
  assert.deepEqual([redirects[1], redirects[3]], ['manual', 'manual']);
  assert.deepEqual(hosted, friend);
  assert.equal(screenshot.model, tutor.model);
  assert.deepEqual(screenshot.input, tutor.input);
  for (const request of [tutor, screenshot]) {
    assert.ok(request.instructions.startsWith(voice));
    assert.ok(request.instructions.includes(askOpening));
    assert.ok(request.instructions.endsWith(screenshotAskInstructions));
  }
  assert.doesNotMatch(screenshot.instructions, /lookup_practice|Use recall|Always return a practice action/);
  assert.ok(!('tools' in screenshot));
  responses.push('action');
  assert.equal((await ask.send()).measurement.outcome, 'invalid');
});
