import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test, { type TestContext } from 'node:test';
import { fileURLToPath } from 'node:url';
import { GRADUATION_VERSION } from './src/practice/lifecycle.ts';
import { priorityReport } from './priority-report.ts';
import { addJudgment, appendEvent, createRecordTables, nextUnjudged, upsertTarget } from './src/storage/record.ts';

function reportFixture(t: TestContext) {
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

  return { db, path };
}

test('the priority report shows Read responses and flags without crediting them as learning evidence', (t) => {
  const { db, path } = reportFixture(t);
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

test('a form that loses admission moves from the ranking to its recorded practice history, until readmission', t => {
  const { db, path } = reportFixture(t);
  const form = '大酱焖蚝';
  const at = '2026-01-01T12:00:00.000Z';
  const now = new Date('2026-01-05T12:00:00.000Z');
  upsertTarget(db, { form, origin: 'noticed', at });
  appendEvent(db, { id: 'save', at, kind: 'addWord', surface: 'home', text: form });
  function judge(day: number, admit: boolean) {
    addJudgment(db, { id: 'judge-' + day, eventId: 'save', at: `2026-01-0${day}T12:00:00.000Z`,
      source: 'demo/admit-v3', body: { decisions: [{ form, admit, reason: admit ? 'admitted' : 'dish name' }] } });
  }
  judge(1, true);
  appendEvent(db, { id: 'lesson', at, kind: 'lesson', surface: 'practice', text: '', targets: [form],
    context: { graduation: { policy: 'A', version: GRADUATION_VERSION } } });
  appendEvent(db, { id: 'miss', at, kind: 'answer', surface: 'practice', text: '生蚝', targets: [form],
    context: { kind: 'recall', correct: false, reference: form } });
  addJudgment(db, { id: 'grade', eventId: 'miss', at, source: 'rule:recall-v1', body: { correct: false, targets: [form] } });
  const admitted = priorityReport(path, now);
  assert.equal(admitted.ranked[0]?.target.form, form);

  judge(2, false);
  const retired = priorityReport(path, now);
  assert.deepEqual(retired.ranked, []);
  assert.deepEqual(retired.retired, [{ form, counts: { lesson: 1, answer: 1 },
    lastAnswer: { eventId: 'miss', at, submission: '生蚝', correct: false, revealed: false } }]);
  assert.match(retired.text, /Retired by rejudge\n  大酱焖蚝 · 1 lesson · 1 answer\n    Latest answer · "生蚝" · incorrect/);
  assert.deepEqual(retired.experiment, admitted.experiment);
  const json = execFileSync(process.execPath, [fileURLToPath(new URL('./priority-report.ts', import.meta.url)), '--json'], {
    env: { ...process.env, JOURNAL_DB: path }, encoding: 'utf8',
  });
  assert.deepEqual(JSON.parse(json).retired, retired.retired);

  judge(3, true);
  const again = priorityReport(path, now);
  assert.deepEqual(again.ranked, admitted.ranked);
  assert.deepEqual(again.retired, []);
});

test('removed starter cards show their answer judgments without an intake or admission record', t => {
  const { db, path } = reportFixture(t);
  const form = '修复', at = '2026-12-05T12:00:00.000Z';
  appendEvent(db, { id: 'answer', at, kind: 'answer', surface: 'practice', ref: 'restore-data',
    text: '恢复', targets: [form], context: { kind: 'recall', correct: false, reference: form } });
  addJudgment(db, { id: 'grade', at, eventId: 'answer', source: 'rule:recall-v1', body: { correct: false, targets: [form] } });
  appendEvent(db, { id: 'remove', at, kind: 'admissionWithdrawn', surface: 'practice', text: '', targets: [form] });
  const report = priorityReport(path);
  assert.deepEqual(report.retired[0]?.answers?.[0].judgments.map(j => j.id), ['grade']);
  assert.match(report.text, /修复 · removed in practice · 1 answer\n    Answer · "恢复" · incorrect\n      rule:recall-v1 · incorrect/);
});
