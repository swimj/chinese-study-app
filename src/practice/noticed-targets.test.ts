import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { recallsForm, recordNoticedTargets } from './noticed-targets.ts';
import { createRecordTables, targetByForm, upsertTarget } from '../storage/record.ts';
import type { Notice } from '../tutor/situations/notice.ts';

const at = '2026-12-05T18:00:00.000Z';
const line = '下乡这个事情并不能看待得那么绝对。';
const words = line + '\n我想 get distracted 怎么说？\n技术员修理了数据。';
const notice: Notice = {
  uses: [
    { form: '看待', kind: 'word', quality: 'flawed', note: 'Use 看待 to ask for a view.' },
    { form: '修理', kind: 'word', quality: 'flawed', note: 'The object is damaged data.' },
  ],
  needs: [
    { form: '把…看得太绝对', kind: 'construction', gloss: 'see something in absolute terms', evidence: '看待得那么绝对', note: 'Use 看得 with the degree.' },
    { form: '分心', kind: 'word', gloss: 'get distracted', evidence: 'get distracted', note: '' },
  ],
  intended: [],
  confusions: [{ form: '把…看得太绝对', confusedForm: '看待得那么绝对', evidence: '并不能看待得那么绝对' }],
};

test('a visible clause can cue a connector, while a compact target stays together', () => {
  assert.ok(recallsForm('乍一看很贵；____，其实很划算。', '再往深了想', '乍一看…，往深了想…'));
  assert.ok(recallsForm('一来太贵，____太远，三来没空。', '二来', '一来…二来…三来…'));
  assert.ok(!recallsForm('三来没空，____太远，一来太贵。', '二来', '一来…二来…三来…'));
  assert.ok(!recallsForm('别把这件事____。', '看得太绝对', '把…看得太绝对'));
  assert.ok(!recallsForm('这部电影____是一部经典。', '被认为', '被认为是'));
});

test('the construction and the flawed use share the attributed slip, independently of other flaws and needs', t => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  createRecordTables(db);
  recordNoticedTargets(db, { id: 'reflection', text: words }, notice, at);
  const correction = targetByForm(db, '把…看得太绝对')!.correction;
  assert.deepEqual(correction, { eventId: 'reflection', line, flawedForm: '看待得那么绝对',
    form: '把…看得太绝对', relatedForms: ['看待'], note: 'Use 看得 with the degree. Use 看待 to ask for a view.' });
  assert.deepEqual(targetByForm(db, '看待')!.correction, correction);
  assert.deepEqual(targetByForm(db, '修理')!.correction, { eventId: 'reflection', line: '技术员修理了数据。',
    form: '修理', relatedForms: [], flawedForm: '修理', note: 'The object is damaged data.' });
  assert.equal(targetByForm(db, '分心')!.correction, undefined);
  recordNoticedTargets(db, { id: 'later', text: words }, notice, at);
  assert.deepEqual(targetByForm(db, '看待')!.correction, correction, 'the original source survives another observation');
});

test('two substitutions in one line keep separate introductions', t => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  createRecordTables(db);
  const text = '一边修理数据，一边把邮件寄给老板。';
  recordNoticedTargets(db, { id: 'note', text }, {
    uses: [], intended: [],
    needs: [
      { form: '修复', kind: 'word', gloss: 'restore', evidence: '修理数据', note: '' },
      { form: '发', kind: 'word', gloss: 'send electronically', evidence: '邮件寄给老板', note: '' },
    ],
    confusions: [
      { form: '修复', confusedForm: '修理', evidence: '修理数据' },
      { form: '发', confusedForm: '寄', evidence: '邮件寄给老板' },
    ],
  }, at);
  assert.deepEqual(targetByForm(db, '修复')!.correction?.relatedForms, []);
  assert.deepEqual(targetByForm(db, '发')!.correction?.relatedForms, []);
  assert.equal(targetByForm(db, '发')!.correction?.flawedForm, '寄');
});

test('a need with verbatim evidence of a marked flaw can identify the correction without a substitution', t => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  createRecordTables(db);
  upsertTarget(db, { form: '看待', origin: 'saved', at });
  recordNoticedTargets(db, { id: 'reflection', text: words }, { ...notice, confusions: [] }, at);
  const correction = targetByForm(db, '把…看得太绝对')!.correction!;
  assert.equal(correction.flawedForm, '看待得那么绝对');
  assert.deepEqual(correction.relatedForms, [], 'the saved word already had its own intake');
  assert.equal(targetByForm(db, '看待')!.correction, undefined);
});

test('an earlier journal opens with its targets and accepts newly attributed corrections', t => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  db.exec(`CREATE TABLE targets(
    id INTEGER PRIMARY KEY AUTOINCREMENT, form TEXT NOT NULL UNIQUE, kind TEXT NOT NULL, gloss TEXT, pinyin TEXT,
    origin TEXT NOT NULL, created_at TEXT NOT NULL, hosted_json TEXT
  )`);
  db.prepare('INSERT INTO targets(form, kind, origin, created_at) VALUES (?, ?, ?, ?)').run('修理', 'word', 'noticed', at);
  createRecordTables(db);
  createRecordTables(db);
  recordNoticedTargets(db, { id: 'reflection', text: words }, notice, at);
  assert.equal(targetByForm(db, '修理')!.correction, undefined);
  assert.equal(targetByForm(db, '看待')!.correction?.eventId, 'reflection');
});

test('a flawed construction cited with a slot keeps the words that filled it', t => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  createRecordTables(db);
  const line = '我把那本书看。';
  recordNoticedTargets(db, { id: 'reflection', text: '早上我出门很早。\n' + line }, {
    uses: [{ form: '把…看', kind: 'construction', quality: 'flawed', note: 'Give 看 its result, as in 看完了.' }],
    needs: [], intended: [],
  }, at);
  assert.equal(targetByForm(db, '把…看')!.correction?.flawedForm, '把那本书看');
});
