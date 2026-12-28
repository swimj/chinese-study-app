import { atomic } from './journal-repository.ts';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { initial } from './journal.ts';
import { lookupRequest, lookupReviews, storeLookupReview } from './src/intake/lookup-admission.ts';
import { appendEvent, createRecordTables, targetByForm, targets, upsertTarget } from './record.ts';
import { evidenceOfTeaching, initializeTeaching, syncTeaching } from './src/practice/teaching-events.ts';
import { Unit } from './unit.ts';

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

test('an admitted encounter and its target commit together in either store', () => {
  using local = new DatabaseSync(':memory:');
  const at = '2026-02-10T02:00:00.000Z';
  const encounter = { form: '散场', pinyin: 'sàn chǎng', gloss: 'end of a show', sentence: '散场了。', documentId: 'reading',
    count: 2, readingCount: 2, acceptedSenseId: null, firstAt: at, lastAt: at };
  const body = { decisions: [{ form: encounter.form, admit: true, reason: 'Met twice' }],
    request: lookupRequest(encounter, [], []) };
  for (const db of [local, empty()]) {
    createRecordTables(db);
    const review = () => storeLookupReview(db, encounter, 'demo/admit-v3', body, at);
    assert.throws(() => atomic(db, () => { review(); throw new Error('cancel'); }), /cancel/);
    assert.deepEqual(lookupReviews(db), []);
    assert.deepEqual(targets(db), []);
    atomic(db, review);
    const target = targetByForm(db, encounter.form);
    assert.equal(target?.origin, 'lookup');
    assert.equal(lookupReviews(db)[0].encounter.form, target.form);
    upsertTarget(db, { form: encounter.form, origin: 'saved', gloss: 'disperse', at });
    assert.deepEqual(targets(db), [{ ...target, origin: 'saved', gloss: 'disperse' }]);
  }
});

test('displayed teaching is indexed once and a flag excludes its evidence in both stores', () => {
  using local = new DatabaseSync(':memory:');
  const at = '2026-02-10T02:00:00.000Z';
  for (const db of [local, empty()]) {
    createRecordTables(db);
    initializeTeaching(db);
    appendEvent(db, { id: 'lesson', kind: 'lesson', text: '', at, surface: 'practice', targets: ['散场'],
      context: { sentences: ['散场了。'] } });
    syncTeaching(db);
    syncTeaching(db);
    assert.deepEqual(evidenceOfTeaching(db, ['散场'], []).map(t => t.excerpt), ['散场了。']);
    appendEvent(db, { id: 'flag', kind: 'flag', ref: 'lesson', text: '', at, surface: 'practice' });
    assert.deepEqual(evidenceOfTeaching(db, ['散场'], []), []);
  }
});
