import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { createActivity } from './activity.ts';
import { beginRecallShadow, finishRecallShadowCall, initializeRecallShadows, recallShadowTrace } from './recall-shadow-activity.ts';
import type { RecallShadowResult } from '../practice/recall-shadow-provider.ts';
import { addJudgment, appendEvent, createRecordTables } from '../storage/record.ts';

const version = 'shadow-test-v1';
const at = new Date().toISOString();
function recordAnswer(db: DatabaseSync, id: string, time = at) {
  appendEvent(db, { id, kind: 'answer', surface: 'practice', at: time, text: '私人回答', ref: 'card',
    context: { prompt: 'private cue', reference: '参考', correct: false } });
}
function binary(yes: number, elapsedMs = 200): RecallShadowResult {
  return { arm: 'meaning-binary', policyVersion: version, provider: 'openai', model: 'test', servedModel: 'test-rev',
    selectedId: yes > 0.5 ? 'yes' : 'no', probabilities: { yes, no: 1 - yes }, confidence: Math.max(yes, 1 - yes),
    elapsedMs, error: null, inputTokens: 150, outputTokens: 0, costUsd: 0.00001 };
}
const graded: RecallShadowResult = { ...binary(0.2), arm: 'meaning-graded', provider: 'openrouter', selectedId: 'cue_mismatch',
  confidence: 0.49, probabilities: { fits: 0.19, typo: 0.22, cue_mismatch: 0.49, miss: 0.1 } };

test('the feedback transaction claims an answer once; a peer result survives interruption without a retry', () => {
  using db = new DatabaseSync(':memory:');
  createRecordTables(db);
  initializeRecallShadows(db);
  recordAnswer(db, 'a');
  db.exec('BEGIN');
  assert.equal(beginRecallShadow(db, 'a', version, false), true);
  db.exec('ROLLBACK');
  assert.equal(recallShadowTrace(db, 'a'), null);

  assert.equal(beginRecallShadow(db, 'a', version, true), true);
  finishRecallShadowCall(db, 'a', graded);
  assert.equal(beginRecallShadow(db, 'a', 'new-version', false), false);
  assert.throws(() => finishRecallShadowCall(db, 'a', graded), /unfinished/);
  initializeRecallShadows(db);
  assert.deepEqual(recallShadowTrace(db, 'a'), {
    version, answerId: 'a', judgment: 'none', interrupted: false, binary: null, fourWay: graded,
    cue: 'private cue', reference: '参考', submission: '私人回答',
  });
  const receipt = db.prepare('SELECT * FROM activity_recall_shadows').get();
  assert.doesNotMatch(JSON.stringify(receipt), /private cue|私人回答|参考/);

  db.exec('UPDATE activity_recall_shadows SET ownerPid=2147483647');
  initializeRecallShadows(db);
  assert.equal(beginRecallShadow(db, 'a', version, true), false);
  assert.equal(recallShadowTrace(db, 'a')?.interrupted, true);
  assert.deepEqual(recallShadowTrace(db, 'a')?.fourWay, graded);
  const group = createActivity(db).report(1).typedRecallShadow[0];
  assert.equal(group.binary.interrupted, 1);
  assert.equal(group.fourWay.interrupted, 0);
  assert.equal(group.binary.latency.count, 0);
});

test('Model activity compares both arms against tutor annotations and counts all answers in the event-time window', async () => {
  using db = new DatabaseSync(':memory:');
  createRecordTables(db);
  const activity = createActivity(db);
  const cases = [
    { id: 'a', yes: 0.9, judgments: ['ambiguous_cue'], judgment: 'ambiguous_cue', band: 'atLeast90' },
    { id: 'b', yes: 0.7, judgments: ['valid_alternative', 'ambiguous_cue'], judgment: 'valid_alternative + ambiguous_cue', band: '70to80' },
    { id: 'c', yes: 0.8499, judgments: ['valid_alternative'], judgment: 'valid_alternative', band: '80to85' },
    { id: 'd', yes: 0.99, judgments: [], judgment: 'tutor_unavailable', band: 'atLeast90' },
    { id: 'e', yes: 0.03, judgments: ['retry'], judgment: 'none', band: 'below70' },
    { id: 'f', yes: 0.85, judgments: [], judgment: 'none', band: '85to90' },
  ];
  for (const [index, sample] of cases.entries()) {
    recordAnswer(db, sample.id);
    for (const kind of sample.judgments) addJudgment(db, {
      id: sample.id + kind, eventId: sample.id, source: 'tutor', at, body: { kind },
    });
    addJudgment(db, { id: sample.id + '-rule', eventId: sample.id, source: 'rule', at, body: { kind: 'valid_alternative' } });
    await activity.action('Answer practice card', sample.id, async () => activity.link('Typed recall shadow', sample.id));
    beginRecallShadow(db, sample.id, version, sample.id !== 'd');
    finishRecallShadowCall(db, sample.id, binary(sample.yes, (index + 1) * 10));
    finishRecallShadowCall(db, sample.id, index === 0
      ? { ...graded, elapsedMs: 1200, selectedId: null, probabilities: null, confidence: null, error: 'Decision timed out' }
      : graded);
  }
  const old = '2001-01-01T00:00:00.000Z';
  db.prepare("UPDATE activity_spans SET startedAt=? WHERE reference='a'").run(old);
  recordAnswer(db, 'outside', old);
  await activity.action('Answer practice card', 'outside', async () => {});
  beginRecallShadow(db, 'outside', version, true);
  recordAnswer(db, 'new-policy');
  beginRecallShadow(db, 'new-policy', 'shadow-test-v2', true);

  // Fill the list with newer actions. Aggregates and trace links still reach
  // the original answers, even when their action is older than the window.
  for (let i = 0; i < 250; i++) await activity.action('Other', 'other', async () => {});
  const report = activity.report(1);
  assert.equal(report.truncatedActions, true);
  assert.equal(report.actions.some(row => row.label === 'Answer practice card'), false);
  assert.equal(report.typedRecallShadow.length, 2);
  const [pending, group] = report.typedRecallShadow;
  assert.equal(pending.version, 'shadow-test-v2');
  assert.equal(pending.binary.pending, 1);
  assert.equal(group.answers, 6);
  assert.equal(group.threshold, 0.85);
  assert.equal(group.binary.knownUsd.toFixed(6), '0.000060');
  assert.deepEqual(group.binary, { calls: 6, errors: 0, knownUsd: group.binary.knownUsd, unpriced: 0, pending: 0, interrupted: 0, latency: { count: 6, median: 35, p90: 60 } });
  assert.equal(group.fourWay.errors, 1);
  assert.equal(group.fourWay.latency.p90, 1200);
  assert.equal(group.highWithoutEndorsement, 2);
  assert.equal(group.endorsedBelowThreshold, 2);
  assert.deepEqual(group.probabilityBands, cases.toReversed().map(({ judgment, band }) => ({ judgment, band, count: 1 })));
  assert.equal(group.topLabels.find(row => row.judgment === 'none' && row.label === 'cue_mismatch')?.count, 2);
  assert.equal(group.topLabels.some(row => row.judgment === 'ambiguous_cue'), false);
  assert.doesNotMatch(JSON.stringify(group), /私人回答|private cue|参考/);
  const example = group.examples.find(row => row.answerId === 'a')!;
  assert.equal(example.kind, 'highWithoutEndorsement');
  const trace = activity.trace(example.actionId)!.typedRecallShadow!;
  assert.equal(trace.submission, '私人回答');
  assert.deepEqual(trace.binary, binary(0.9, 10));
  assert.equal(trace.fourWay?.error, 'Decision timed out');
  assert.equal(trace.judgment, 'ambiguous_cue');
  assert.equal(activity.trace(report.actions[0].id)?.typedRecallShadow, null);
});
