import assert from 'node:assert/strict';
import test from 'node:test';
import { activityStep, createActivity } from './activity.ts';
import { devNotes } from '../server/dev-notes.ts';
import { initial } from '../../journal.ts';
import { beginRecallShadow, finishRecallShadowCall, recallShadowTrace } from './recall-shadow-activity.ts';
import { Unit } from '../storage/unit.ts';

function empty() {
  return new Unit(initial(), {
    activity_links: [], activity_reader_comparisons: [], activity_recall_shadows: [], activity_spans: [],
    curation_decisions: [], curation_members: [], curation_opportunities: [], curation_passes: [],
    curation_preparations: [], curation_revisions: [], curation_servings: [], curation_worker: [],
    dev_notes: [], events: [], judgments: [], lookup_admissions: [], opportunity_teaching: [],
    practice_presentations: [], practice_requests: [], reading_import_receipts: [], receipts: [], record_meta: [],
    targets: [], teaching_events: [], tutor_action_confirmations: [],
  });
}

test('activity follows its original action across rollback and worker handoff', async () => {
  const unit = empty();
  const activity = createActivity(unit);
  await activity.action('Answer practice card', 'answer', async () => {
    unit.begin();
    activity.link('Feedback', 'rejected');
    unit.finish(false);
    activity.link('Feedback', 'answer');
    activity.practice('session', 'Daily mix', 'answer');
  });
  assert.deepEqual(unit.rows.activity_links.map(link => link.reference), ['answer']);
  const next = createActivity(new Unit(initial(), structuredClone(unit.rows)));
  await next.background('Feedback', 'answer', async () => {
    await activityStep('model', 'Feedback', async span => {
      span.usage({ usage: { cost: 0.02 } });
    }, { provider: 'openrouter' });
  });
  const report = next.report(1);
  assert.equal(report.actions.length, 1);
  assert.equal(report.actions[0].kind, 'session');
  assert.equal(report.actions[0].knownUsd, 0.02);
  assert.equal(report.summary.backgroundCalls, 1);
  assert.equal(activity.report(1).summary.backgroundCalls, 0);
  assert.equal(next.sessionActions('session')[0].reference, 'answer');
  assert.equal(next.trace(unit.rows.activity_links[0].spanId)?.spans.at(-1)?.label, 'Feedback');
});

test('a fresh worker retains recorded shadow judgments and never repeats interrupted work', () => {
  const unit = empty();
  createActivity(unit);
  const at = new Date().toISOString();
  unit.rows.events.push({ id: 'answer', seq: 1, at, kind: 'answer', ref: null, surface: 'practice',
    text: 'private response', context_json: '{}', targets_json: '[]' });
  unit.rows.judgments.push({ id: 'review', event_id: 'answer', at, source: 'tutor', body_json: '{"kind":"valid_alternative"}' });
  assert.ok(beginRecallShadow(unit, 'answer', 'test', true));
  finishRecallShadowCall(unit, 'answer', { arm: 'meaning-binary', policyVersion: 'test', provider: 'openai',
    model: 'fake', servedModel: 'fake', selectedId: 'yes', probabilities: { yes: 1, no: 0 }, confidence: 1,
    elapsedMs: 2, error: null, inputTokens: 1, outputTokens: 0, costUsd: 0 });
  const reopened = new Unit(initial(), structuredClone(unit.rows));
  const activity = createActivity(reopened);
  assert.equal(beginRecallShadow(reopened, 'answer', 'test', true), false);
  const trace = recallShadowTrace(reopened, 'answer');
  assert.equal(trace?.judgment, 'valid_alternative');
  assert.equal(trace?.interrupted, true);
  const report = activity.report(1);
  assert.equal(report.typedRecallShadow[0].fourWay.interrupted, 1);
  assert.doesNotMatch(JSON.stringify(report), /private response/);
});

test('note retries fill a missing screenshot once and retain their high water mark', () => {
  const unit = empty();
  unit.highWater.dev_notes = 9;
  const notes = devNotes(unit);
  const first = { text: 'sample', clientId: 'retry', context: {} };
  assert.equal(notes.save(first).id, 10);
  assert.equal(notes.save({ ...first, attachmentId: 'a'.repeat(64) }).id, 10);
  assert.equal(notes.save({ ...first, text: 'late', attachmentId: 'b'.repeat(64) }).id, 10);
  const page = notes.after(9);
  assert.equal(page.nextCursor, 10);
  assert.equal(page.notes.length, 1);
  assert.equal(page.notes[0].attachmentId, 'a'.repeat(64));
  assert.equal(page.notes[0].text, 'sample');
});
