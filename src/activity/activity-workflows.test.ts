import { recordOldDeletion } from '../../test/legacy-board.ts';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { demoCuration } from '../tools/demo-curation.ts';
import { seedFinishedSession, seedCatalogue } from '../../test/queued.ts';
import { decisionResponse, stubDecision } from '../../test/decision-client.ts';
import { activityStep, createActivity } from './activity.ts';
import { openJournal } from '../journal.ts';
import { demoFriend, demoTutor } from '../practice/practice.ts';
import { events } from '../storage/record.ts';
import { openReaderCatalog } from '../reading/reader-catalog.ts';
import { startReaderGrowth } from '../reading/reader-growth-queue.ts';
import { readerLedger } from '../reading/reader-ledger.ts';
import { createLookupService } from '../reading/reader-lookup-service.ts';
import { readerWorkflow } from '../reading/reader-workflow.ts';
import type { TurnContext } from '../tutor/tutor.ts';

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

test('word intake after restart belongs to the original action, including after receipt replay', async t => {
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
    assert.equal(jobs.length, 1);
    assert.equal(word.parentId, originalId);
    assert.equal(word.reference, add.id);
    assert.equal(word.outcome, 'Applied');
    assert.deepEqual(spans.filter(span => span.kind === 'model').map(span => [span.label, span.parentId]), [
      ['wordIntake', word.id], ['admit', word.id],
    ]);
    const replay = activity.report(24).actions.find(action => action.reference === add.id && action.id !== originalId)!;
    assert.equal(replay.kind, 'action');
    assert.equal(replay.outcome, 'Receipt replay');
    assert.equal(replay.callCount, 0);
    assert.equal(JSON.stringify(activity.trace(originalId)).includes(add.text), false);

    const reused = { ...add, id: randomUUID() };
    await activity.action('Add word', reused.id, () => journal.act(reused));
    const row = activity.report(24).actions.find(action => action.reference === reused.id)!;
    assert.equal(row.callCount, 1, 'a reused word still gets a fresh admission judgment');
    assert.equal(row.kind, 'action');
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
  assert.equal(action.kind, 'action');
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
  ['Chat', { kind: 'chat', threadId: 'conversation', messageId: 'turn' }],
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
    startReaderGrowth(ledger, catalog, activity), activity, undefined, location => {
      assert.deepEqual(location, source);
      return input.text;
    });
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
    const lesson = jobs.find(s => s.label === 'Prepare curated practice · lesson')!;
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
    const secondReveal = { ...reveal, id: randomUUID() };
    await assert.rejects(act(secondReveal), /already/);
    const next = await act({ type: 'next', id: randomUUID(), cardId: card.id });
    assert.notEqual(next.practice.card?.id, card.id);
    assert.equal(next.practice.result, null);
    seedFinishedSession(activity.db);
    seedCatalogue(activity.db);
    const replay = await act({ type: 'practice', id: randomUUID(), mode: 'Daily mix' });
    assert.equal(replay.practice.card?.id, card.id);
    await activity.action('Practice lookup', 'old-feedback', async () =>
      journal.recordPracticeLookup(card.id, { attemptId: reveal.id }));
    await activity.action('Practice lookup', 'old-tab', async () =>
      journal.recordPracticeLookup(card.id, { sessionId: started.practice.session!.id }));
    await activity.action('Practice lookup', 'replayed-card', async () => journal.recordPracticeLookup(card.id));
    // Only this successful use of the request ID owns its receipt.
    const second = await act(secondReveal);
    await act(secondReveal);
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
    assert.deepEqual(failed.attempts.map((attempt) => [attempt.id, attempt.answer]), [[reveal.id, ''], [secondReveal.id, '']]);
    assert.deepEqual(events(activity.db).filter((event) => event.kind === 'answer').map((event) => event.id),
      [reveal.id, secondReveal.id]);
    assert.equal(calls, 2);

    const sessions = activity.report(24).actions.filter(entry => entry.kind === 'session');
    assert.deepEqual(sessions.map(entry => [entry.label, entry.id, entry.answered]), [
      ['Daily mix', replay.practice.session!.id, 0], ['Daily mix', started.practice.session!.id, 0],
    ]);
    for (const reference of ['old-feedback', 'old-tab'])
      assert.ok(activity.report(24).actions.some(entry => entry.reference === reference));
    const replayActions = activity.sessionActions(replay.practice.session!.id);
    assert.ok(replayActions.some(entry => entry.reference === 'replayed-card'));
    assert.deepEqual(replayActions.filter(entry => entry.reference === secondReveal.id).map(entry => entry.outcome),
      ['ok', 'Receipt replay']);
    const actions = activity.sessionActions(started.practice.session!.id);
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

test('practice follows the committed session through a wrap, resume, deck change and answered receipt replay', async t => {
  const activity = createActivity(new DatabaseSync(':memory:'));
  const journal = openJournal(':memory:', backend, activity);
  t.after(() => { journal.close(); activity.db.close(); });
  seedCatalogue(activity.db);
  const act = (a: Parameters<typeof journal.act>[0]) => a.type === 'answer' ? journal.act(a)
    : activity.action(a.type, a.id, () => journal.act(a));
  const start = () => act({ type: 'practice', id: randomUUID(), mode: 'Daily mix' });
  const { practice: { card, session } } = await start();
  assert.ok(card && session);
  const reveal = await act({ type: 'reveal', id: randomUUID(), cardId: card.id });
  await act({ type: 'skipForToday', id: randomUUID(), cardId: card.id, ...reveal.practice.skipItems[0] });
  const next = await act({ type: 'next', id: randomUUID(), cardId: card.id });
  const second = next.practice.card!;
  const answer = { type: 'answer' as const, id: randomUUID(), cardId: second.id, answer: second.choices[0] };
  await act(answer);
  const third = await act({ type: 'next', id: randomUUID(), cardId: second.id });
  const withdrawalId = randomUUID();
  await act({ type: 'withdrawAdmission', id: withdrawalId, cardId: third.practice.card!.id });
  await act({ type: 'undoAdmissionWithdrawal', id: randomUUID(), withdrawalId });
  await activity.action('Practice lookup', 'gesture', async () => journal.recordPracticeLookup(second.id));
  const wrapped = await act({ type: 'wrapPractice', id: randomUUID(), sessionId: session.id });
  assert.ok(wrapped.practice.session?.ended);
  assert.equal((await start()).practice.session?.id, session.id);
  seedFinishedSession(activity.db);
  const fresh = await start();
  assert.notEqual(fresh.practice.session!.id, session.id);
  await act(answer);
  await act({ type: 'flagExercise', id: randomUUID(), attemptId: answer.id });
  await activity.action('Practice lookup', 'older', async () => journal.recordPracticeLookup(second.id));
  await settled(() => !journal.busy());
  const { actions } = activity.report(1);
  const sessions = actions.filter(entry => entry.kind === 'session');
  assert.deepEqual(sessions.map(entry => [entry.label, entry.id, entry.answered, entry.lookups]),
    [['Daily mix', session.id, 1, 1], ['Daily mix', fresh.practice.session!.id, 0, 0]]);
  assert.ok(actions.some(entry => entry.reference === 'older'));
  const inside = activity.sessionActions(session.id);
  assert.deepEqual(inside.map(row => row.label), ['practice', 'reveal', 'skipForToday', 'next', 'Answer practice card',
    'next', 'withdrawAdmission', 'undoAdmissionWithdrawal', 'Practice lookup', 'wrapPractice', 'practice', 'Answer practice card', 'flagExercise']);
  assert.equal(inside.at(-2)?.outcome, 'Receipt replay');
  assert.equal(JSON.stringify(inside).includes(answer.answer), false);
});

test('a failed session activity write cannot roll back practice or its receipt', async t => {
  const activity = createActivity(new DatabaseSync(':memory:'));
  const journal = openJournal(':memory:', backend, activity);
  t.after(() => { journal.close(); activity.db.close(); });
  seedCatalogue(activity.db);
  activity.db.exec(`CREATE TRIGGER reject_session BEFORE UPDATE OF practiceSessionId ON activity_spans
    BEGIN SELECT RAISE(ROLLBACK,'no activity'); END`);
  const start = await activity.action('Prepare practice', 'start', () =>
    journal.act({ type: 'practice', id: 'start', mode: 'Daily mix' }));
  const card = start.practice.card!;
  const answer = { type: 'answer' as const, id: randomUUID(), cardId: card.id, answer: card.choices[1] };
  assert.equal((await journal.act(answer)).practice.result?.correct, true);
  assert.equal((await journal.act(answer)).attempts.length, 1);
  await settled(() => !journal.busy());
});

test('opening an older journal discards automatic pictures once and retains past model calls', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'journal-old-board-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, 'journal.sqlite');
  const db = new DatabaseSync(path);
  t.after(() => db.close());
  const activity = createActivity(db);
  const journal = openJournal(path, backend, activity);
  const noteId = randomUUID();
  try {
    await journal.act({ type: 'timeZone', id: randomUUID(), timeZone: 'Asia/Shanghai' });
    await journal.act({ type: 'addWord', id: randomUUID(), text: '鸟食' });
    await settled(() => !journal.busy());
    await activity.action('Annotate reading', noteId, () => journal.act({
      id: noteId, type: 'annotate', documentId: 'after-the-show', paragraphId: 'street', quote: '透透气', text: 'A change of scene',
    }));
    await settled(() => !journal.busy());
    const note = activity.report(24).actions.find(row => row.reference === noteId)!;
    assert.deepEqual(activity.trace(note.id)!.spans.filter(span => span.kind === 'model').map(span => span.label), ['notice']);
    await journal.act({ type: 'organizeReadings', id: randomUUID(), documentIds: ['after-the-show'], disposition: 'archived' });
    recordOldDeletion(path, 'saved', journal.get().saved[0].id);
  } finally { journal.close(); }

  const stored = () => db.prepare('select body, revision from journal').get()!;
  const cleanRevision = stored().revision;
  const clean = JSON.parse(String(stored().body));
  for (const field of ['media', 'mediaJobs', 'mediaDecisions']) assert.ok(!(field in clean));
  assert.deepEqual(clean.settings, { timeZone: 'Asia/Shanghai' });
  const at = new Date().toISOString();
  const anchor = { kind: 'word', id: clean.saved[0].id };
  const media = ['placed', 'kept', 'dismissed', 'removed'].map(id => ({
    id, anchor, origin: 'system', kind: 'image', caption: id, createdAt: at,
    ceiling: id === 'kept' ? 'latent' : 'placed',
    reactions: id === 'kept' ? { kept: at } : id === 'dismissed' ? { notForMe: at } : {},
  }));
  db.prepare('update journal set body=?').run(JSON.stringify({
    ...clean, media, mediaDecisions: media.map(item => ({ at, anchor, mediaId: item.id })),
    mediaJobs: [{ id: 'unfinished', anchor, status: 'pending', queuedAt: at }],
    settings: { ...clean.settings, pictures: 'normal' },
    board: { ...clean.board, deletedPieces: [{ kind: 'media', pieceId: 'removed' }, ...clean.board.deletedPieces] },
  }));
  await activity.action('Media consideration', 'historical', () => activityStep('model', 'mediaConsider', async () => {}));
  const history = activity.report(24).actions.find(row => row.reference === 'historical')!;
  const calls: string[] = [];
  for (let i = 0; i < 2; i++) {
    const reopened = openJournal(path, { ...backend, tutor: async ctx => {
      calls.push(ctx.trigger);
      return demoTutor(ctx);
    } }, activity);
    try {
      await settled(() => !reopened.busy());
      const state = reopened.get();
      assert.deepEqual(state.board, clean.board);
      assert.deepEqual(state.settings, clean.settings);
      assert.deepEqual(JSON.parse(String(stored().body)), clean);
      assert.equal(stored().revision, Number(cleanRevision) + 1);
      assert.ok(!calls.includes('mediaConsider'));
      assert.ok(activity.trace(history.id)?.spans.some(span => span.kind === 'model' && span.label === 'mediaConsider'));
    } finally { reopened.close(); }
  }
});
