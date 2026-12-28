import { isUnit, type Store, type Unit } from '../storage/unit.ts';
import type { RecallShadowResult } from '../practice/recall-shadow-provider.ts';
import { recallShadowPolicy } from '../reading/decision-policy.ts';
import { hasRecord } from '../storage/record.ts';

export const recallShadowJob = 'Typed recall shadow';

export function initializeRecallShadows(db: Store) {
  if (isUnit(db)) {
    // The worker acquired a fresh lease. Leave previous results intact and
    // never resubmit an interrupted call, which might have been billed.
    for (const shadow of db.rows.activity_recall_shadows) {
      if (shadow.ownerPid === null) continue;
      db.dirty = true;
      shadow.ownerPid = null;
    }
    return;
  }
  db.exec(`CREATE TABLE IF NOT EXISTS activity_recall_shadows (
    answerId TEXT PRIMARY KEY REFERENCES events(id), version TEXT NOT NULL,
    tutorAvailable INTEGER NOT NULL, ownerPid INTEGER, binary TEXT, fourWay TEXT)`);
  // Another server can share the journal. Keep its in-flight work, and never
  // repeat a request after a crash: it may already have incurred a charge.
  for (const { ownerPid } of db.prepare('SELECT DISTINCT ownerPid FROM activity_recall_shadows WHERE ownerPid IS NOT NULL').all()) {
    try { process.kill(Number(ownerPid), 0); } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ESRCH')
        db.prepare('UPDATE activity_recall_shadows SET ownerPid=NULL WHERE ownerPid=?').run(ownerPid);
    }
  }
}

export function hasRecallShadows(db: Store) {
  return isUnit(db) || !!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='activity_recall_shadows'").get();
}

export function beginRecallShadow(db: Store, answerId: string, version: string, tutorAvailable: boolean) {
  if (isUnit(db)) {
    const shadows = db.rows.activity_recall_shadows;
    if (shadows.some(row => row.answerId === answerId)) return false;
    db.dirty = true;
    shadows.push({ answerId, version, tutorAvailable: Number(tutorAvailable), ownerPid: process.pid, binary: null, fourWay: null });
    return true;
  }
  return db.prepare(`INSERT INTO activity_recall_shadows (answerId,version,tutorAvailable,ownerPid)
    VALUES (?,?,?,?) ON CONFLICT(answerId) DO NOTHING`).run(answerId, version, Number(tutorAvailable), process.pid).changes === 1;
}

export function interruptRecallShadow(db: Store, answerId: string, version: string) {
  if (isUnit(db)) {
    const row = db.rows.activity_recall_shadows.find(r => r.answerId === answerId);
    if (row?.version === version && row.ownerPid === process.pid) {
      db.dirty = true;
      row.ownerPid = null;
    }
    return;
  }
  db.prepare('UPDATE activity_recall_shadows SET ownerPid=NULL WHERE answerId=? AND version=? AND ownerPid=?')
    .run(answerId, version, process.pid);
}

export function finishRecallShadowCall(db: Store, answerId: string, result: RecallShadowResult) {
  const [arm, peer]: ['binary', 'fourWay'] | ['fourWay', 'binary'] = result.arm === 'meaning-binary' ? ['binary', 'fourWay'] : ['fourWay', 'binary'];
  if (isUnit(db)) {
    const row = db.rows.activity_recall_shadows.find(r => r.answerId === answerId);
    if (!row || row.version !== result.policyVersion || row.ownerPid !== process.pid || row[arm] !== null)
      throw new Error('No matching unfinished recall shadow call');
    db.dirty = true;
    row[arm] = JSON.stringify(result);
    if (row[peer] !== null) row.ownerPid = null;
    return;
  }
  const updated = db.prepare(`UPDATE activity_recall_shadows SET ${arm}=?,
    ownerPid=CASE WHEN ${peer} IS NULL THEN ownerPid ELSE NULL END
    WHERE answerId=? AND version=? AND ${arm} IS NULL AND ownerPid=?`)
    .run(JSON.stringify(result), answerId, result.policyVersion, process.pid);
  if (!updated.changes) throw new Error('No matching unfinished recall shadow call');
}

type Judgment = 'valid_alternative' | 'ambiguous_cue' | 'valid_alternative + ambiguous_cue' | 'none' | 'tutor_unavailable';
// Version 1 receipts predate the provider field. Keep their recorded shape in traces.
type StoredCall = Omit<RecallShadowResult, 'provider'> & Partial<Pick<RecallShadowResult, 'provider'>>;
type Shadow = {
  answerId: string; version: string; judgment: Judgment; interrupted: boolean;
  binary: StoredCall | null; fourWay: StoredCall | null;
};

const selectEvidence = `r.answerId,r.version,r.binary,r.fourWay,r.ownerPid,r.tutorAvailable,
  EXISTS(SELECT 1 FROM judgments j WHERE j.event_id=r.answerId AND j.source='tutor'
    AND json_extract(j.body_json,'$.kind')='valid_alternative') AS alternative,
  EXISTS(SELECT 1 FROM judgments j WHERE j.event_id=r.answerId AND j.source='tutor'
    AND json_extract(j.body_json,'$.kind')='ambiguous_cue') AS ambiguity`;
const fromAnswer = "FROM activity_recall_shadows r JOIN events e ON e.id=r.answerId AND e.kind='answer'";

function decode(row: Record<string, unknown>): Shadow {
  const judgment = !row.tutorAvailable ? 'tutor_unavailable'
    : row.alternative && row.ambiguity ? 'valid_alternative + ambiguous_cue'
    : row.alternative ? 'valid_alternative' : row.ambiguity ? 'ambiguous_cue' : 'none';
  return {
    answerId: String(row.answerId), version: String(row.version), judgment,
    interrupted: row.ownerPid === null && (row.binary === null || row.fourWay === null),
    binary: row.binary ? JSON.parse(String(row.binary)) as StoredCall : null,
    fourWay: row.fourWay ? JSON.parse(String(row.fourWay)) as StoredCall : null,
  };
}

function shadowEvidence(db: Unit, query: { answerId: string } | { since: string }) {
  const shadows = new Map(db.rows.activity_recall_shadows.map(row => [row.answerId, row]));
  const links = new Map(db.rows.activity_links.filter(l => l.kind === recallShadowJob).map(l => [l.reference, l.spanId]));
  const alternatives = new Set<string>();
  const ambiguities = new Set<string>();
  for (const judgment of db.rows.judgments) {
    if (judgment.source !== 'tutor' || !shadows.has(judgment.event_id)) continue;
    const { kind } = JSON.parse(judgment.body_json);
    if (kind === 'valid_alternative') alternatives.add(judgment.event_id);
    if (kind === 'ambiguous_cue') ambiguities.add(judgment.event_id);
  }
  return db.rows.events.filter(e => e.kind === 'answer' && shadows.has(e.id) &&
    ('answerId' in query ? e.id === query.answerId : e.at !== null && e.at >= query.since))
    .sort((a, b) => (b.at ?? '').localeCompare(a.at ?? '') || b.seq - a.seq)
    .map(event => {
      const { prompt, reference } = JSON.parse(event.context_json);
      return { ...shadows.get(event.id)!, alternative: alternatives.has(event.id), ambiguity: ambiguities.has(event.id),
        actionId: links.get(event.id) ?? null, cue: prompt ?? null, reference: reference ?? null, submission: event.text };
    });
}

export function recallShadowTrace(db: Store, answerId: string) {
  if (!isUnit(db) && (!hasRecord(db) || !hasRecallShadows(db))) return null;
  const row = isUnit(db) ? shadowEvidence(db, { answerId })[0] : db.prepare(`SELECT ${selectEvidence},e.text AS submission,
    json_extract(e.context_json,'$.prompt') AS cue, json_extract(e.context_json,'$.reference') AS reference
    ${fromAnswer} WHERE r.answerId=?`).get(answerId);
  return row ? { ...decode(row), cue: row.cue, submission: row.submission, reference: row.reference } : null;
}

function summarizeArm(shadows: Shadow[], arm: 'binary' | 'fourWay') {
  const calls = shadows.flatMap(row => row[arm] ? [row[arm]] : []);
  const times = calls.map(call => call.elapsedMs).sort((a, b) => a - b);
  const count = times.length;
  return {
    calls: count, errors: calls.filter(call => call.error !== null).length,
    knownUsd: calls.reduce((total, call) => total + (call.costUsd ?? 0), 0),
    unpriced: calls.filter(call => call.costUsd === null).length,
    pending: shadows.filter(row => !row[arm] && !row.interrupted).length,
    interrupted: shadows.filter(row => !row[arm] && row.interrupted).length,
    latency: { count, median: count ? (times[Math.floor((count - 1) / 2)] + times[Math.floor(count / 2)]) / 2 : null,
      p90: count ? times[Math.ceil(count * 0.9) - 1] : null },
  };
}

function binaryBand(yes: number) {
  if (yes < 0.70) return 'below70';
  if (yes < 0.80) return '70to80';
  if (yes < 0.85) return '80to85';
  if (yes < 0.90) return '85to90';
  return 'atLeast90';
}

type ExampleKind = 'highWithoutEndorsement' | 'endorsedBelowThreshold';
type Example = { kind: ExampleKind; actionId: string; answerId: string };

function summarizeVersion(version: string, rows: (Shadow & { actionId: string | null })[]) {
  const probabilityBands: { judgment: Judgment; band: ReturnType<typeof binaryBand>; count: number }[] = [];
  const topLabels: { judgment: Judgment; label: string; count: number }[] = [];
  const examples: Example[] = [];
  const differences = { highWithoutEndorsement: 0, endorsedBelowThreshold: 0 };
  for (const row of rows) {
    const { judgment, binary, fourWay } = row;
    const yes = binary?.probabilities?.yes;
    if (binary?.error === null && yes !== undefined) {
      const band = binaryBand(yes);
      const bucket = probabilityBands.find(b => b.judgment === judgment && b.band === band);
      if (bucket) bucket.count++;
      else probabilityBands.push({ judgment, band, count: 1 });

      const endorsed = judgment === 'valid_alternative' || judgment === 'valid_alternative + ambiguous_cue';
      const confidentYes = yes >= recallShadowPolicy.threshold;
      const kind = endorsed && !confidentYes ? 'endorsedBelowThreshold'
        : !endorsed && judgment !== 'tutor_unavailable' && confidentYes ? 'highWithoutEndorsement' : null;
      if (kind) {
        differences[kind]++;
        if (row.actionId && examples.filter(sample => sample.kind === kind).length < 3)
          examples.push({ kind, actionId: row.actionId, answerId: row.answerId });
      }
    }
    if (fourWay?.error === null && fourWay.selectedId) {
      const label = fourWay.selectedId;
      const bucket = topLabels.find(b => b.judgment === judgment && b.label === label);
      if (bucket) bucket.count++;
      else topLabels.push({ judgment, label, count: 1 });
    }
  }
  return { version, threshold: recallShadowPolicy.threshold, answers: rows.length,
    binary: summarizeArm(rows, 'binary'), fourWay: summarizeArm(rows, 'fourWay'),
    ...differences, probabilityBands, topLabels, examples };
}

export function recallShadowSummary(db: Store, since: string) {
  if (!isUnit(db) && !hasRecord(db)) return [];
  const rows = isUnit(db) ? shadowEvidence(db, { since }) : db.prepare(`SELECT ${selectEvidence},
    l.spanId AS actionId ${fromAnswer}
    LEFT JOIN activity_links l ON l.kind=? AND l.reference=r.answerId
    WHERE e.at>=? ORDER BY e.at DESC,e.seq DESC`).all(recallShadowJob, since);
  const versions = new Map<string, (Shadow & { actionId: string | null })[]>();
  for (const row of rows) {
    const answer = { ...decode(row), actionId: row.actionId === null ? null : String(row.actionId) };
    const group = versions.get(answer.version);
    if (group) group.push(answer);
    else versions.set(answer.version, [answer]);
  }
  return Array.from(versions, ([version, answers]) => summarizeVersion(version, answers));
}
