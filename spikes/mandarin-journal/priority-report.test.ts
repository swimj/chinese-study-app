import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { GRADUATION_VERSION } from './lifecycle.ts';
import { priorityReport } from './priority-report.ts';
import { addJudgment, appendEvent, createRecordTables, nextUnjudged, upsertTarget } from './record.ts';

test('the priority report shows Read responses and flags without crediting them as learning evidence', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'journal-priority-'));
  const path = join(dir, 'journal.sqlite');
  const db = new DatabaseSync(path);
  t.after(() => {
    db.close();
    rmSync(dir, { force: true, recursive: true });
  });
  createRecordTables(db);
  db.exec(`CREATE TABLE journal (id INTEGER PRIMARY KEY, body TEXT NOT NULL);
    INSERT INTO journal VALUES (1, '{"settings":{"timeZone":"UTC"}}');`);

  const form = '挪开';
  const at = (day: number) => new Date(Date.UTC(2026, 0, day, 12)).toISOString();
  const now = new Date(at(5));
  upsertTarget(db, { form, origin: 'noticed', at: at(1) });
  appendEvent(db, { id: 'lesson', at: at(1), kind: 'lesson', surface: 'practice', text: form, targets: [form],
    context: { graduation: { policy: 'B', version: GRADUATION_VERSION } } });
  for (const day of [1, 2]) {
    const id = 'recall-' + day;
    appendEvent(db, { id, at: at(day), kind: 'answer', surface: 'practice', text: form, targets: [form],
      context: { kind: 'recall' } });
    addJudgment(db, { id: id + '-rule', eventId: id, at: at(day), source: 'rule:recall-v1',
      body: { correct: true, targets: [form] } });
  }
  appendEvent(db, { id: 'open', at: at(4), kind: 'answer', surface: 'practice', text: '你能提醒我一下吗？',
    context: { kind: 'open' } });

  const before = priorityReport(path, now);
  assert.equal(before.ranked[0]?.target.form, form);
  assert.equal(before.experiment.rows[0]?.under.B.clean, 1);
  assert.equal(before.experiment.rows[0]?.under.B.state, 'settling');
  assert.deepEqual(before.readChecks, []);
  assert.match(before.text, /Recent read checks\n  None recorded/);

  appendEvent(db, { id: 'read-known', ref: 'card-known', at: at(4), kind: 'answer', surface: 'practice',
    text: 'Knew it', targets: [form], context: { kind: 'read', recognition: 'known' } });
  appendEvent(db, { id: 'read-not-known', ref: 'card-not-known', at: at(5), kind: 'answer', surface: 'practice',
    text: "Didn't know", targets: [form], context: { kind: 'read', recognition: 'not_known' } });
  appendEvent(db, { id: 'flag', at: at(5), kind: 'flag', surface: 'practice', ref: 'read-known', text: '' });

  const after = priorityReport(path, now);
  assert.deepEqual(after.ranked, before.ranked);
  assert.deepEqual(after.contrasts, before.contrasts);
  assert.deepEqual(after.experiment, before.experiment);
  assert.equal(nextUnjudged(db, ['demo:notice-v1'], at(1))?.id, 'open');

  assert.deepEqual(after.readChecks, [
    { eventId: 'read-not-known', cardId: 'card-not-known', at: at(5), form, recognition: 'not_known', flagged: false },
    { eventId: 'read-known', cardId: 'card-known', at: at(4), form, recognition: 'known', flagged: true },
  ]);
  assert.match(after.text, /Recent read checks\n  2026-01-05 12:00 · 挪开 · Didn't know\n  2026-01-04 12:00 · 挪开 · Knew it · flagged/);
  assert.deepEqual(priorityReport(path, now, 1).readChecks, after.readChecks.slice(0, 1));
  const json = execFileSync(process.execPath, [fileURLToPath(new URL('./priority-report.ts', import.meta.url)), '--json'], {
    env: { ...process.env, JOURNAL_DB: path },
    encoding: 'utf8',
  });
  assert.deepEqual(JSON.parse(json).readChecks, after.readChecks);
});
