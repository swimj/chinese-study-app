import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import test, { type TestContext } from 'node:test';
import { openJournal } from '../../journal.ts';
import { practiceContext, readPracticeStorage, writePractice } from '../storage/practice-storage.ts';
import { practiceInterval } from './practice-time.ts';
import { seedQueued } from '../../test/queued.ts';
import { body, demo, sandbox, settle } from '../../test/session.ts';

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
