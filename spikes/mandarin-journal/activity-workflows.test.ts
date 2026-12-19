import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { demoCuration } from './demo-curation.ts';
import { seedCatalogue } from './test/queued.ts';
import { decisionResponse, stubDecision } from './test/decision-client.ts';
import { activityStep, createActivity } from './activity.ts';
import { openJournal } from './journal.ts';
import { demoFriend, demoTutor } from './practice.ts';
import { events } from './record.ts';
import { openReaderCatalog } from './reader-catalog.ts';
import { startReaderGrowth } from './reader-growth-queue.ts';
import { readerLedger } from './reader-ledger.ts';
import { createLookupService } from './reader-lookup-service.ts';
import { readerWorkflow } from './reader-workflow.ts';
import type { TurnContext } from './tutor.ts';

const backend = {
  mode: 'demo' as const,
  tutor: async (ctx: TurnContext) => activityStep('model', ctx.trigger, async () => demoTutor(ctx)),
  friend: async (ctx: TurnContext) => demoFriend(ctx),
};

async function settled(done: () => boolean) {
  const deadline = Date.now() + 3000;
  while (!done() && Date.now() < deadline) await delay(5);
  assert.ok(done());
}

test('word intake after restart and its media work belong to the original action, including after receipt replay', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'activity-journal-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, 'journal.sqlite');
  const add = { type: 'addWord' as const, id: randomUUID(), text: '鸟食' };
  const first = createActivity(new DatabaseSync(path));
  const original = openJournal(path, backend, first);
  await first.action('Add word', add.id, () => original.act(add));
  const originalId = first.report(24).actions.find(row => row.reference === add.id)!.id;
  original.close();
  first.db.close();

  const activity = createActivity(new DatabaseSync(path));
  const journal = openJournal(path, backend, activity);
  try {
    await activity.action('Add word', add.id, () => journal.act(add));
    await settled(() => !journal.busy());
    const { spans } = activity.trace(originalId)!;
    const jobs = spans.filter(span => span.kind === 'job');
    const word = jobs.find(span => span.label === 'Word intake')!;
    const media = jobs.find(span => span.label === 'Media consideration')!;
    assert.equal(jobs.length, 2);
    assert.equal(word.parentId, originalId);
    assert.equal(word.reference, add.id);
    assert.equal(word.outcome, 'Applied');
    assert.equal(media.parentId, word.id);
    assert.equal(media.outcome, 'Attached');
    assert.deepEqual(spans.filter(span => span.kind === 'model').map(span => [span.label, span.parentId]), [
      ['wordIntake', word.id], ['admit', word.id], ['mediaConsider', media.id],
    ]);
    const replay = activity.report(24).actions.find(action => action.reference === add.id && action.id !== originalId)!;
    assert.equal(replay.outcome, 'Receipt replay');
    assert.equal(replay.callCount, 0);
    assert.equal(JSON.stringify(activity.trace(originalId)).includes(add.text), false);

    const reused = { ...add, id: randomUUID() };
    await activity.action('Add word', reused.id, () => journal.act(reused));
    const row = activity.report(24).actions.find(action => action.reference === reused.id)!;
    assert.equal(row.callCount, 1, 'a reused word still gets a fresh admission judgment');
    assert.equal(row.outcome, 'Reused');
  } finally {
    journal.close();
    activity.db.close();
  }
});

test('a pending external review resumes under its capture, with word intake and admission linked to it', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'activity-external-review-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, 'journal.sqlite');
  const activity = createActivity(new DatabaseSync(path));
  t.after(() => activity.db.close());
  const capture = {
    type: 'externalLearningMoment' as const, id: randomUUID(), title: 'Meaning of 报备', forms: ['报备'],
    learnerQuote: 'What does 报备 mean?', difficulty: 'Understanding a word in a notice.', explicitSave: false,
  };
  const original = openJournal(path, backend, activity);
  await activity.action('Save tutoring moment from ChatGPT', capture.id, () => original.act(capture));
  original.close();
  const journal = openJournal(path, backend, activity);
  t.after(() => journal.close());
  await settled(() => !journal.busy());
  const action = activity.report(24).actions.find(row => row.reference === capture.id)!;
  const { spans } = activity.trace(action.id)!;
  const review = spans.find(span => span.kind === 'job' && span.label === 'External tutor review')!;
  const intake = spans.find(span => span.kind === 'job' && span.label === 'Word intake')!;
  assert.equal(review.parentId, action.id);
  assert.equal(review.reference, capture.id);
  assert.equal(intake.parentId, review.id);
  assert.equal(spans.find(span => span.label === 'externalTriage')?.parentId, review.id);
  assert.equal(spans.find(span => span.label === 'admit')?.parentId, intake.id);
});

test('a checked catalog lookup and its separately scheduled growth retain the decision reference', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'activity-reader-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, 'reader.sqlite');
  const activity = createActivity(new DatabaseSync(path));
  t.after(() => activity.db.close());
  const ledger = readerLedger(path);
  const catalog = openReaderCatalog(path);
  // Leave the work pending so a new worker must restore it from disk.
  const http = stubDecision(t, () => decisionResponse({ type: 'noul', noul: 0.9 }));
  const flow = readerWorkflow(ledger, createLookupService({ contextEnabled: false }),
    () => [{ id: 'p', text: '小小的报刊亭。' }], () => {}, activity);
  const ref = randomUUID();
  const decision = await activity.action('Reader lookup', ref, () =>
    flow.prepareLookup({ documentId: 'example', blockId: 'p', kind: 'tap', start: 4, end: 5 }).run());
  assert.equal(decision.route, 'catalog');
  activity.lookupShown(decision.id, 28);
  const { lookupLatency } = activity.report(24);
  assert.equal(lookupLatency.count, 1);
  assert.equal(lookupLatency.slowest[0].route, 'Decision → Catalog');
  assert.equal(http.mock.callCount(), 1);
  assert.equal(lookupLatency.stages.decisionMs.count, 1);
  assert.equal(lookupLatency.slowest[0].timings.clientMs, 28);
  assert.equal(lookupLatency.stages.selectorMs.count, 0);
  startReaderGrowth(readerLedger(path), catalog, activity);
  await settled(() => Boolean(catalog.receipt(decision.id)));
  const action = activity.report(24).actions.find(row => row.reference === ref)!;
  assert.equal(action.outcome, 'catalog');
  assert.equal(action.callCount, 1);
  assert.equal(catalog.receipt(decision.id)!.instantMatch, undefined);
  const trace = activity.trace(action.id)!;
  assert.deepEqual(trace.lookup?.gesture, {
    target: { kind: 'tap', text: '刊', blockId: 'p', endBlockId: 'p', start: 4, end: 5 },
    lexMatch: { form: '报刊亭', start: 3, end: 6 }, localReason: 'single-reading-and-gloss',
  });
  const [call, growth] = trace.spans;
  assert.deepEqual(call.lookupCall, {
    presentation: { window: 'sentence', format: 'inline' },
    context: { before: '小小的', focus: '报刊亭', after: '。', truncated: false },
    options: [{ id: 'yes', label: 'Yes', senseId: 'stand', candidate: 'bàokāntíng — newsstand' },
      { id: 'no', label: 'No', senseId: null }],
  });
  assert.deepEqual([call.kind, call.reference, call.model, call.outcome], ['model', 'reader_decision', 'liquid/d1-ultra', 'accepted']);
  assert.deepEqual([growth.parentId, growth.phase, growth.reference, growth.outcome],
    [action.id, 'background', decision.id, 'linked']);
});

test('fallback and recheck trace the actual request at each model call', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'reader-call-inputs-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const activity = createActivity(new DatabaseSync(':memory:'));
  t.after(() => activity.db.close());
  const previousKey = process.env.OPENAI_API_KEY;
  process.env.OPENAI_API_KEY = 'context-test-key';
  t.after(() => {
    if (previousKey === undefined) delete process.env.OPENAI_API_KEY;
    else process.env.OPENAI_API_KEY = previousKey;
  });
  const contextAnswer = () => Response.json({ status: 'completed', output: [{ type: 'message', content: [
    { type: 'output_text', text: JSON.stringify({ span: '泡沫', pinyin: 'pàomò', gloss: 'suds', chunks: [] }) },
  ] }] });
  const responses = [
    decisionResponse({ type: 'choice', choice: 'A', probabilities: { A: 1, B: 0, C: 0 } }),
    contextAnswer(),
    decisionResponse({ type: 'choice', choice: 'C', probabilities: { A: 0, B: 0, C: 1 } }),
    contextAnswer(),
  ];
  const transport = stubDecision(t, () => { const next = responses.shift(); assert.ok(next); return next; });
  const passage = { id: 'p', text: '水开了。肥皂泡沫。关水吧。' };
  const flow = readerWorkflow(readerLedger(join(dir, 'fixture.sqlite')), createLookupService(),
    () => [passage], () => {}, activity);
  const start = passage.text.indexOf('沫');
  const tap = { documentId: 'doc', blockId: 'p', kind: 'tap', start, end: start + 1 };
  const quick = await activity.action('Reader lookup', 'quick', () => flow.prepareLookup(tap).run());
  assert.equal(quick.route, 'catalog');
  await activity.action('Check lookup in context', 'recheck', () => flow.prepareLookup({ previousDecisionId: quick.id }).run());
  await activity.action('Reader lookup', 'fallback', () => flow.prepareLookup(tap).run());
  assert.equal(transport.mock.callCount(), 4);
  const report = activity.report(1);
  assert.ok(!JSON.stringify(report).includes(passage.text.slice(0, 4)));
  const modelCalls = (ref: string) => activity.trace(report.actions.find(row => row.reference === ref)!.id)!
    .spans.filter(span => span.kind === 'model');
  const [catalog] = modelCalls('quick');
  const { state, questions } = JSON.parse(String(transport.mock.calls[0].arguments[1]?.body));
  assert.deepEqual(state, { passage: '肥皂**泡沫**。' });
  assert.deepEqual(catalog.lookupCall?.presentation, { window: 'sentence', format: 'inline' });
  assert.deepEqual(catalog.lookupCall?.context, { before: '肥皂', focus: '泡沫', after: '。', truncated: false });
  const menu = catalog.lookupCall!.options!;
  assert.deepEqual(menu.map(option => [option.id, option.senseId]), [['A', '泡沫/0'], ['B', '泡沫/1'], ['C', null]]);
  assert.deepEqual(menu.map(option => option.label), Object.values(questions.selection.criteria));
  assert.match(menu[0].label, /^pàomò — Foam or lather/);
  assert.equal(menu[2].label, 'None fits');
  const recheck = modelCalls('recheck');
  const fallback = modelCalls('fallback');
  assert.deepEqual(recheck.map(call => call.reference), ['reading_lookup']);
  assert.deepEqual(fallback.map(call => call.reference), ['reader_decision', 'reading_lookup']);
  assert.deepEqual(fallback[0].lookupCall, catalog.lookupCall);
  for (const [call, index] of [[recheck[0], 1], [fallback[1], 3]] as const) {
    const { input } = JSON.parse(String(transport.mock.calls[index].arguments[1]?.body));
    const { before, focus, after, suggestedSpan } = JSON.parse(input);
    assert.deepEqual(call.lookupCall, { context: { before, focus, after, suggestedSpan, truncated: false } });
    assert.equal(before + focus + after, passage.text);
    assert.equal(focus, '沫');
    assert.equal(suggestedSpan, '泡沫');
  }
});

test('local-only traces preserve cross-block selections and explain a disputed tap boundary', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'reader-gesture-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const activity = createActivity(new DatabaseSync(':memory:'));
  t.after(() => activity.db.close());
  const service = createLookupService({ decisionEnabled: false, contextEnabled: false });
  const flow = readerWorkflow(readerLedger(join(dir, 'fixture.sqlite')), service,
    () => [{ id: 'first', text: '研究生命' }, { id: 'last', text: '起源。' }], () => {}, activity);
  const lookup = async (target: { kind: 'tap' | 'selection'; start: number; end: number; endBlockId?: string }) => {
    await activity.action('Reader lookup', target.kind, () =>
      flow.prepareLookup({ documentId: 'example', blockId: 'first', ...target }).run());
    const action = activity.report(1).actions.find(row => row.reference === target.kind)!;
    const trace = activity.trace(action.id)!;
    assert.equal(trace.spans.length, 0);
    return trace.lookup?.gesture;
  };
  assert.deepEqual(await lookup({ kind: 'selection', start: 2, endBlockId: 'last', end: 2 }), {
    target: { kind: 'selection', text: '生命\n起源', start: 2, end: 2, blockId: 'first', endBlockId: 'last' },
    lexMatch: null, localReason: 'no-exact-entry',
  });
  assert.deepEqual(await lookup({ kind: 'tap', start: 2, end: 3 }), {
    target: { kind: 'tap', text: '生', start: 2, end: 3, blockId: 'first', endBlockId: 'first' },
    lexMatch: null, localReason: 'competing-boundaries',
  });
});

for (const [label, source] of [
  ['Practice', { kind: 'practice', cardId: 'lesson', part: 'beat-1' }],
  ['Tutor', { kind: 'tutor', messageId: 'reply' }],
  ['Talk', { kind: 'chat', threadId: 'conversation', messageId: 'turn' }],
] as const) test(label + ' lookup passes the source sentence to the decision and preserves it through recheck and flag', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'practice-lookup-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, 'practice.sqlite');
  const activity = createActivity(new DatabaseSync(path));
  t.after(() => activity.db.close());
  const journal = openJournal(path, backend, activity);
  t.after(() => journal.close());
  const ledger = readerLedger(path);
  const catalog = openReaderCatalog(path);
  const input = { text: '小小的报刊亭。我常去那里。', kind: 'tap' as const, start: 4, end: 5 };
  const http = stubDecision(t, () => decisionResponse({ type: 'noul', noul: 0.95 }));
  const service = createLookupService({ contextEnabled: true, async context(_arm, received) {
    assert.deepEqual(received, input);
    return { provider: 'openai', model: 'test', elapsedMs: 1, raw: {}, request: { instructions: 'test' },
      answer: { span: '报刊亭', gloss: 'the little newsstand', pinyin: 'bàokāntíng', chunks: [] } };
  } });
  const flow = readerWorkflow(ledger, service, () => assert.fail('unexpected reading document request'),
    startReaderGrowth(ledger, catalog, activity), activity);
  const actionsBefore = events(activity.db);
  const attemptsBefore = journal.get().attempts;
  const run = (payload: unknown) => {
    const lookup = flow.prepareLookup(payload);
    return activity.action(lookup.label, randomUUID(), lookup.run);
  };
  const quick = await run({ source, ...input });
  assert.equal(quick.route, 'catalog');
  assert.equal(JSON.parse(String(http.mock.calls[0].arguments[1]?.body)).state.passage, '小小的**报刊亭**。');
  assert.equal(quick.canCheckContext, true);
  const checked = await run({ previousDecisionId: quick.id });
  assert.equal(checked.route, 'context');
  const flag = flow.prepareFlag(checked.id);
  await activity.action(flag.label, checked.id, async () => flag.run());
  await settled(() => Boolean(catalog.receipt(quick.id)) && Boolean(catalog.receipt(checked.id)?.flagged));
  assert.equal(catalog.receipt(quick.id)?.outcome, 'linked');
  for (const id of [quick.id, checked.id]) {
    const row = ledger.get(id);
    assert.ok(row && 'source' in row);
    assert.deepEqual(row.source, source);
    assert.deepEqual(row.input, input);
  }
  assert.equal(ledger.get(checked.id)?.feedback?.type, 'marked_wrong');
  const actions = activity.report(1).actions;
  for (const actionLabel of [label + ' lookup', 'Check ' + label.toLowerCase() + ' lookup in context']) {
    const action = actions.find(a => a.label === actionLabel);
    assert.ok(action);
    const gesture = activity.trace(action.id)?.lookup?.gesture;
    assert.deepEqual(gesture?.target, { kind: 'tap', text: '刊', start: 4, end: 5, source,
      context: { before: '小小的报', focus: '刊', after: '亭。我常去那里。', truncated: false } });
    assert.deepEqual(gesture?.lexMatch, { form: '报刊亭', start: 3, end: 6 });
  }
  assert.ok(actions.some(a => a.label === 'Flag ' + label.toLowerCase() + ' lookup'));
  assert.deepEqual(events(activity.db), actionsBefore);
  assert.deepEqual(journal.get().attempts, attemptsBefore);
});

test('a pass counts its reading admission, comparison and card writers once', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'activity-admission-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, 'journal.sqlite');
  const ledger = readerLedger(path);
  for (const documentId of ['article', 'essay']) ledger.record({
    documentId, blockId: 'p', endBlockId: 'p', sourceEnd: 1, startedAt: new Date().toISOString(),
    input: { kind: 'tap', text: '散场以后，我们一起回家。', start: 0, end: 1 },
    result: { start: 0, end: 2, route: 'context', evidence: { selectedSenseId: null },
      answer: { span: '散场', pinyin: 'sànchǎng', gloss: 'The show ends.' } },
  });
  using db = new DatabaseSync(path);
  const activity = createActivity(db);
  function metered<T>(label: string, result: T) {
    return activityStep('model', label, async span => {
      span.usage({ usage: { cost: 0.125 } });
      return result;
    }, { provider: 'openrouter' });
  }
  const journal = openJournal(path, { ...backend,
    tutor: ctx => metered(ctx.trigger, demoTutor(ctx)),
    compare: async input => metered('Compare', await demoCuration(input)),
  }, activity);
  try {
    await settled(() => !journal.busy());
    const { actions, summary, behaviors } = activity.report(1);
    assert.deepEqual(actions.map(a => a.label), ['Curate practice · on restart']);
    const { action, spans } = activity.trace(actions[0].id)!;
    const jobs = spans.filter(s => s.kind === 'job');
    const admission = jobs.find(s => s.label === 'Reading admission')!;
    assert.equal(admission.reference, action.reference);
    assert.equal(spans.find(s => s.label === 'admit')?.parentId, admission.id);
    const lesson = jobs.find(s => s.label === 'Prepare curated practice · lesson 散场')!;
    assert.equal(spans.find(s => s.label === 'teach')?.parentId, lesson.id);
    const calls = spans.filter(s => s.kind === 'model');
    assert.deepEqual(calls.map(s => s.label), ['admit', 'Compare', 'teach', 'practice']);
    assert.ok(calls.every(s => s.phase === 'background'));
    const total = [4, 0.5];
    assert.deepEqual([action.callCount, action.knownUsd], total);
    assert.deepEqual([summary.calls, summary.knownUsd], total);
    assert.deepEqual(behaviors.map(b => [b.calls, b.knownUsd]), [total]);
  } finally { journal.close(); }
});

test('curation and generation run as background jobs while notices follow their event', async () => {
  const activity = createActivity(new DatabaseSync(':memory:'));
  let generated = 0;
  const journal = openJournal(':memory:', {
    ...backend,
    compare: input => activityStep('model', 'Compare practice', () => demoCuration(input)),
    async tutor(ctx) {
      if (ctx.trigger !== 'practice') return backend.tutor(ctx);
      return activityStep('model', 'Generate exercise', async () => ({
        reply: 'Try a new exercise.',
        action: { kind: 'practice' as const, title: 'Exercise', detail: 'Review.',
          exercise: { kind: 'open' as const, format: 'question' as const, prompt: ++generated + '：周末你打算做什么？', choices: [],
            answer: '我想去散步。', accepted: [], explanation: 'Reply about your plans.' } },
      }));
    },
  }, activity);
  const act = (a: Parameters<typeof journal.act>[0]) => a.type === 'answer' ? journal.act(a)
    : activity.action(a.type, a.id, () => journal.act(a));
  const trace = (ref: string) => {
    const row = activity.report(24).actions.find(root => root.reference === ref)!;
    return activity.trace(row.id)!;
  };
  try {
    await settled(() => !journal.busy());
    for (const place of ['公园', '河边', '广场', '学校', '超市', '商场', '湖边', '郊外'])
      await act({ type: 'chat', id: randomUUID(), message: '我想去' + place + '透透气。', source: '' });
    await journal.curate();
    const before = generated;
    assert.ok(before > 1, 'the pool prepared several cards');
    assert.ok(activity.db.prepare("SELECT 1 FROM curation_preparations WHERE status='selected'").get(),
      'more selections remain available for a top-up');
    const comparison = activity.report(24).calls.find(call => call.label === 'Compare practice')!;
    assert.equal(comparison.phase, 'background');
    assert.equal(activity.trace(comparison.actionId)!.spans.find(s => s.id === comparison.parentId)?.label, 'Curate practice');
    const start = randomUUID();
    await act({ type: 'practice', id: start, mode: 'Daily mix' });
    await settled(() => !journal.busy());
    assert.equal(trace(start).action.callCount, 0, 'the prepared exercise needs no foreground generation');
    const card = journal.get().practice.card!;
    await assert.rejects(act({ type: 'reveal', id: randomUUID(), cardId: card.id }));
    assert.equal(journal.get().attempts.length, 0);
    const answer = randomUUID();
    await act({ type: 'answer', id: answer, cardId: card.id, answer: '我想去散步。' });
    const next = randomUUID();
    await act({ type: 'next', id: next, cardId: card.id });
    await settled(() => !journal.busy());
    assert.ok(trace(answer).spans.some(s => s.kind === 'model' && s.phase === 'foreground'));
    assert.ok(trace(answer).spans.some(s => s.label === 'Language notice' && s.phase === 'background'));
    assert.equal(trace(next).action.callCount, 0);
    for (let i = 2; generated === before && i < before; i++) {
      const current = journal.get().practice.card!;
      await act({ type: 'answer', id: randomUUID(), cardId: current.id, answer: '我想去散步。' });
      await act({ type: 'next', id: randomUUID(), cardId: current.id });
      await settled(() => !journal.busy());
    }
    assert.ok(generated > before, 'practice replenished the pool');
    const calls = activity.report(24).calls.filter(call => call.label === 'Generate exercise');
    assert.equal(calls.length, generated);
    for (const call of calls) {
      const job = activity.trace(call.actionId)!.spans.find(s => s.id === call.parentId)!;
      assert.equal(call.phase, 'background');
      assert.equal(call.actionId, comparison.actionId);
      assert.match(job.label, /^Prepare curated practice · direct (Learner line [0-9]+|Start a fresh everyday conversation)/);
      assert.ok(activity.db.prepare('SELECT 1 FROM curation_preparations WHERE decision=?').get(job.reference));
    }

    const question = randomUUID();
    await act({ type: 'tutor', id: question, message: 'What does this mean?', surface: 'home', source: '' });
    await settled(() => !journal.busy());
    const asked = trace(question);
    const job = asked.spans.find(span => span.kind === 'job' && span.label === 'Language notice')!;
    assert.deepEqual([job.reference, job.parentId, job.outcome], [question, asked.action.id, 'Applied']);
    assert.ok(asked.spans.some(s => s.label === 'notice' && s.parentId === job.id));
  } finally {
    journal.close();
    activity.db.close();
  }
});

test('a slow reveal hook belongs to its attempt, even when a receipt or the same card is replayed', { timeout: 6000 }, async () => {
  const activity = createActivity(new DatabaseSync(':memory:'));
  let releaseFirst!: () => void;
  let releaseSecond!: () => void;
  const firstHook = new Promise<void>((resolve) => (releaseFirst = resolve));
  const secondHook = new Promise<void>((resolve) => (releaseSecond = resolve));
  const hookText = 'Think of recovering a lost file.';
  let calls = 0;
  const journal = openJournal(':memory:', {
    ...backend,
    async tutor(ctx) {
      if (ctx.trigger !== 'reveal') return backend.tutor(ctx);
      return activityStep('model', 'reveal', async () => {
        const first = ++calls === 1;
        await (first ? firstHook : secondHook);
        return first ? { reply: hookText } : {};
      });
    },
  }, activity);
  const act = (a: Parameters<typeof journal.act>[0]) => activity.action(a.type, a.id, () => journal.act(a));
  try {
    seedCatalogue(activity.db);
    const started = await act({ type: 'practice', id: randomUUID(), mode: 'Daily mix' });
    const card = started.practice.card!;
    assert.equal(card.kind, 'choice');
    const reveal = { type: 'reveal' as const, id: randomUUID(), cardId: card.id };
    const first = await act(reveal);
    assert.deepEqual(first.practice.result?.hook, { status: 'pending' });
    assert.match(first.practice.result!.feedback, /修复/);
    await settled(() => calls === 1);
    assert.equal((await act(reveal)).attempts.length, 1);
    await assert.rejects(act({ ...reveal, id: randomUUID() }), /already/);
    const next = await act({ type: 'next', id: randomUUID(), cardId: card.id });
    assert.notEqual(next.practice.card?.id, card.id);
    assert.equal(next.practice.result, null);
    const replay = await act({ type: 'practice', id: randomUUID(), mode: 'Past mistakes' });
    assert.equal(replay.practice.card?.id, card.id);
    const secondReveal = { ...reveal, id: randomUUID() };
    const second = await act(secondReveal);
    assert.deepEqual(second.practice.result?.hook, { status: 'pending' });

    releaseFirst();
    await settled(() => journal.get().attempts[0]?.result.hook?.status === 'ready');
    const duringReplay = journal.get();
    assert.deepEqual(duringReplay.attempts[0]?.result.hook, { status: 'ready', text: hookText });
    assert.deepEqual(duringReplay.practice.result?.hook, { status: 'pending' });
    releaseSecond();
    await settled(() => !journal.busy());
    const failed = journal.get();
    assert.deepEqual(failed.practice.result?.hook, { status: 'failed' });
    assert.equal(failed.practice.result?.feedback, first.practice.result?.feedback);
    assert.equal(failed.practice.canReviewMisses, true);
    assert.deepEqual(failed.attempts.map((attempt) => [attempt.id, attempt.answer]), [[reveal.id, ''], [secondReveal.id, '']]);
    assert.deepEqual(events(activity.db).filter((event) => event.kind === 'answer').map((event) => event.id),
      [reveal.id, secondReveal.id]);
    assert.equal(calls, 2);

    const actions = activity.report(24).actions;
    const original = actions.find((action) => action.reference === reveal.id && action.outcome !== 'Receipt replay')!;
    const receipt = actions.find((action) => action.reference === reveal.id && action.outcome === 'Receipt replay')!;
    assert.equal(receipt.callCount, 0);
    const spans = activity.trace(original.id)!.spans;
    const model = spans.find((span) => span.kind === 'model')!;
    assert.equal(model.phase, 'background');
    assert.equal(model.parentId, spans.find((span) => span.kind === 'job')?.id);
    assert.equal(JSON.stringify(spans).includes(hookText), false);
  } finally {
    releaseFirst();
    releaseSecond();
    journal.close();
    activity.db.close();
  }
});
