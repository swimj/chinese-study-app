import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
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
  const originalId = first.report(24).actions[0].id;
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
    const replay = activity.report(24).actions.find(action => action.id !== originalId)!;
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
    flow.lookup({ documentId: 'example', blockId: 'p', kind: 'tap', start: 4, end: 5 }));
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
  const [call, growth] = activity.trace(action.id)!.spans;
  assert.deepEqual([call.kind, call.reference, call.model, call.outcome], ['model', 'reader_decision', 'liquid/d1-ultra', 'accepted']);
  assert.deepEqual([growth.parentId, growth.phase, growth.reference, growth.outcome],
    [action.id, 'background', decision.id, 'linked']);
});

test('practice prepared ahead follows the action that opened each card position and notices follow their event', async () => {
  const activity = createActivity(new DatabaseSync(':memory:'));
  let generated = 0;
  const journal = openJournal(':memory:', {
    ...backend,
    async tutor(ctx) {
      if (ctx.trigger !== 'practice') return backend.tutor(ctx);
      return activityStep('model', 'Generate exercise', async () => ({
        reply: 'Try a new exercise.',
        action: { kind: 'practice' as const, title: 'Exercise', detail: 'Review.',
          exercise: { kind: 'open' as const, prompt: ++generated + '：周末你打算做什么？', choices: [],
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
    await act({ type: 'chat', id: randomUUID(), message: '我想去外面透透气。', source: '' });
    const start = randomUUID();
    await act({ type: 'practice', id: start, mode: 'Daily mix' });
    await settled(() => !journal.busy());
    const initial = trace(start);
    assert.deepEqual(initial.spans.filter(s => s.kind === 'model').map(s => s.phase), ['foreground', 'background', 'background']);
    assert.equal(initial.spans.filter(s => s.kind === 'job' && s.parentId === initial.action.id).length, 2);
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
    const replenished = trace(next);
    assert.equal(replenished.action.callCount, 1);
    assert.equal(replenished.spans[0].label, 'Prepare practice card');
    assert.equal(replenished.spans[0].parentId, replenished.action.id);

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
