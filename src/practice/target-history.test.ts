import assert from 'node:assert/strict';
import { linkSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { traceReport } from './curation-history.ts';
import { lookupRequest, storeLookupReview } from '../intake/lookup-admission.ts';
import { recordNoticedTargets } from './noticed-targets.ts';
import { addJudgment, appendEvent, createRecordTables, upsertTarget } from '../storage/record.ts';
import { targetHistory } from './target-history.ts';
import type { Notice } from '../tutor/situations/notice.ts';

test('target trace separates the first linked event, callback, later notice and retry without writing', t => {
  const dir = mkdtempSync(join(tmpdir(), 'target-history-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'fixture.sqlite');
  const db = new DatabaseSync(file);
  const form = '从外看';
  const at = '2026-12-10T00:00:00Z';
  const later = '2026-12-10T00:01:00Z';
  createRecordTables(db);
  const answer = { id: 'original', at, kind: 'answer' as const, surface: 'practice', text: '看不出',
    context: { kind: 'open', tutorSaid: '从外看不出来' } };
  appendEvent(db, answer);
  appendEvent(db, { ...answer, id: 'callback', kind: 'callback', ref: answer.id, targets: [form], text: '', context: { reason: 'Retry' } });
  upsertTarget(db, { form, origin: 'noticed', at });
  const body: Notice = { uses: [], intended: [], needs: [
    { form, kind: 'expression', gloss: 'from outside', evidence: answer.text, note: '' },
  ] };
  addJudgment(db, { id: 'notice', eventId: answer.id, source: 'demo:notice-v6', body, at: later });
  recordNoticedTargets(db, answer, body, later);
  appendEvent(db, { ...answer, id: 'retry', targets: [form], at: later, context: { retryOf: 'card' } });
  appendEvent(db, { ...answer, id: 'unrelated', targets: ['从外看不出来'], text: form });
  upsertTarget(db, { form, origin: 'saved', at: later });
  db.close();

  const before = readFileSync(file);
  const report = JSON.parse(traceReport(file, ['--target', form]));
  assert.equal(report.target.origin, 'saved');
  assert.equal(report.target.createdAt, at);
  assert.deepEqual(report.events.map((event: { id: string }) => event.id), ['original', 'callback', 'retry']);
  assert.equal(report.events[1].originalAnswer.context.tutorSaid, '从外看不出来');
  assert.equal(report.events[2].context.retryOf, 'card');
  assert.equal(report.judgments[0].at, later);
  assert.equal(report.judgments[0].needs[0].form, form);
  assert.equal(JSON.parse(traceReport(file, ['--target', '新词'])).target, null);
  assert.deepEqual(readFileSync(file), before);
  assert.deepEqual(readdirSync(dir), ['fixture.sqlite']);

  const home = process.env.JOURNAL_HOME;
  t.after(() => { if (home === undefined) delete process.env.JOURNAL_HOME; else process.env.JOURNAL_HOME = home; });
  process.env.JOURNAL_HOME = dir;
  linkSync(file, join(dir, 'live.sqlite'));
  assert.throws(() => traceReport(file, ['--target', form]), /Use a copy/);
});

test('lookup admission can establish origin without any learner event', t => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  createRecordTables(db);
  const at = '2026-12-10T00:00:00Z';
  const encounter = { form: '升级', acceptedSenseId: null, count: 2, readingCount: 1, documentId: 'doc',
    firstAt: at, lastAt: at, sentence: '系统全面升级了。', pinyin: 'shēngjí', gloss: 'upgrade' };
  const decision = { form: encounter.form, admit: true, reason: 'Useful for discussing software.' };
  storeLookupReview(db, encounter, 'demo/admit-v3', { decisions: [decision], request: lookupRequest(encounter, [], []) }, at);
  const report = targetHistory(db, encounter.form);
  assert.equal(report.target?.origin, 'lookup');
  assert.deepEqual(report.events, []);
  assert.deepEqual(report.lookups, [{ at, source: 'demo/admit-v3', decision, encounter }]);
  assert.deepEqual(targetHistory(db, '级').lookups, []);
});
