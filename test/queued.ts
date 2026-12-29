import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import type { QueuedCard } from '../src/journal.ts';
import { catalogue, demoTutor } from '../src/practice/practice.ts';

type QueuedFixture = Omit<QueuedCard, 'id' | 'source'> & Partial<Pick<QueuedCard, 'id' | 'source'>>;

/** Install an already prepared queue without making a tutor request. */
export function seedQueued(target: DatabaseSync | string, cards: readonly QueuedFixture[]) {
  const db = typeof target === 'string' ? new DatabaseSync(target, { timeout: 5000 }) : target;
  try {
    const pending = cards.map(card => ({ id: randomUUID(), source: '', ...card }));
    const result = db.prepare('UPDATE practice_state SET pending=?, revision=revision+1 WHERE id=1')
      .run(JSON.stringify(pending));
    assert.equal(result.changes, 1, 'initialize practice state before seeding the queue');
  } finally {
    if (typeof target === 'string') db.close();
  }
}

/** Supply the familiar examples explicitly to tests of grading, timing and retries. */
export function seedCatalogue(target: DatabaseSync | string) {
  seedQueued(target, catalogue.slice(0, 3));
}

/** Use a known cue from the offline practice generator in a prepared queue. */
export function scriptedQueued(topic: string, source = ''): QueuedFixture {
  const { action } = demoTutor({
    trigger: 'practice', surface: 'practice', message: '', source: topic,
    tutorHistory: [], chatHistory: [], saved: [],
  });
  assert.ok(action?.exercise, 'expected an offline exercise for ' + topic);
  return { ...action.exercise, title: action.title, rationale: action.detail, source, sourceIsEncounter: true };
}

/** Exercise Daily mix session replacement without changing the dates of learning evidence. */
export function seedFinishedSession(target: DatabaseSync | string) {
  const db = typeof target === 'string' ? new DatabaseSync(target, { timeout: 5000 }) : target;
  try {
    const earlierDay = new Date(Date.now() - 2 * 86_400_000).toISOString();
    const result = db.prepare(`UPDATE practice_state SET revision=revision+1,
      practice=json_set(practice, '$.session.ended', json('true'), '$.session.shownAt', null,
        '$.session.startedAt', ?, '$.session.lastAt', ?)
      WHERE id=1 AND practice->>'$.session.id' IS NOT NULL AND practice->>'$.result' IS NULL
      AND practice->>'$.pendingRecall' IS NULL`).run(earlierDay, earlierDay);
    assert.equal(result.changes, 1, 'advance any feedback before ending a fixture session');
  } finally {
    if (typeof target === 'string') db.close();
  }
}
