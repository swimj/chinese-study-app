import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { dailyOpenings, inventory } from './curation-supply.ts';

test('only the first discretionary opening counts across sessions and 4 a.m. practice days', () => {
  using db = new DatabaseSync(':memory:');
  db.exec(`CREATE TABLE curation_servings(session,card,position,at,decision,reason,detail);
    CREATE TABLE practice_requests(decision);
    INSERT INTO practice_requests VALUES ('request')`);
  const daily = () => dailyOpenings(db, 'America/New_York');
  let position = 0;
  const serve = (at: string, card: string, decision = card, reason = 'Prepared opening', session = 'a') =>
    db.prepare('INSERT INTO curation_servings VALUES(?,?,?,?,?,?,?)').run(session, card, position++, at, decision, reason, '{}');
  assert.equal(daily(), 10);
  const early = '2026-12-03T08:59:00Z';
  serve('2026-12-02T16:00:00Z', 'lesson');
  serve('2026-12-02T16:01:00Z', 'recall', 'lesson', 'Owed follow-up');
  serve(early, 'contrast', 'contrast', 'Prepared opening', 'b');
  serve(early, 'quiz', 'contrast', 'Owed follow-up', 'b');
  assert.equal(daily(), 8.4, 'two short sittings, four missing days');
  const next = '2026-12-03T09:00:00Z';
  serve(next, 'contrast', 'contrast', 'Prepared opening', 'c');
  serve(next, 'requested', 'request');
  for (const reason of ['Owed follow-up', 'Retry', 'Past mistakes', 'Resumed deck', 'Explicit queue'])
    serve(next, reason, 'other', reason);
  assert.equal(daily(), 8.4, 'no new discretionary opening on that day');
  serve(next, 'word');
  assert.equal(daily(), 6.6);
  assert.equal(inventory([], daily()).target, 14);
  for (const day of [7, 10, 15, 18]) {
    for (let i = 0; i < 3; i++) serve('2026-12-' + String(day).padStart(2, '0') + 'T20:00:00Z', day + '-' + i);
  }
  assert.equal(daily(), 2.6, 'the latest five active days contain 1, 3, 3, 3, 3');
});
