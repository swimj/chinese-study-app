import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import test, { type TestContext } from 'node:test';
import { openJournal } from './journal.ts';
import { practiceContext, readPracticeStorage, writePractice } from './practice-storage.ts';
import { practiceInterval } from './practice-time.ts';
import { currentCard, finishCard, MISSED_REVIEW_SECONDS, newSession } from './session.ts';
import { catalogue } from './practice.ts';
import { seedCatalogue, seedQueued } from './test/queued.ts';
import { answerAndNext, body, demo, sandbox, settle } from './test/session.ts';

async function recall(t: TestContext, at = '2026-11-25T18:00:00Z') {
  const start = Date.parse(at);
  t.mock.timers.enable({ apis: ['Date'], now: start });
  const box = sandbox();
  const j = openJournal(box.path, demo);
  t.after(() => { j.close(); box.done(); });
  await j.act({ id: randomUUID(), type: 'timeZone', timeZone: 'America/New_York' });
  seedQueued(box.path, [{ kind: 'recall', prompt: 'also', answer: '也', choices: [], explanation: 'also' }]);
  await j.act({ id: randomUUID(), type: 'practice', mode: 'Daily mix' });
  await settle(j);
  const { practice, practiceRevision } = j.get();
  const sessionId = practice.session!.id;
  const interval = (from: number, to: number) => ({ sessionId, startMs: start + from, endMs: start + to });
  return { j, path: box.path, practice, practiceRevision, interval };
}

test('overlapping tabs and late retries preserve only active time, including an unfinished recall', async t => {
  const { j, path, practice, practiceRevision, interval } = await recall(t);
  const second = openJournal(path, demo);
  t.after(() => second.close());
  t.mock.timers.tick(250_000);
  j.recordPracticeTime(interval(0, 80_000));
  second.recordPracticeTime(interval(160_000, 240_000));
  j.recordPracticeTime(interval(40_000, 170_000));
  j.recordPracticeTime(interval(0, 80_000));
  second.recordPracticeTime(interval(0, 240_000));
  assert.equal(j.getPractice(practiceRevision), null);
  assert.deepEqual(j.get().practice.card, practice.card);
  assert.equal(j.get().practice.daily.spentSeconds, 240);
  assert.equal(body(path).practice.session.spent, 240);
  const skipped = await j.actPractice({ type: 'skipExercise', id: randomUUID(), cardId: practice.card!.id });
  assert.equal(skipped.practice.daily.spentSeconds, 240);
  assert.deepEqual(skipped.attempts, []);
});

test('the server bounds the start, ignores stale sessions and refuses future or malformed endpoints', async t => {
  const { j, interval } = await recall(t);
  t.mock.timers.tick(9000);
  j.recordPracticeTime({ ...interval(0, 9000), sessionId: 'stale' });
  j.recordPracticeTime(interval(0, 90_000));
  assert.equal(j.get().practice.daily.spentSeconds, 0);
  j.recordPracticeTime(interval(-800_000, 9000));
  assert.equal(j.get().practice.daily.spentSeconds, 9);
  for (const invalid of [interval(20, 1), interval(0, 2.5), interval(0, Infinity)])
    assert.equal(practiceInterval.safeParse(invalid).success, false);
});

test('a checkpoint while an action holds a snapshot survives its write and the original showing still accepts an answer', async t => {
  const { j, path, practice, interval } = await recall(t);
  using db = new DatabaseSync(path);
  const pending = readPracticeStorage(db, practiceContext(db));
  t.mock.timers.tick(8000);
  j.recordPracticeTime(interval(0, 8000));
  pending.s.practice.session!.attempts++;
  writePractice(db, pending);
  const { id: cardId, shownAt } = practice.card!;
  const graded = await j.actPractice({ type: 'answer', id: randomUUID(), cardId, shownAt: shownAt!, answer: '也' });
  assert.equal(graded.practice.result?.correct, true);
  assert.equal(body(path).practice.session.spent, 8);
  assert.equal(graded.practice.daily.spentSeconds, 8);
});

test('a single interval crossing 4 a.m. splits on the local wall clock even on the long DST day', async t => {
  const { j, path, interval } = await recall(t, '2026-11-01T08:59:57.500Z');
  t.mock.timers.tick(6500);
  j.recordPracticeTime(interval(0, 6500));
  j.recordPracticeTime(interval(0, 5000));
  assert.equal(j.get().practice.daily.spentSeconds, 4);
  using db = new DatabaseSync(path);
  const { s } = readPracticeStorage(db, practiceContext(db));
  assert.deepEqual(s.practiceTime.map(c => c.seconds), [2.5, 4]);
  assert.equal(s.practice.session!.spent, 6.5);
});

test('at the Past mistakes limit, finish the current exercise and its retry before stopping', () => {
  const now = new Date();
  const session = newSession(now);
  session.missedReviewBudget = MISSED_REVIEW_SECONDS;
  const retry = { id: 'owed', kind: 'recall' as const, targets: ['也'] };
  const p = { mode: 'Past mistakes', index: 0, result: null, session,
    cards: [{ id: 'current', kind: 'recall' as const, retry }, { id: 'parked', kind: 'recall' as const }] };
  session.spent = MISSED_REVIEW_SECONDS;
  assert.equal(currentCard(p)?.id, 'current');
  finishCard(p, now);
  assert.equal(currentCard(p)?.id, 'owed');
  finishCard(p, now);
  assert.equal(session.ended, true);
  assert.equal(currentCard(p), undefined);
});

test('Past mistakes ignores away time and stops on a skip at the active limit', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-11-25T18:00:00Z') });
  const box = sandbox();
  const j = openJournal(box.path, demo);
  t.after(() => { j.close(); box.done(); });
  seedCatalogue(box.path);
  await j.act({ id: randomUUID(), type: 'practice', mode: 'Daily mix' });
  for (const card of catalogue.slice(0, 3)) await answerAndNext(j, card.choices.find(c => c !== card.answer)!);
  const review = await j.act({ id: randomUUID(), type: 'practice', mode: 'Past mistakes' });
  const sessionId = review.practice.session!.id;
  assert.equal(review.practice.session!.ready, 2);
  t.mock.timers.tick(3_600_000);
  const skip = () => j.actPractice({ id: randomUUID(), type: 'skipExercise', cardId: j.get().practice.card!.id });
  const next = await skip();
  assert.ok(next.practice.card);
  assert.equal(next.practice.daily.spentSeconds, 0);
  const startMs = Date.now();
  t.mock.timers.tick(MISSED_REVIEW_SECONDS * 1000);
  j.recordPracticeTime({ sessionId, startMs, endMs: Date.now() });
  assert.deepEqual(j.get().practice.card, next.practice.card);
  const end = await skip();
  assert.equal(end.practice.daily.spentSeconds, MISSED_REVIEW_SECONDS);
  assert.equal(end.practice.session?.ended, true);
  assert.equal(end.practice.card, null);
});
