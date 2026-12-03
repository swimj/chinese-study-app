import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { addJudgment, appendEvent, createRecordTables } from './record.ts';

const checkout = fileURLToPath(new URL('.', import.meta.url));

test('the evidence command lists the latest answer judgments without writing', t => {
  const dir = mkdtempSync(join(tmpdir(), 'journal-answer-evidence-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, 'fixture.sqlite');
  const db = new DatabaseSync(path);
  const at = '2026-12-02T15:00:00.000Z';
  try {
    createRecordTables(db);
    for (let index = 0; index < 24; index++) {
      const id = `rule-${index}`;
      appendEvent(db, {
        id, at, kind: 'answer', surface: 'practice', ref: 'card-rule',
        text: '有点冷', context: { prompt: 'a little cold' },
      });
      addJudgment(db, {
        id, eventId: id, at, source: 'rule', body: {
          kind: 'valid_alternative', text: '有点冷', reference: '有一点儿冷', correct: true,
          reason: 'The answer matches an accepted form.', matchedForm: '有点冷',
        },
      });
    }
    appendEvent(db, {
      id: 'tutor-answer', at, kind: 'answer', surface: 'practice', ref: 'card-tutor',
      text: '灯亮了', context: { prompt: 'It lit up.' },
    });
    addJudgment(db, {
      id: 'tutor-evidence', eventId: 'tutor-answer', at, source: 'tutor', body: {
        kind: 'ambiguous_cue', text: '灯亮了', reference: '她眼睛一亮', correct: false,
        reason: 'The referent was missing.', learnerReading: 'A light came on.',
        intendedReading: 'Her eyes lit up.', model: 'fixture-model', prompt: 'evidence-v1',
      },
    });
    addJudgment(db, {
      id: 'grade', eventId: 'tutor-answer', at, source: 'rule:recall-v1', body: { correct: false },
    });
    const old = '2026-11-01T15:00:00.000Z';
    addJudgment(db, {
      id: 'old', eventId: 'tutor-answer', at: old, source: 'tutor',
      body: {
        kind: 'valid_alternative', text: 'Too old', reference: '她眼睛一亮', correct: false,
        reason: 'An older interpretation.',
      },
    });
  } finally {
    db.close();
  }

  const run = () => execFileSync('npm', ['run', '--silent', 'journal:answer-evidence'], {
    cwd: checkout, encoding: 'utf8', env: { ...process.env, JOURNAL_DB: path },
  });
  const original = readFileSync(path);
  const report = run();
  assert.match(report, /25 entries/);
  assert.match(report, /Ambiguous cue · tutor · original grade incorrect\n  Answer event tutor-answer · card card-tutor/);
  assert.match(report, /Cue "It lit up\."\n  Answer "灯亮了" · reference "她眼睛一亮"/);
  assert.match(report, /Reason "The referent was missing\."\n  Learner reading "A light came on\."\n  Intended reading "Her eyes lit up\."/);
  assert.match(report, /Model "fixture-model"\n  Prompt version "evidence-v1"/);
  assert.match(report, /Valid alternative · rule · original grade correct\n  Answer event rule-23 · card card-rule/);
  assert.match(report, /Matched form "有点冷"/);
  assert.ok(report.indexOf('tutor-answer') < report.indexOf('rule-23'));
  assert.ok(report.indexOf('rule-23') < report.indexOf('rule-22'));
  assert.doesNotMatch(report, /Too old|rule:recall-v1/);
  assert.deepEqual(readFileSync(path), original);

  using empty = new DatabaseSync(path);
  empty.exec('DELETE FROM judgments');
  assert.equal(run().trim(), 'No recall answer evidence recorded.');
});
