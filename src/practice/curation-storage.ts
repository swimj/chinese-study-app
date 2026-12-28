// A curation pass is atomic with its selections. These operations modify
// the current learner's unit or the current local transaction. The worker
// decides what should happen, including rechecking after a model call.
import { isUnit, type Store, type Unit } from '../storage/unit.ts';
import type { Pass as Comparison } from './curation-history.ts';
import type { Candidate, collectCuration } from './curation-pool.ts';
import type { Group } from './curation-report.ts';
import type { QueuedCard } from '../../journal.ts';
import * as local from './curation-local.ts';
import { hasPracticeSlice } from '../storage/practice-storage.ts';
import type { PracticeRequest } from './practice-requests.ts';
import type { Plan } from './curation-worker.ts';

export function initializeCuration(db: Store) {
  if (!isUnit(db)) local.initializeCuration(db);
}

export function initializeRequests(db: Store) {
  if (!isUnit(db)) local.initializeRequests(db);
}

type Rows = Unit['rows'];

// Comparison history
type Decision = Rows['curation_decisions'][number];
type Revision = Rows['curation_revisions'][number];
type Pass = Rows['curation_passes'][number] & import('../storage/unit.ts').ComparisonTrace;
type Member = Rows['curation_members'][number];
type Preparation = Rows['curation_preparations'][number];

export function insertPass(db: Store, info: Comparison, { input, eventIds }: Pick<ReturnType<typeof collectCuration>, 'input' | 'eventIds'>,
  promptHash: string, lookupHash: string) {
  const pass: Omit<Pass, 'seq' | 'previous'> = {
    id: info.id, at: info.at, day: info.day, trigger: info.trigger, model: info.model, version: info.version,
    instructions: info.instructions, prompt_hash: promptHash, effort: info.effort,
    usage_json: JSON.stringify(info.usage ?? null), raw_json: JSON.stringify(info.raw ?? null), failure: info.failure ?? null,
    input_json: JSON.stringify(info.input), event_ids_json: JSON.stringify(eventIds), lookup_hash: lookupHash,
    snapshot_json: JSON.stringify(input), stock_json: info.stock ? JSON.stringify(info.stock) : null, review_cause: info.reviewCause ?? null,
  };
  if (isUnit(db)) {
    const previous = db.rows.curation_passes.at(-1)?.id ?? null;
    db.rows.curation_passes.push({ ...pass, previous, seq: db.next('curation_passes') });
  } else {
    db.prepare(`INSERT INTO curation_passes(id,at,day,trigger,previous,model,version,instructions,prompt_hash,effort,
      usage_json,raw_json,failure,input_json,event_ids_json,lookup_hash,snapshot_json,stock_json,review_cause)
      VALUES (?,?,?,?,(SELECT id FROM curation_passes ORDER BY seq DESC LIMIT 1),?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
      pass.id, pass.at, pass.day, pass.trigger, pass.model, pass.version, pass.instructions, pass.prompt_hash,
      pass.effort, pass.usage_json, pass.raw_json, pass.failure, pass.input_json, pass.event_ids_json,
      pass.lookup_hash, pass.snapshot_json, pass.stock_json, pass.review_cause);
  }
}

export function recordMember(db: Store, pass: string, c: Candidate, decision: string | null, assessment: string | null) {
  const member: Member = { pass, candidate: c.id, key: c.key, forms_json: JSON.stringify(c.forms), decision, assessment };
  if (isUnit(db)) db.rows.curation_members.push(member);
  else db.prepare('INSERT INTO curation_members VALUES (?,?,?,?,?,?)').run(
    member.pass, member.candidate, member.key, member.forms_json, member.decision, member.assessment);
}

export function opportunityFor(db: Store, keys: string) {
  return isUnit(db) ? db.rows.curation_opportunities.find(o => o.keys_json === keys)
    : db.prepare('SELECT id FROM curation_opportunities WHERE keys_json=?').get(keys);
}

export function addOpportunity(db: Store, id: string, keys: string) {
  if (isUnit(db)) db.rows.curation_opportunities.push({ id, keys_json: keys });
  else db.prepare('INSERT INTO curation_opportunities VALUES (?,?)').run(id, keys);
}

export function revisionMatches(db: Store, id: string, opportunity: string, forms: string, evidence: string, focus: string,
  objectives: string, introduction: string) {
  if (isUnit(db)) return db.rows.curation_revisions.some(r => r.id === id && r.opportunity === opportunity &&
    r.forms_json === forms && r.evidence_json === evidence && r.focus === focus &&
    r.objectives_json === objectives && r.introduction === introduction);
  return db.prepare(`SELECT 1 FROM curation_revisions
    WHERE id=? AND opportunity=? AND forms_json=? AND evidence_json=? AND focus=? AND objectives_json=? AND introduction=?`)
    .get(id, opportunity, forms, evidence, focus, objectives, introduction);
}

export function addRevision(db: Store, revision: {
  id: string; opportunity: string; pass: string; predecessors: string[]; reason: string;
  forms: string; evidence: string; focus: string; objectives: string; introduction: string;
}) {
  const { forms, evidence, objectives, predecessors, ...fields } = revision;
  const row: Revision = { ...fields, forms_json: forms, evidence_json: evidence, objectives_json: objectives,
    predecessors_json: JSON.stringify(predecessors) };
  if (isUnit(db)) db.rows.curation_revisions.push(row);
  else db.prepare('INSERT INTO curation_revisions VALUES (?,?,?,?,?,?,?,?,?,?)').run(
    row.id, row.opportunity, row.pass, row.predecessors_json, row.reason, row.forms_json, row.evidence_json,
    row.focus, row.objectives_json, row.introduction);
}

export function addDecision(db: Store, pass: string, id: string, revision: string, group: Group) {
  const row: Decision = { id, pass, revision, disposition: group.decision, rank: group.rank, body_json: JSON.stringify(group) };
  if (isUnit(db)) db.rows.curation_decisions.push(row);
  else db.prepare('INSERT INTO curation_decisions VALUES (?,?,?,?,?,?)').run(
    row.id, row.pass, row.revision, row.disposition, row.rank, row.body_json);
}

export function linkTeaching(db: Store, revision: string, teachingId: number, objective: string) {
  if (isUnit(db)) {
    const links = db.rows.opportunity_teaching;
    if (!links.some(r => r.revision === revision && r.teaching_id === teachingId))
      links.push({ revision, teaching_id: teachingId, objective });
  } else db.prepare('INSERT OR IGNORE INTO opportunity_teaching VALUES (?,?,?)').run(revision, teachingId, objective);
}

// Index the prior decisions once per comparison, outside the candidate loop.
export function priorDecision(db: Store) {
  if (!isUnit(db)) {
    const read = db.prepare(`SELECT d.revision, d.disposition, r.focus, p.at, d.body_json ->> '$.rationale' AS rationale,
      d.body_json ->> '$.infeasibilityReason' AS infeasibilityReason,
      coalesce((SELECT e.value ->> '$.identity' FROM json_each(r.evidence_json) e
        WHERE e.value ->> '$.key'=m.key), m.key) AS identity
      FROM curation_members m JOIN curation_passes p ON p.id=m.pass
      JOIN curation_decisions d ON d.id=m.decision JOIN curation_revisions r ON r.id=d.revision
      WHERE m.key IN (SELECT value FROM json_each(?)) AND m.forms_json=?
      ORDER BY m.key=? DESC, p.seq DESC LIMIT 1`);
    return (keys: string[], forms: string[]) => read.get(JSON.stringify(keys), JSON.stringify(forms), keys[0]);
  }
  const decisions = new Map(db.rows.curation_decisions.map(r => [r.id, r]));
  const revisions = new Map(db.rows.curation_revisions.map(r => [r.id, r]));
  const passes = new Map(db.rows.curation_passes.map(r => [r.id, r]));
  const byKey = new Map<string, Map<string, Member>>();
  for (const m of db.rows.curation_members) {
    if (!m.decision) continue;
    let rows = byKey.get(m.key);
    if (!rows) byKey.set(m.key, rows = new Map());
    const current = rows.get(m.forms_json);
    if (!current || passes.get(current.pass)!.seq < passes.get(m.pass)!.seq) rows.set(m.forms_json, m);
  }
  return (keys: string[], forms: string[]) => {
    const serialized = JSON.stringify(forms);
    let latest: Member | undefined;
    for (const key of keys) {
      const candidate = byKey.get(key)?.get(serialized);
      if (!candidate) continue;
      if (!latest || passes.get(candidate.pass)!.seq > passes.get(latest.pass)!.seq) latest = candidate;
      if (key === keys[0]) break;
    }
    if (!latest) return;
    const { key, pass, decision } = latest;
    const d = decisions.get(decision!)!;
    const r = revisions.get(d.revision)!;
    const evidence: { key: string; identity?: string }[] = JSON.parse(r.evidence_json);
    const { rationale, infeasibilityReason } = JSON.parse(d.body_json) as { rationale: string; infeasibilityReason?: string };
    return { revision: d.revision, disposition: d.disposition, focus: r.focus, at: passes.get(pass)!.at, rationale,
      infeasibilityReason, identity: evidence.find(e => e.key === key)?.identity ?? key };
  };
}

export function decisionRows(db: Store, id: string) {
  if (!isUnit(db)) return db.prepare(`SELECT d.id, d.revision AS decisionRevision, d.body_json, r.opportunity, r.predecessors_json,
    r.reason, r.forms_json, r.evidence_json, p.*
    FROM curation_decisions d JOIN curation_revisions r ON r.id=d.revision
    LEFT JOIN curation_preparations p ON p.decision=d.id
    WHERE d.pass=? ORDER BY d.rank NULLS LAST, d.rowid`).all(id);
  const revisions = new Map(db.rows.curation_revisions.map(r => [r.id, r]));
  const preparations = new Map(db.rows.curation_preparations.map(r => [r.decision, r]));
  return db.rows.curation_decisions.filter(d => d.pass === id)
    .sort((a, b) => (a.rank ?? Infinity) - (b.rank ?? Infinity))
    .map(d => ({ ...revisions.get(d.revision)!, ...d, decisionRevision: d.revision, ...preparations.get(d.id) }));
}

export function teachingLinks(db: Store, revision: string) {
  if (!isUnit(db)) return db.prepare('SELECT teaching_id, objective FROM opportunity_teaching WHERE revision=?').all(revision);
  return db.rows.opportunity_teaching.filter(row => row.revision === revision)
    .map(({ teaching_id, objective }) => ({ teaching_id, objective }));
}

// Preparation queue

export function currentPreparations(db: Store) {
  if (!isUnit(db)) return db.prepare(`SELECT p.plan,p.card,p.at,p.detail,
      CASE WHEN p.status='selected' THEN p.attempts->0 END AS rejection FROM curation_preparations p
    JOIN curation_decisions d ON d.id=p.decision JOIN curation_passes batch ON batch.id=d.pass
    WHERE p.status IN ('selected','ready')
    ORDER BY EXISTS(SELECT 1 FROM practice_requests r WHERE r.decision=p.decision) DESC, batch.seq, d.rank, p.rowid`).all();
  const requested = new Set(db.rows.practice_requests.map(r => r.decision));
  const passes = new Map(db.rows.curation_passes.map(p => [p.id, p.seq]));
  const decisions = new Map(db.rows.curation_decisions.map(d => [d.id, d]));
  return db.rows.curation_preparations.filter(p => p.status === 'ready' || p.status === 'selected')
    .sort((a, b) => Number(requested.has(b.decision)) - Number(requested.has(a.decision)) ||
      passes.get(decisions.get(a.decision)!.pass)! - passes.get(decisions.get(b.decision)!.pass)! ||
      (decisions.get(a.decision)!.rank ?? 0) - (decisions.get(b.decision)!.rank ?? 0))
    .map(p => ({ plan: p.plan, card: p.card, at: p.at, detail: p.detail,
      rejection: p.status === 'selected' ? JSON.stringify(JSON.parse(p.attempts)[0]) : null }));
}

export function waitingExercises(db: Store) {
  const ready = isUnit(db) ? db.rows.curation_preparations.filter(p => p.status === 'ready' && p.card !== null)
    : db.prepare("SELECT card FROM curation_preparations WHERE status='ready' AND card IS NOT NULL").all();
  return ready.map(row => JSON.parse(String(row.card)) as QueuedCard);
}

export function selectionStatus(db: Store, decision: string) {
  return isUnit(db) ? db.rows.curation_preparations.find(p => p.decision === decision)!
    : db.prepare('SELECT status,detail FROM curation_preparations WHERE decision=?').get(decision)!;
}

export function changeStatus(db: Store, decision: string, status: string, detail: string, card?: QueuedCard) {
  const at = new Date().toISOString();
  if (isUnit(db)) {
    const row = db.rows.curation_preparations.find(p => p.decision === decision);
    if (!row) return; // Pre-curation sessions can still be retired.
    row.at = at;
    row.status = status;
    row.detail = detail;
    if (card) row.card = JSON.stringify(card);
  } else db.prepare('UPDATE curation_preparations SET status=?, at=?, detail=?, card=coalesce(?,card) WHERE decision=?')
    .run(status, at, detail, card ? JSON.stringify(card) : null, decision);
}

export function recordAttempt(db: Store, decision: string, attempt: object) {
  if (isUnit(db)) {
    const row = db.rows.curation_preparations.find(p => p.decision === decision)!;
    row.attempts = JSON.stringify([...JSON.parse(row.attempts), attempt]);
  } else db.prepare(`UPDATE curation_preparations SET attempts=json_insert(attempts,'$[#]',json(?)) WHERE decision=?`)
    .run(JSON.stringify(attempt), decision);
}

export function markRetired(db: Store, pass: string) {
  if (isUnit(db)) {
    for (const p of db.rows.curation_preparations)
      if (p.status === 'invalidated' && p.retired_in === null) p.retired_in = pass;
  } else db.prepare(`UPDATE curation_preparations SET retired_in=?
    WHERE status='invalidated' AND retired_in IS NULL`).run(pass);
}

// Learner requests

export function recordRequest(db: Store, request: PracticeRequest) {
  const { eventId, title, detail, forms, encounter } = request;
  if (isUnit(db))
    db.rows.practice_requests.push({ event: eventId, title, detail, forms: JSON.stringify(forms), encounter, decision: null });
  else db.prepare('INSERT INTO practice_requests(event,title,detail,forms,encounter) VALUES (?,?,?,?,?)')
    .run(eventId, title, detail, JSON.stringify(forms), encounter);
}

// A private preview may open an older snapshot read-only.
export function requests(db: Store) {
  if (isUnit(db)) return db.rows.practice_requests;
  return db.prepare("SELECT 1 FROM sqlite_schema WHERE name='practice_requests'").get()
    ? db.prepare('SELECT * FROM practice_requests ORDER BY rowid').all() : undefined;
}

export function awaitingPreparation(db: Store) {
  if (isUnit(db)) {
    const pending = new Set(db.rows.curation_preparations.filter(p => p.status === 'selected').map(p => p.decision));
    return db.rows.practice_requests.filter(r => !r.decision || pending.has(r.decision)).map(({ title, detail }) => ({ title, detail }));
  }
  return db.prepare(`SELECT r.title,r.detail FROM practice_requests r
    LEFT JOIN curation_preparations p ON p.decision=r.decision
    WHERE r.decision IS NULL OR p.status='selected' ORDER BY r.rowid`).all()
    .map(row => ({ title: String(row.title), detail: String(row.detail) }));
}

export function requestTitles(db: Store, decision: string) {
  if (isUnit(db)) return db.rows.practice_requests.filter(r => r.decision === decision);
  return db.prepare('SELECT title FROM practice_requests WHERE decision=?').all(decision);
}

export function addActivity(db: Store, activity: { id: string; at: string; source: string; text: string }) {
  if (isUnit(db)) db.append('activity', activity);
  else db.prepare("UPDATE journal SET body=json_insert(body,'$.activity[#]',json(?)),revision=revision+1 WHERE id=1")
    .run(JSON.stringify(activity));
}

export function releaseRequests(db: Store, decision: string) {
  if (isUnit(db)) {
    for (const r of db.rows.practice_requests) if (r.decision === decision) r.decision = null;
  } else db.prepare('UPDATE practice_requests SET decision=NULL WHERE decision=?').run(decision);
}

export function bindRequest(db: Store, event: string, decision: string) {
  if (isUnit(db)) {
    const row = db.rows.practice_requests.find(r => r.event === event && r.decision === null);
    if (!row) return false;
    row.decision = decision;
    return true;
  }
  return !!db.prepare('UPDATE practice_requests SET decision=? WHERE event=? AND decision IS NULL').run(decision, event).changes;
}

export function addPreparation(db: Store, plan: Plan) {
  const row: Preparation = { decision: plan.id, revision: plan.revision, status: 'selected',
    at: new Date().toISOString(), detail: 'Awaiting preparation', plan: JSON.stringify(plan),
    card: null, attempts: '[]', retired_in: null };
  if (isUnit(db)) db.rows.curation_preparations.push(row);
  else db.prepare(`INSERT INTO curation_preparations(decision,revision,status,at,detail,plan)
    VALUES (?,?,?,?,?,?)`).run(row.decision, row.revision, row.status, row.at, row.detail, row.plan);
}

export function hasWaitingRequest(db: Store) {
  return isUnit(db) ? db.rows.practice_requests.some(r => r.decision === null)
    : !!db.prepare('SELECT 1 FROM practice_requests WHERE decision IS NULL LIMIT 1').get();
}

export function latestComparison(db: Store) {
  if (isUnit(db)) return db.rows.curation_passes.findLast(p => p.trigger !== 'schedule');
  const row = db.prepare("SELECT id,at,day,trigger,failure FROM curation_passes WHERE trigger!='schedule' ORDER BY seq DESC LIMIT 1").get();
  if (row) return { id: String(row.id), at: String(row.at), day: String(row.day), trigger: String(row.trigger),
    failure: row.failure === null ? null : String(row.failure) };
}

// Match the pass-local IDs that reached the tutor to their durable source
// keys. An empty list or a full manual check without requests made no call.
export function comparedSubjects(db: Store, pass: string) {
  const stored = isUnit(db) ? db.rows.curation_passes.findLast(p => p.id === pass) : undefined;
  let list = stored?.openList;
  if (!list) {
    const json = isUnit(db) ? stored?.input_json : db.prepare('SELECT input_json FROM curation_passes WHERE id=?').get(pass)?.input_json;
    if (typeof json !== 'string') throw new Error('Missing comparison input for ' + pass);
    const input: Comparison['input'] = JSON.parse(json);
    list = { vacancies: input.vacancies, ids: input.candidates.map(c => c.id) };
  }
  const open = new Set(list.ids);
  const members = isUnit(db) ? db.rows.curation_members.filter(m => m.pass === pass)
    : db.prepare('SELECT candidate,key FROM curation_members WHERE pass=?').all(pass);
  const keys = new Set(members.filter(m => open.has(String(m.candidate))).map(m => String(m.key)));
  if (list.vacancies === 0 && ![...keys].some(key => key.startsWith('request:'))) keys.clear();
  return keys;
}

export function preparationResults(db: Store, pass: string) {
  if (!isUnit(db)) return db.prepare(`SELECT p.status,p.card IS NOT NULL AS prepared,json_array_length(p.attempts) AS attempts
    FROM curation_decisions d JOIN curation_preparations p ON p.decision=d.id WHERE d.pass=?`).all(pass);
  const ids = new Set(db.rows.curation_decisions.filter(d => d.pass === pass).map(d => d.id));
  return db.rows.curation_preparations.filter(p => ids.has(p.decision)).map(p => ({
    status: p.status, prepared: p.card !== null, attempts: JSON.parse(p.attempts).length as number,
  }));
}

export function latestEvent(db: Store) {
  return isUnit(db) ? db.rows.events.at(-1)?.seq ?? 0 : Number(db.prepare('SELECT max(seq) AS n FROM events').get()!.n);
}

export function eventReferences(db: Store, sequences: number[]) {
  const ids: Record<number, string> = {};
  if (isUnit(db)) {
    const index = new Map(db.rows.events.map(e => [e.seq, e.id]));
    for (const seq of sequences) {
      const id = index.get(seq);
      if (!id) throw new Error('Missing review event');
      ids[seq] = id;
    }
  } else {
    const read = db.prepare('SELECT id FROM events WHERE seq=?');
    for (const seq of sequences) ids[seq] = String(read.get(seq)!.id);
  }
  return ids;
}

export function selectingPass(db: Store, decision: string) {
  if (!isUnit(db)) return db.prepare(`SELECT c.id,c.at,c.review_cause FROM curation_decisions d
    JOIN curation_passes c ON c.id=d.pass WHERE d.id=? AND c.trigger='schedule'`).get(decision);
  const id = db.rows.curation_decisions.find(d => d.id === decision)?.pass;
  return db.rows.curation_passes.find(p => p.id === id && p.trigger === 'schedule');
}

export function pendingCheckLinks(db: Store) {
  if (!isUnit(db)) return db.prepare(`SELECT c.id,c.at,c.review_cause,p.decision FROM curation_preparations p
    JOIN curation_decisions d ON d.id=p.decision JOIN curation_passes c ON c.id=d.pass
    WHERE p.status='selected' AND c.trigger='schedule' AND c.review_cause IS NOT NULL`).all();
  const links = [];
  for (const { status, decision } of db.rows.curation_preparations) {
    if (status !== 'selected') continue;
    const pass = selectingPass(db, decision);
    if (pass?.review_cause) links.push({ id: pass.id, at: pass.at, review_cause: pass.review_cause, decision });
  }
  return links;
}

export function evidenceStamp(db: Store) {
  if (isUnit(db)) {
    const { events, judgments, teaching_events, targets, lookup_admissions } = db.rows;
    return [events.at(-1)?.seq, judgments.length, teaching_events.at(-1)?.id, targets.at(-1)?.id,
      lookup_admissions.length, db.journalRevision];
  }
  const counts = db.prepare(`SELECT (SELECT max(seq) FROM events) AS e,
    (SELECT max(rowid) FROM judgments) AS j, (SELECT max(id) FROM teaching_events) AS t,
    (SELECT max(id) FROM targets) AS f, (SELECT revision FROM journal) AS journal`).get();
  if (db.prepare("SELECT 1 FROM sqlite_schema WHERE name='lookup_admissions'").get())
    Object.assign(counts!, db.prepare('SELECT max(rowid) AS admission FROM lookup_admissions').get());
  return counts;
}

export function parentDecision(db: Store, card: string) {
  if (isUnit(db)) return db.rows.curation_servings.findLast(s => s.card === card && s.decision !== null)?.decision;
  const row = db.prepare('SELECT decision FROM curation_servings WHERE card=? AND decision IS NOT NULL ORDER BY rowid DESC LIMIT 1').get(card);
  return row && String(row.decision);
}

export function saveServing(db: Store, row: Rows['curation_servings'][number]) {
  if (isUnit(db)) {
    const servings = db.rows.curation_servings;
    if (!servings.some(s => s.session === row.session && s.card === row.card && s.position === row.position))
      servings.push(row);
  } else db.prepare('INSERT OR IGNORE INTO curation_servings VALUES (?,?,?,?,?,?,?)')
    .run(row.session, row.card, row.position, row.at, row.decision, row.reason, row.detail);
}

// Unit ownership is granted by the PostgreSQL worker. These tokens only
// coordinate overlapping wakes *inside* that unit. Across local handles
// the SQLite lease also needs the process ID.
type Lane = '' | 'review_';
export function holder(db: Store, lane: Lane) {
  if (isUnit(db)) {
    const row = db.rows.curation_worker[0];
    const owner = row[`${lane}owner`];
    return owner ? { owner, pid: null } : undefined;
  }
  const row = db.prepare(`SELECT ${lane}pid AS pid, ${lane}owner AS owner FROM curation_worker`).get()!;
  return row.owner ? { owner: String(row.owner), pid: Number(row.pid) } : undefined;
}

export function acquire(db: Store, lane: Lane, owner: string) {
  if (isUnit(db)) db.rows.curation_worker[0][`${lane}owner`] = owner;
  else db.prepare(`UPDATE curation_worker SET ${lane}pid=?,${lane}owner=?`).run(process.pid, owner);
}

export function release(db: Store, lane: Lane, owner: string) {
  if (isUnit(db)) {
    const row = db.rows.curation_worker[0];
    if (row[`${lane}owner`] === owner) row[`${lane}owner`] = null;
  } else db.prepare(`UPDATE curation_worker SET ${lane}pid=NULL,${lane}owner=NULL WHERE ${lane}owner=?`).run(owner);
}

// Reading positions and practice options inform candidate collection.
export function topicPreferences(db: Store): Candidate['topicPreferences'] {
  if (isUnit(db)) return db.practice.topicPreferences;
  if (!hasPracticeSlice(db)) return;
  const row = db.prepare("SELECT practice -> '$.topicPreferences' AS prefs FROM practice_state WHERE id=1").get();
  return row?.prefs ? JSON.parse(String(row.prefs)) : undefined;
}

export function hasComparisons(db: Store) {
  return isUnit(db) || !!db.prepare("SELECT 1 FROM sqlite_schema WHERE name='curation_passes'").get();
}

export function assignedOpenings(db: Store) {
  if (isUnit(db)) {
    const requested = new Set(db.rows.practice_requests.map(r => r.decision));
    return db.rows.curation_servings
      .filter(s => s.reason === 'Prepared opening' && s.decision !== null && !requested.has(s.decision))
      .map(s => {
        const detail = JSON.parse(s.detail);
        return { at: s.at, card: s.card, day: detail.day, purpose: detail.actual?.purpose };
      });
  }
  if (!db.prepare("SELECT 1 FROM sqlite_schema WHERE name='curation_servings'").get()) return [];
  const requests = db.prepare("SELECT 1 FROM sqlite_schema WHERE name='practice_requests'").get();
  return db.prepare(`SELECT at, card, detail->>'$.day' AS day, detail->>'$.actual.purpose' AS purpose
    FROM curation_servings s WHERE reason='Prepared opening' AND decision IS NOT NULL
    ${requests ? 'AND NOT EXISTS (SELECT 1 FROM practice_requests r WHERE r.decision=s.decision)' : ''}
    ORDER BY rowid`).all();
}

// Writer receipts and assignment history for Model activity

export function successfulCalls(db: Store, reference: string, job?: string) {
  if (!isUnit(db)) {
    if (!db.prepare("SELECT 1 FROM sqlite_schema WHERE name='activity_spans'").get()) return [];
    return db.prepare(`SELECT r.label,r.finishedAt FROM activity_spans j JOIN activity_spans r
      ON r.actionId=j.actionId AND r.parentId=j.id
      WHERE j.reference=? AND j.kind IN ('action','job') AND r.kind IN ('run','model') AND r.outcome='ok'
        ${job ? "AND j.id=? AND j.kind='job'" : ''}`).all(reference, ...(job ? [job] : []));
  }
  const parents = new Map(db.rows.activity_spans
    .filter(s => s.reference === reference && (job ? s.id === job && s.kind === 'job' : ['action','job'].includes(s.kind)))
    .map(s => [s.id, s.actionId]));
  return db.rows.activity_spans.filter(s => s.parentId && parents.get(s.parentId) === s.actionId &&
    (s.kind === 'run' || s.kind === 'model') && s.outcome === 'ok');
}

export function callbackSource(db: Store, card: QueuedCard) {
  if (!isUnit(db)) return db.prepare(`SELECT ref FROM events WHERE kind='callback'
    AND context_json->>'$.cardId'=? AND context_json->>'$.prompt'=?`).get(card.id, card.prompt);
  return db.rows.events.find(e => {
    if (e.kind !== 'callback') return false;
    const context = JSON.parse(e.context_json);
    return context.cardId === card.id && context.prompt === card.prompt;
  });
}

export function retryJudgment(db: Store, event: string) {
  if (!isUnit(db)) return db.prepare(`SELECT at,body_json->>'$.prompt' AS prompt FROM judgments
    WHERE event_id=? AND source='tutor' AND body_json->>'$.kind'='retry'`).get(event);
  for (const row of db.rows.judgments) {
    if (row.event_id !== event || row.source !== 'tutor') continue;
    const body = JSON.parse(row.body_json);
    if (body.kind === 'retry') return { at: row.at, prompt: body.prompt };
  }
}

export function assignments(db: Store, decision: string, card: string) {
  if (!isUnit(db)) return db.prepare(`SELECT s.session,s.reason,s.at AS assigned,p.at AS shown
    FROM curation_servings s LEFT JOIN practice_presentations p ON p.session_id=s.session AND p.card_id=s.card
    WHERE s.decision=? AND s.card=? ORDER BY s.rowid`).all(decision, card);
  const presentations = new Map(db.rows.practice_presentations.filter(p => p.card_id === card)
    .map(p => [p.session_id, p.at]));
  return db.rows.curation_servings.filter(s => s.decision === decision && s.card === card)
    .map(s => ({ session: s.session, reason: s.reason, assigned: s.at, shown: presentations.get(s.session) }));
}

export function assignmentEvents(db: Store, card: string, session: string) {
  if (!isUnit(db)) return db.prepare(`SELECT e.at, CASE
      WHEN e.kind='answer' AND e.context_json->>'$.outcome'='revealed' THEN 'revealed'
      ELSE e.kind END AS kind, undo.at AS undone
    FROM events e LEFT JOIN events undo ON e.kind='admissionWithdrawn'
      AND undo.kind='admissionWithdrawalUndone' AND undo.ref=e.id
    WHERE (e.ref=? OR (e.kind='skip' AND e.context_json->>'$.cardId'=?))
      AND e.kind IN ('answer','lesson','refresh','reminder','knownContrast','skip','admissionWithdrawn')
      AND e.context_json->>'$.sessionId'=? ORDER BY e.seq`).all(card, card, session);
  const undo = new Map(db.rows.events.filter(e => e.kind === 'admissionWithdrawalUndone').map(e => [e.ref, e.at]));
  const actions = [];
  for (const e of db.rows.events) {
    if (e.ref !== card && e.kind !== 'skip') continue;
    if (!['answer','lesson','refresh','reminder','knownContrast','skip','admissionWithdrawn'].includes(e.kind)) continue;
    const context = JSON.parse(e.context_json);
    if (context.sessionId !== session || e.ref !== card && context.cardId !== card) continue;
    actions.push({ at: e.at, kind: e.kind === 'answer' && context.outcome === 'revealed' ? 'revealed' : e.kind,
      undone: e.kind === 'admissionWithdrawn' && undo.get(e.id) });
  }
  return actions;
}

export function decisionPass(db: Store, decision: string) {
  return isUnit(db) ? db.rows.curation_decisions.find(row => row.id === decision)
    : db.prepare('SELECT pass FROM curation_decisions WHERE id=?').get(decision);
}

export function comparisonOutcome(db: Store, id: string) {
  return isUnit(db) ? db.rows.curation_passes.find(row => row.id === id)
    : db.prepare('SELECT trigger,review_cause,failure FROM curation_passes WHERE id=?').get(id);
}

// The working set in PostgreSQL omits old comparison snapshots. The selected
// plan itself retains the original subjects, including senses and non-words.
export function preparationHistory(db: Store) {
  const rows = isUnit(db) ? db.rows.curation_preparations : local.preparationRows(db);
  return rows.map(row => ({
    plan: JSON.parse(String(row.plan)) as Plan, status: String(row.status), detail: String(row.detail),
    card: row.card ? (JSON.parse(String(row.card)) as QueuedCard).id : undefined,
  }));
}

export function practiceDisplays(db: Store) {
  const shown = new Map<string, string>();
  const displays = isUnit(db) ? [...db.rows.practice_presentations,
    ...db.rows.teaching_events.filter(t => t.receipt === 'read:' + t.card_id)] : local.displayRows(db);
  for (const row of displays) {
    const id = String(row.card_id);
    if (!shown.has(id) || shown.get(id)! > String(row.at)) shown.set(id, String(row.at));
  }
  return shown;
}

export function servingDecisions(db: Store) {
  const rows = isUnit(db) ? db.rows.curation_servings : local.servingRows(db);
  return new Map(rows.filter(row => row.decision).map(row => [String(row.card), String(row.decision)]));
}
