import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { beginRecallShadow, finishRecallShadowCall, initializeRecallShadows } from './src/activity/recall-shadow-activity.ts';
import { addJudgment, appendEvent, createRecordTables } from './src/storage/record.ts';

const checkout = fileURLToPath(new URL('.', import.meta.url));
const run = (path: string, ...args: string[]) => execFileSync('npm', ['run', '--silent', 'journal:answer-evidence', '--', ...args], {
  cwd: checkout, encoding: 'utf8', env: { ...process.env, JOURNAL_DB: path },
});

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

  const original = readFileSync(path);
  const report = run(path);
  assert.match(report, /25 entries/);
  assert.match(report, /Ambiguous cue · tutor · original grade incorrect\n  Answer event tutor-answer · card card-tutor/);
  assert.match(report, /Cue "It lit up\."\n  Answer "灯亮了" · reference "她眼睛一亮"/);
  assert.match(report, /Reason "The referent was missing\."\n  Learner reading "A light came on\."\n  Intended reading "Her eyes lit up\."/);
  assert.match(report, /Model "fixture-model"\n  Prompt version "evidence-v1"/);
  assert.match(report, /Valid alternative · rule · original grade correct\n  Answer event rule-23 · card card-rule/);
  assert.match(report, /Matched form "有点冷"/);
  assert.ok(report.indexOf('tutor-answer') < report.indexOf('rule-23'));
  assert.ok(report.indexOf('rule-23') < report.indexOf('rule-22'));
  assert.doesNotMatch(report, /Too old|rule:recall-v1|retry choice/);
  assert.match(report, /Grade source unrecorded/);
  const [legacy] = JSON.parse(run(path, '--json'));
  assert.equal(legacy.answerId, 'tutor-answer');
  assert.equal(legacy.correct, false);
  assert.equal(legacy.gradeSource, null);
  assert.equal(legacy.tutorVerdict, null);
  assert.equal(legacy.evidence[0].body.kind, 'ambiguous_cue');
  assert.deepEqual(readFileSync(path), original);

  using empty = new DatabaseSync(path);
  empty.exec('DELETE FROM judgments');
  assert.equal(run(path).trim(), 'No recall answer evidence recorded.');
  assert.deepEqual(JSON.parse(run(path, '--json')), []);
});

test('the evidence command groups a retry decision with answer interpretations and includes standalone decisions', t => {
  const dir = mkdtempSync(join(tmpdir(), 'journal-answer-evidence-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, 'fixture.sqlite');
  const at = '2026-12-02T15:00:00.000Z';
  const metadata = { model: 'fixture-model', prompt: 'feedback-v5', correct: false };
  const answers = [
    { id: 'contrast-answer', text: '已经', reference: '早就', cue: '我＿＿准备好了。', choice: 'contrast',
      effectiveChoice: 'keep', reason: 'Contrast already with a long time ago.' },
    { id: 'release-answer', text: '毫无关系', reference: '毫不相关', cue: 'completely unrelated', choice: 'release',
      reason: 'The answer expresses the intended relationship.' },
    { id: 'keep-answer', text: '昨天', reference: '刚才', cue: 'just now', choice: 'keep',
      reason: 'Yesterday changes the time.' },
  ] as const;
  {
    using db = new DatabaseSync(path);
    createRecordTables(db);
    for (const { id, cue, ...body } of answers) {
      appendEvent(db, { id, at, kind: 'answer', surface: 'practice', ref: 'card', text: body.text,
        context: { prompt: cue } });
      addJudgment(db, {
        id: id + '-retry', eventId: id, at, source: 'tutor', body: { kind: 'retry', ...body, ...metadata },
      });
    }
    const { id: eventId, text, reference } = answers[0];
    addJudgment(db, {
      id: 'tutor-alternative', eventId, at, source: 'tutor', body: {
        kind: 'valid_alternative', text, reference, reason: 'Already fits this sentence.', ...metadata,
      },
    });
    addJudgment(db, {
      id: 'tutor-ambiguity', eventId, at, source: 'tutor', body: {
        kind: 'ambiguous_cue', text, reference, reason: 'The cue leaves the timing open.',
        learnerReading: 'I was already ready.', intendedReading: 'I was ready a long time ago.', ...metadata,
      },
    });
  }

  const report = run(path);
  assert.match(report, /3 entries/);
  const [contrast, keep, release] = report.trim().split('\n\n').slice(1);
  assert.match(contrast, /Valid alternative · tutor · original grade incorrect/);
  assert.match(contrast, /Answer event contrast-answer/);
  assert.match(contrast, /Reason "Already fits this sentence\."/);
  assert.match(contrast, /Ambiguous cue · tutor\n  Reason "The cue leaves the timing open\."/);
  assert.match(contrast, /Tutor retry choice contrast\n  Retry reason "Contrast already with a long time ago\."\n  Applied retry choice keep/);
  assert.match(keep, /Retry decision · tutor · original grade incorrect\n  Answer event keep-answer/);
  assert.match(keep, /Tutor retry choice keep\n  Retry reason "Yesterday changes the time\."/);
  assert.match(release, /Retry decision · tutor · original grade incorrect\n  Answer event release-answer/);
  assert.match(release, /Tutor retry choice release\n  Retry reason "The answer expresses the intended relationship\."/);
  assert.match(release, /Model "fixture-model"\n  Prompt version "feedback-v5"/);
  assert.doesNotMatch(keep + release, /Applied retry choice/);
});

test('shadow comparisons include misses with no annotation, preserve tutor context, and stay read-only', t => {
  const dir = mkdtempSync(join(tmpdir(), 'journal-answer-evidence-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, 'fixture.sqlite');
  const at = '2026-12-05T15:00:00.000Z';
  {
    using db = new DatabaseSync(path);
    createRecordTables(db);
    initializeRecallShadows(db);
    for (const id of ['plain', 'annotated']) {
      appendEvent(db, { id, at, kind: 'answer', surface: 'practice', ref: 'card', text: '答',
        context: { prompt: 'fixture cue', reference: '示例' } });
      beginRecallShadow(db, id, 'trial', id === 'annotated');
      finishRecallShadowCall(db, id, { arm: 'meaning-binary', policyVersion: 'trial', provider: 'openai', model: 'test',
        servedModel: 'revision', selectedId: 'yes', probabilities: { yes: 0.95, no: 0.05 }, confidence: 0.95,
        elapsedMs: 123, error: null, inputTokens: 77, outputTokens: 0, costUsd: 0.00001 });
    }
    addJudgment(db, { id: 'tutor', at, eventId: 'annotated', source: 'tutor', body: {
      kind: 'valid_alternative', reason: 'Fits.', text: '答', reference: '示例', correct: false,
    } });
  }
  const original = readFileSync(path);
  const report = run(path);
  assert.match(report, /2 entries/);
  assert.match(report, /Answer event plain · card card\n  Cue "fixture cue"\n  Answer "答" · reference "示例"\n  Shadow policy trial · tutor judgment tutor_unavailable/);
  assert.match(report, /Reason "Fits\."\n  Shadow policy trial · tutor judgment valid_alternative/);
  assert.match(report, /Binary yes · probabilities \{"yes":0\.95,"no":0\.05\} · 123 ms · revision\n  Four-way pending/);
  assert.deepEqual(readFileSync(path), original);
});

test('the evidence command includes submitted grades with and without other evidence', t => {
  const dir = mkdtempSync(join(tmpdir(), 'journal-answer-evidence-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, 'fixture.sqlite');
  const answers = [
    { id: 'reference', text: '毫无关系', correct: true, gradeSource: 'rule' },
    { id: 'listed', text: '没有关系', correct: true, gradeSource: 'rule' },
    { id: 'accepted', text: '毫不相关', correct: true, gradeSource: 'tutor', tutorVerdict: 'valid_alternative' },
    { id: 'ambiguous', text: '灯亮了', correct: false, gradeSource: 'tutor', tutorVerdict: 'ambiguous_cue' },
    { id: 'missed', text: '有关', correct: false, gradeSource: 'tutor', tutorVerdict: 'miss' },
    { id: 'fallback', text: '相同', correct: false, gradeSource: 'rule_fallback' },
  ] as const;
  {
    using db = new DatabaseSync(path);
    createRecordTables(db);
    initializeRecallShadows(db);
    for (const [i, answer] of answers.entries()) {
      const { id, text, ...grade } = answer;
      const at = `2026-12-05T15:00:0${i}.000Z`;
      const reference = id === 'ambiguous' ? '她眼睛一亮' : '毫无关系';
      const prompt = id === 'ambiguous' ? 'It lit up.' : 'completely unrelated';
      appendEvent(db, { id, at, kind: 'answer', surface: 'practice', ref: 'card', text,
        context: { kind: 'recall', prompt, reference, ...grade } });
      if (id === 'listed' || id === 'accepted') {
        addJudgment(db, { id: id + '-judgment', at, eventId: id, source: grade.gradeSource,
          body: { kind: 'valid_alternative', text, reference, correct: grade.correct,
            reason: 'Fits the complete cue.', ...(id === 'listed' && { matchedForm: text }) } });
      }
      if (id === 'ambiguous') {
        addJudgment(db, { id: id + '-judgment', at, eventId: id, source: 'tutor',
          body: { kind: 'ambiguous_cue', text, reference, correct: grade.correct,
            reason: 'The referent was missing.', learnerReading: 'A light came on.',
            intendedReading: 'Her eyes lit up.' } });
      }
    }
    beginRecallShadow(db, 'accepted', 'trial', true);
    beginRecallShadow(db, 'fallback', 'trial', false);
    appendEvent(db, { id: 'choice', at: '2026-12-05T16:00:00.000Z', kind: 'answer', surface: 'practice',
      ref: 'choice-card', text: '毫无关系', context: { kind: 'choice', correct: true } });
    appendEvent(db, { id: 'reveal', at: '2026-12-05T16:00:00.000Z', kind: 'answer', surface: 'practice',
      ref: 'reveal-card', text: '', context: { kind: 'recall', correct: false, outcome: 'revealed' } });
  }

  const original = readFileSync(path);
  const report = run(path);
  assert.match(report, /6 entries/);
  assert.match(report, /recorded grade correct\n  Answer event reference · card card/);
  assert.match(report, /recorded grade correct\n  Answer event accepted · card card/);
  assert.match(report, /Grade source tutor · tutor verdict valid_alternative/);
  assert.match(report, /Grade source tutor · tutor verdict ambiguous_cue/);
  assert.match(report, /Grade source tutor · tutor verdict miss/);
  assert.match(report, /Grade source rule_fallback/);
  assert.doesNotMatch(report, /Answer event (choice|reveal) /);

  const entries = JSON.parse(run(path, '--json'));
  assert.deepEqual(entries.map(({ answerId, submission, correct, gradeSource, tutorVerdict }: {
    answerId: string; submission: string; correct: boolean; gradeSource: string; tutorVerdict: string | null;
  }) => ({ id: answerId, text: submission, correct, gradeSource, tutorVerdict })),
    [...answers].reverse().map(answer => ({ tutorVerdict: null, ...answer })));
  assert.equal(entries[0].shadow.judgment, 'tutor_unavailable');
  assert.equal(entries[3].shadow.judgment, 'valid_alternative');
  assert.equal(entries[4].evidence[0].body.matchedForm, '没有关系');
  assert.equal(entries[5].reference, '毫无关系');
  assert.deepEqual(readFileSync(path), original);
});
