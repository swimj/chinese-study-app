// Admission judgments for reader encounters have no corresponding learner event.
import { isDeepStrictEqual } from 'node:util';
import type { DatabaseSync } from 'node:sqlite';
import { isAdmission, withEncounterEvidence, type AdmissionBody, type AdmissionDecision } from './admission.ts';
import { distinctLookupSources, type LookupEncounter } from './lookup-encounters.ts';
import { upsertTarget, type JudgmentRecord, type RecordedEvent, type Target } from './record.ts';

export const MIN_LOOKUPS = 2;
export const LOOKUP_REVIEWS_PER_PASS = 3;
export type LookupReview = { encounter: LookupEncounter; source: string; body: AdmissionBody; at: string };
export type LookupOutcome = { encounter: LookupEncounter; decision: AdmissionDecision };
export const lookupKey = (e: LookupEncounter) => JSON.stringify([e.form, e.acceptedSenseId]);

export function lookupReviews(db: DatabaseSync): LookupReview[] {
  if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='lookup_admissions'").get()) return [];
  return db.prepare('SELECT source, body_json, at FROM lookup_admissions ORDER BY rowid').all().map(row => {
    const body: AdmissionBody = JSON.parse(String(row.body_json));
    const encounter = body.request?.forms[0]?.encounters?.lookups?.[0];
    if (!encounter) throw new Error('Lookup admission is missing its encounter');
    return { encounter, source: String(row.source), body, at: String(row.at) };
  });
}

/** Commit within the caller's SQLite transaction alongside any admitted target. */
export function storeLookupReview(db: DatabaseSync, encounter: LookupEncounter, source: string, body: AdmissionBody, at: string) {
  db.exec('CREATE TABLE IF NOT EXISTS lookup_admissions(at TEXT NOT NULL, source TEXT NOT NULL, body_json TEXT NOT NULL)');
  db.prepare('INSERT INTO lookup_admissions(at,source,body_json) VALUES (?,?,?)').run(at, source, JSON.stringify(body));
  if (body.decisions[0]?.admit)
    upsertTarget(db, { form: encounter.form, pinyin: encounter.pinyin, gloss: encounter.gloss, at, origin: 'lookup' });
}

// The occurrence highlight was added after admission judgments already existed.
function sameAdmissionEvidence({ contextStart: _a, ...a }: LookupEncounter, { contextStart: _b, ...b }: LookupEncounter) {
  return isDeepStrictEqual(a, b);
}

export function lookupCandidates(encounters: LookupEncounter[], reviews: LookupReview[], source: string, force = false) {
  const latest = new Map(reviews.map(review => [lookupKey(review.encounter), review]));
  const queue = [];
  for (const encounter of encounters) {
    if (encounter.count < MIN_LOOKUPS) continue;
    const prior = latest.get(lookupKey(encounter));
    const changed = !prior || prior.source !== source || !sameAdmissionEvidence(prior.encounter, encounter);
    if (!changed && !prior.body.failed && !force) continue;
    // Unseen evidence first. Retry failures before rotating through unchanged operator reruns.
    queue.push({ encounter, order: changed ? 0 : prior.body.failed ? 1 : 2, reviewedAt: prior?.at ?? '' });
  }
  return queue.sort((a, b) => a.order - b.order || a.reviewedAt.localeCompare(b.reviewedAt) ||
    distinctLookupSources(b.encounter) - distinctLookupSources(a.encounter) || b.encounter.count - a.encounter.count ||
    b.encounter.lastAt.localeCompare(a.encounter.lastAt) || lookupKey(a.encounter).localeCompare(lookupKey(b.encounter)))
    .slice(0, LOOKUP_REVIEWS_PER_PASS).map(item => item.encounter);
}

export function lookupRequest(encounter: LookupEncounter, events: RecordedEvent[], judgments: JudgmentRecord[]) {
  const { form, gloss, pinyin, sentence } = encounter;
  return withEncounterEvidence({
    origin: 'lookup', forms: [{ form, gloss, pinyin, example: '' }], explicit: false,
    sent: '', context: sentence, replies: [], explanation: '',
  }, events, judgments, [], [encounter]);
}

/** Use a completed judgment only for the evidence it assessed. In particular, a
 * new contextual answer may change the meaning even when both sense IDs are null. */
export function lookupOutcomes(encounters: LookupEncounter[], reviews: LookupReview[], supports?: (sample: LookupEncounter) => boolean): LookupOutcome[] {
  const completed = new Map<string, LookupReview>();
  for (const review of reviews) {
    if (!review.body.failed) completed.set(lookupKey(review.encounter), review);
  }
  return encounters.flatMap(encounter => {
    const review = completed.get(lookupKey(encounter));
    if (!review || encounter.count < MIN_LOOKUPS) return [];
    // More taps on the same sense can merit another review. Until then
    // keep the previous grant and its actual teaching sample.
    const prior = review.encounter;
    if (review.body.decisions[0].admit && encounter.count > prior.count && encounter.firstAt === prior.firstAt &&
        encounter.gloss === prior.gloss && encounter.pinyin === prior.pinyin && supports?.(prior))
      return [{ encounter: prior, decision: review.body.decisions[0] }];
    if (!sameAdmissionEvidence(encounter, prior)) return [];
    return [{ encounter, decision: review.body.decisions[0] }];
  });
}

export function admittedWithLookups(intakeGrants: ReadonlyMap<string, string>, outcomes: LookupOutcome[],
  withdrawals: ReadonlyMap<string, string>) {
  const allowed = new Map(intakeGrants);
  for (const { decision } of outcomes)
    if (decision.admit && !allowed.has(decision.form)) allowed.set(decision.form, decision.reason);
  for (const form of withdrawals.keys()) allowed.delete(form);
  return allowed;
}

/** Losing the last grant for a spelling retires it, however it first earned admission. */
export function retiredAdmissionForms(
  judgments: JudgmentRecord[], legacyTargets: Target[], reviews: LookupReview[], admittedNow: ReadonlyMap<string, string>,
  withdrawals: ReadonlyMap<string, string>,
) {
  const retired = new Set(legacyTargets.map(t => t.form));
  function collect(body: AdmissionBody) {
    if (body.failed) return;
    for (const decision of body.decisions) if (decision.admit) retired.add(decision.form);
  }
  for (const judgment of judgments)
    if (isAdmission(judgment.source)) collect(judgment.body as AdmissionBody);
  for (const review of reviews) collect(review.body);
  for (const form of admittedNow.keys()) retired.delete(form);
  for (const form of withdrawals.keys()) retired.add(form);
  return retired;
}
