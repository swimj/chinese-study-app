import { untestedReasons, type Untested } from './untested.ts';
// The comparison history belongs to the journal. Plans may expire, but no
// later preparation, lesson or change of mind rewrites the tutor's decision.
import { createHash, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { parseArgs } from 'node:util';
import type { Candidate, CurationInput, curationPool } from './curation-pool.ts';
import type { inventory } from './curation-supply.ts';
import type { Group } from './curation-report.ts';
import type { CurationView } from './curation-view.ts';
import type { Plan } from './curation-worker.ts';
import type { QueuedCard } from './journal.ts';
import { transaction } from './practice-storage.ts';
import { targetHistory } from './target-history.ts';
import { requireJournalCopy } from './private-report.ts';

type Snapshot = Pick<ReturnType<typeof curationPool>, 'input' | 'eventIds'>;
type StockTrace = ReturnType<typeof inventory> & {
  kept: string[];
  held: { decision: string; reason: string }[];
};

export const tutorTriggers = {
  restart: 'on restart',
  rollover: 'at the start of a new learning day',
  quiet: 'quiet after changes',
  'session end': 'after a session',
  manual: 'started manually',
  request: 'learner request',
};
const reviewTriggers = {
  ...tutorTriggers,
  rollover: 'at the start of a new practice day',
  quiet: 'after a quiet period',
  calendar: 'at the start of a new calendar day',
  zone: 'time zone changed',
  start: 'starting practice',
  progress: 'moving through practice',
};
export type ReviewTrigger = keyof typeof reviewTriggers;
export function reviewTriggerLabel(cause: unknown) {
  return typeof cause === 'string' && Object.hasOwn(reviewTriggers, cause)
    ? reviewTriggers[cause as ReviewTrigger] : 'Trigger not recorded';
}

type Pass = {
  reviewCause?: ReviewTrigger;
  stock?: StockTrace;
  id: string; at: string; day: string; trigger: string; model: string; version: string; instructions: string;
  input: CurationView; effort: string; usage?: unknown; raw?: unknown; failure?: string;
};
// Saved plans and previews can predate the current response schema.
type RecordedGroup = Omit<Group, 'introduction'> & {
  introduction: Group['introduction'] | 'revision';
};
export type HistoricalDecision = { id: string; revision: string; group: RecordedGroup; members: Candidate[] };

export function initializeHistory(db: DatabaseSync) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS curation_passes(
      seq INTEGER PRIMARY KEY, id TEXT NOT NULL UNIQUE, at TEXT NOT NULL, day TEXT NOT NULL, trigger TEXT NOT NULL,
      previous TEXT REFERENCES curation_passes(id), model TEXT NOT NULL, version TEXT NOT NULL, instructions TEXT NOT NULL,
      prompt_hash TEXT NOT NULL, effort TEXT NOT NULL, usage_json TEXT, raw_json TEXT, failure TEXT,
      input_json TEXT NOT NULL, event_ids_json TEXT NOT NULL, lookup_hash TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS curation_opportunities(id TEXT PRIMARY KEY, keys_json TEXT NOT NULL UNIQUE);
    CREATE TABLE IF NOT EXISTS curation_revisions(
      id TEXT PRIMARY KEY, opportunity TEXT NOT NULL REFERENCES curation_opportunities(id),
      pass TEXT NOT NULL REFERENCES curation_passes(id), predecessors_json TEXT NOT NULL, reason TEXT NOT NULL,
      forms_json TEXT NOT NULL, evidence_json TEXT NOT NULL, focus TEXT NOT NULL, objectives_json TEXT NOT NULL,
      introduction TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS curation_decisions(
      id TEXT PRIMARY KEY, pass TEXT NOT NULL REFERENCES curation_passes(id),
      revision TEXT NOT NULL REFERENCES curation_revisions(id), disposition TEXT NOT NULL, rank INTEGER,
      body_json TEXT NOT NULL, UNIQUE(pass,rank), UNIQUE(pass,revision));
    CREATE TABLE IF NOT EXISTS curation_members(
      pass TEXT NOT NULL REFERENCES curation_passes(id), candidate TEXT NOT NULL, key TEXT NOT NULL,
      forms_json TEXT NOT NULL, decision TEXT REFERENCES curation_decisions(id), assessment TEXT,
      PRIMARY KEY(pass,candidate), UNIQUE(pass,key));
    CREATE INDEX IF NOT EXISTS curation_members_key ON curation_members(key);
    CREATE TABLE IF NOT EXISTS opportunity_teaching(
      revision TEXT NOT NULL REFERENCES curation_revisions(id), teaching_id INTEGER NOT NULL, objective TEXT NOT NULL,
      PRIMARY KEY(revision,teaching_id));
  `);
  // Older passes sent the complete input_json. Leave those records untouched.
  if (!db.prepare("SELECT 1 FROM pragma_table_info('curation_passes') WHERE name='snapshot_json'").get())
    db.exec('ALTER TABLE curation_passes ADD COLUMN snapshot_json TEXT');
  if (!db.prepare("SELECT 1 FROM pragma_table_info('curation_passes') WHERE name='stock_json'").get())
    db.exec('ALTER TABLE curation_passes ADD COLUMN stock_json TEXT');
  if (!db.prepare("SELECT 1 FROM pragma_table_info('curation_passes') WHERE name='review_cause'").get())
    db.exec('ALTER TABLE curation_passes ADD COLUMN review_cause TEXT');
  for (const table of ['curation_passes', 'curation_opportunities', 'curation_revisions', 'curation_decisions', 'curation_members'])
    for (const verb of ['UPDATE', 'DELETE'])
      db.exec(`CREATE TRIGGER IF NOT EXISTS ${table}_no_${verb} BEFORE ${verb} ON ${table}
        BEGIN SELECT RAISE(ABORT, 'Curation history is append-only'); END;`);
}

// A newly admitted target may subsume an earlier selection. Carry identity
// across that change only with a shared source, the same forms and no competing
// member for that source. Failed comparisons never replace a prior assessment.
function history(db: DatabaseSync, input: CurationInput) {
  const keys = new Set(input.candidates.map(c => c.key));
  const read = db.prepare(`SELECT d.revision, d.disposition, r.focus, p.at, d.body_json ->> '$.rationale' AS rationale,
      d.body_json ->> '$.infeasibilityReason' AS infeasibilityReason,
      coalesce((SELECT e.value ->> '$.identity' FROM json_each(r.evidence_json) e
        WHERE e.value ->> '$.key'=m.key), m.key) AS identity
    FROM curation_members m JOIN curation_passes p ON p.id=m.pass
    JOIN curation_decisions d ON d.id=m.decision JOIN curation_revisions r ON r.id=d.revision
    WHERE m.key IN (SELECT value FROM json_each(?)) AND m.forms_json=?
    ORDER BY m.key=? DESC, p.seq DESC LIMIT 1`);
  return (c: Candidate) => {
    const selections = c.target || c.admission ? [
      ...c.events.flatMap(seq => ['event:' + seq, 'save:' + JSON.stringify([seq, c.forms[0]])]),
      ...(c.readingSaves ?? []).map(s => 'thread:' + s.threadId),
      ...(c.lookups ?? []).map(e => 'lookup:' + JSON.stringify([e.form, e.acceptedSenseId ?? [e.pinyin, e.gloss]])),
    ] : [];
    return read.get(JSON.stringify([c.key, ...selections.filter(key => !keys.has(key))]), JSON.stringify(c.forms), c.key);
  };
}

export function addPrior(db: DatabaseSync, input: CurationInput) {
  const read = history(db, input);
  for (const candidate of input.candidates) {
    const row = read(candidate);
    if (row) candidate.prior = {
      revision: String(row.revision), at: String(row.at), decision: String(row.disposition),
      focus: String(row.focus), rationale: String(row.rationale),
      ...(row.infeasibilityReason && { infeasibilityReason: String(row.infeasibilityReason) }),
    };
  }
}

const hash = (text: string) => createHash('sha256').update(text).digest('hex');

// Group identity follows the underlying sources and senses, never a pass-local
// ordinal, the tutor's choice of group head, or the spelling shared by two senses.
// A split can revive an earlier ID while still descending from the merged revision.
function recordRevision(db: DatabaseSync, pass: string, members: Candidate[], group: Group, snapshot: Snapshot,
  read: ReturnType<typeof history>) {
  const previous = new Map(members.map(c => [c.key, read(c)]));
  const identity = (c: Candidate) => String(previous.get(c.key)?.identity ?? c.key);
  const ordered = [...members].sort((a, b) => identity(a) < identity(b) ? -1 : identity(a) > identity(b) ? 1 : 0);
  const keys = JSON.stringify(ordered.map(identity));
  const existing = db.prepare('SELECT id FROM curation_opportunities WHERE keys_json=?').get(keys);
  const opportunity = existing ? String(existing.id) : randomUUID();
  if (!existing) db.prepare('INSERT INTO curation_opportunities VALUES (?,?)').run(opportunity, keys);
  const predecessors = [...new Set([...previous.values()].flatMap(row => row ? [String(row.revision)] : []))];
  const forms = JSON.stringify(group.pair ?? [...new Set(ordered.flatMap(c => c.forms))]);
  const objectives = JSON.stringify(group.objectives);
  const evidence = JSON.stringify(ordered.map(c => ({
    key: c.key, identity: identity(c), target: c.target, admission: c.admission, readingSaves: c.readingSaves, lookups: c.lookups,
    material: c.material && hash(c.material.source),
    events: c.events.map(seq => snapshot.eventIds[seq]), context: c.lookupCardEvents?.map(seq => snapshot.eventIds[seq]),
    judgments: snapshot.input.evidence.filter(e => c.events.includes(e.seq)).flatMap(e => e.judgmentIds),
    teaching: c.teaching?.map(t => t.id),
  })));
  if (predecessors.length === 1 && db.prepare(`SELECT 1 FROM curation_revisions
    WHERE id=? AND opportunity=? AND forms_json=? AND evidence_json=? AND focus=? AND objectives_json=? AND introduction=?`)
    .get(predecessors[0], opportunity, forms, evidence, group.focus, objectives, group.introduction)) return predecessors[0];

  const revision = randomUUID();
  db.prepare('INSERT INTO curation_revisions VALUES (?,?,?,?,?,?,?,?,?,?)').run(
    revision, opportunity, pass, JSON.stringify(predecessors), group.rationale,
    forms, evidence, group.focus, objectives, group.introduction);
  return revision;
}

export function appendPass(db: DatabaseSync, snapshot: Snapshot, info: Pass, groups: Group[]): HistoricalDecision[] {
  return transaction(db, 'BEGIN IMMEDIATE', () => {
    const { input, eventIds } = snapshot;
    const lookups = input.candidates.filter(c => c.lookups).map(c => [c.key, c.lookups]);
    db.prepare(`INSERT INTO curation_passes(id,at,day,trigger,previous,model,version,instructions,prompt_hash,effort,
      usage_json,raw_json,failure,input_json,event_ids_json,lookup_hash,snapshot_json,stock_json,review_cause)
      VALUES (?,?,?,?,(SELECT id FROM curation_passes ORDER BY seq DESC LIMIT 1),?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
      info.id, info.at, info.day, info.trigger, info.model, info.version, info.instructions, hash(info.instructions), info.effort,
      JSON.stringify(info.usage ?? null), JSON.stringify(info.raw ?? null), info.failure ?? null,
      JSON.stringify(info.input), JSON.stringify(eventIds), hash(JSON.stringify(lookups)), JSON.stringify(input), info.stock ? JSON.stringify(info.stock) : null,
      info.reviewCause ?? null);
    const record = db.prepare('INSERT INTO curation_members VALUES (?,?,?,?,?,?)');
    if (info.failure !== undefined) {
      if (groups.length) throw new Error('A failed pass cannot publish decisions');
      for (const c of input.candidates) record.run(info.id, c.id, c.key, JSON.stringify(c.forms), null, null);
      return [];
    }

    const read = history(db, input);
    const remaining = new Map(input.candidates.map(c => [c.id, c]));
    const decide = db.prepare('INSERT INTO curation_decisions VALUES (?,?,?,?,?,?)');
    const decisions = groups.map(group => {
      const members = group.members.map(({ id }) => {
        const member = remaining.get(id);
        if (!member) throw new Error('Repeated or missing curation candidate ' + id);
        remaining.delete(id);
        return member;
      });
      if (!members.length) throw new Error('A curation decision needs a candidate');
      const id = randomUUID();
      const revision = recordRevision(db, info.id, members, group, snapshot, read);
      decide.run(id, info.id, revision, group.decision, group.rank, JSON.stringify(group));
      // Other delivered excerpts can concern a different sense of this spelling.
      // Keep those in the pass input, without certifying this objective as taught.
      if (group.taughtAt !== null) {
        const receipt = members.flatMap(c => c.teaching ?? []).find(t => t.id === group.taughtAt);
        if (!receipt) throw new Error('Teaching receipt outside the selected opportunity');
        db.prepare('INSERT OR IGNORE INTO opportunity_teaching VALUES (?,?,?)').run(revision, receipt.id, group.focus);
      }
      members.forEach((member, i) => record.run(info.id, member.id, member.key, JSON.stringify(member.forms),
        id, group.members[i].rationale));
      return { id, revision, group, members };
    });
    for (const c of remaining.values()) record.run(info.id, c.id, c.key, JSON.stringify(c.forms), null, null);
    return decisions;
  });
}

export type RecordedAttempt = {
  at?: string; outcome: string; reason?: string; step?: string; activitySpanId?: string;
  rejectedDraft?: unknown; reminderDraft?: unknown; acceptedLesson?: QueuedCard;
};

export function passDecisions(db: DatabaseSync, id: string) {
  const links = db.prepare('SELECT teaching_id, objective FROM opportunity_teaching WHERE revision=?');
  return db.prepare(`SELECT d.id, d.revision AS decisionRevision, d.body_json, r.opportunity, r.predecessors_json,
    r.reason, r.forms_json, r.evidence_json, p.*
    FROM curation_decisions d JOIN curation_revisions r ON r.id=d.revision
    LEFT JOIN curation_preparations p ON p.decision=d.id
    WHERE d.pass=? ORDER BY d.rank NULLS LAST, d.rowid`).all(id).map(d => {
    const group: RecordedGroup = JSON.parse(String(d.body_json));
    const forms: string[] = JSON.parse(String(d.forms_json));
    return {
      id: String(d.id), revision: String(d.decisionRevision), opportunity: d.opportunity,
      predecessors: JSON.parse(String(d.predecessors_json)), reason: d.reason, forms, group,
      evidence: JSON.parse(String(d.evidence_json)), teaching: links.all(d.decisionRevision),
      preparation: d.status === null ? null : { status: String(d.status), at: String(d.at), detail: String(d.detail),
        attempts: JSON.parse(String(d.attempts ?? '[]')) as RecordedAttempt[],
        card: JSON.parse(String(d.card)) as QueuedCard | null, plan: JSON.parse(String(d.plan)) as Plan },
    };
  });
}

function passTrace(db: DatabaseSync, id: string) {
  const row = db.prepare('SELECT * FROM curation_passes WHERE id=?').get(id)!;
  const input: CurationView | CurationInput = JSON.parse(String(row.input_json));
  const snapshot: CurationInput | undefined = row.snapshot_json ? JSON.parse(String(row.snapshot_json)) : undefined;
  const members = db.prepare('SELECT candidate, key, decision, assessment FROM curation_members WHERE pass=?').all(id);
  const decisions = passDecisions(db, id);
  const stock: StockTrace | undefined = row.stock_json ? JSON.parse(String(row.stock_json)) : undefined;
  const retired = stock ? db.prepare('SELECT decision,detail AS reason FROM curation_preparations WHERE retired_in=?').all(id) : [];
  const attempts = decisions.flatMap(d => d.preparation ? [d.preparation.attempts] : []);
  const summary = stock && {
    daily: stock.daily, target: stock.target, supply: stock.supply, pending: stock.pending, vacancies: stock.vacancies,
    kept: stock.kept.length, held: stock.held.length, retired: retired.length,
    written: attempts.filter(list => list.some(a => a.outcome === 'ready')).length,
    retried: attempts.filter(list => list.length > 1).length,
    rejected: attempts.filter(list => ['deferred', 'failed'].includes(list.at(-1)?.outcome ?? '')).length,
  };
  return {
    summary, stock: stock && { ...stock, retired },
    ...(row.trigger === 'schedule' && { reviewCause: reviewTriggerLabel(row.review_cause) }),
    id, at: row.at, day: row.day, trigger: row.trigger, previous: row.previous, failure: row.failure,
    status: row.failure === null ? 'complete' : 'failed', model: row.model, prompt: row.instructions, version: row.version, promptHash: row.prompt_hash,
    effort: row.effort, usage: JSON.parse(String(row.usage_json)), lookupHash: row.lookup_hash,
    input, snapshot, eventIds: JSON.parse(String(row.event_ids_json)), members, decisions,
  };
}

function trace(db: DatabaseSync, session?: string, form?: string, pass?: string) {
  if (!db.prepare("SELECT 1 FROM sqlite_schema WHERE name='curation_servings'").get())
    throw new Error('No practice curation history in this journal.');
  if (pass) {
    const row = pass === 'latest' ? db.prepare("SELECT id FROM curation_passes WHERE trigger != 'schedule' ORDER BY seq DESC LIMIT 1").get()
      : db.prepare('SELECT id FROM curation_passes WHERE id=?').get(pass);
    if (!row) throw new Error('No matching comparison.');
    return { session, form, cards: [], passes: [passTrace(db, String(row.id))] };
  }
  if (session === 'latest') {
    const row = db.prepare('SELECT session FROM curation_servings ORDER BY rowid DESC LIMIT 1').get();
    if (!row) throw new Error('No recorded practice assignments.');
    session = String(row.session);
  }
  // A failed pass and a decline have members even when no exercise followed.
  // A tutor-supplied companion may exist only on the revision, and learner
  // writing and questions can carry no candidate forms at all.
  const match = `SELECT m.pass, m.decision FROM curation_members m, json_each(m.forms_json) f WHERE f.value=?
    UNION SELECT d.pass, d.id FROM curation_decisions d JOIN curation_revisions r ON r.id=d.revision,
      json_each(r.forms_json) f WHERE r.introduction='contrastLesson' AND f.value=?`;
  const keys = session ? [session] : [form!, form!];
  const passIds = db.prepare(`SELECT id FROM curation_passes WHERE id IN (${session
    ? 'SELECT d.pass FROM curation_decisions d JOIN curation_servings s ON d.id=s.decision WHERE s.session=?'
    : 'SELECT pass FROM (' + match + ')'}) ORDER BY seq`).all(...keys);
  const passes = passIds.map(row => passTrace(db, String(row.id)));
  const events = db.prepare(`WITH actions AS (
      SELECT * FROM events WHERE ref=? AND kind IN ('answer','lesson','reminder','refresh','knownContrast','skip','admissionWithdrawn')
      AND coalesce(context_json ->> '$.sessionId',?)=?
    )
    SELECT id, at, kind, ref, context_json->>'$.untested' AS untested FROM actions UNION ALL
    SELECT id, at, kind, ref, NULL FROM events WHERE kind IN ('flag','skip','callback') AND ref IN (SELECT id FROM actions)`);
  const teaching = db.prepare('SELECT id, at, event_id, kind, objective, excerpt FROM teaching_events WHERE card_id=?');
  // A paired first recall or queued exercise can have no curation decision.
  const byForm = `s.decision IN (SELECT decision FROM (${match})) OR (s.session, s.card) IN (
    SELECT a.context_json->>'$.sessionId', a.ref FROM events a, json_each(a.context_json, '$.untested') u
    WHERE a.kind='answer' AND u.value->>'$.form'=?)`;
  const cards = db.prepare(`SELECT s.*, d.pass, d.revision, p.at AS presented
    FROM curation_servings s LEFT JOIN curation_decisions d ON d.id=s.decision
    LEFT JOIN practice_presentations p ON p.session_id=s.session AND p.card_id=s.card
    WHERE ${session ? 's.session=?' : byForm}
    ORDER BY s.rowid`).all(...(session ? keys : [...keys, form!])).map(s => ({
      session: s.session, card: s.card, position: s.position, at: s.at, presented: s.presented, reason: s.reason,
      decision: s.decision, pass: s.pass, revision: s.revision, detail: JSON.parse(String(s.detail)),
      events: events.all(s.card, s.session, s.session).map(e => ({ id: e.id, at: e.at, kind: e.kind, ref: e.ref,
        untested: e.untested ? untestedReasons(JSON.parse(String(e.untested)) as Untested[]) : undefined })),
      teaching: teaching.all(s.card),
    }));
  if (session && !cards.length) throw new Error('No recorded assignments for that session.');
  return { session, form, cards, passes };
}

export const previewFormat = 'journal-curation-v4';
export function isPreviewFormat(format: unknown) {
  return format === previewFormat || format === 'journal-curation-v3' || format === 'journal-curation-v2' || format === 'journal-curation-v1';
}

function verdict(group: RecordedGroup) {
  const decision = group.rank ? 'selected #' + group.rank : group.decision;
  return group.value ? decision + ' · value ' + group.value : decision;
}

// Historical previews contain the input used at the time. Never run today's
// projection over an older comparison.
function tracePreview(path: string, json: boolean) {
  requireJournalCopy(path);
  let report;
  try { report = JSON.parse(readFileSync(path, 'utf8')); } catch { /* Avoid quoting private file contents. */ }
  if (!isPreviewFormat(report?.format) || !report.input || !Array.isArray(report.groups))
    throw new Error('Expected a private curation report.');
  if (json) return JSON.stringify(report, null, 2);
  const groups: RecordedGroup[] = report.groups;
  return ['Dry run · ' + report.model + ' · ' + report.version, 'Card feasibility was not checked.', ...groups.map(g =>
    g.members.map(m => m.id).join(' + ') + ' · ' + verdict(g) +
      ' · ' + g.focus + ' · ' + g.rationale)].join('\n');
}

// This is a private diagnostic. The text view follows cards to decisions and
// alternatives. JSON additionally includes each complete frozen model input.
export function traceReport(path: string, args: string[]) {
  const { values } = parseArgs({ args, options: {
    target: { type: 'string' }, report: { type: 'string' }, pass: { type: 'string' },
    session: { type: 'string' }, form: { type: 'string' }, json: { type: 'boolean' },
  } });
  const target = values.target?.trim();
  if ([values.session, values.form, values.report, values.pass, target].filter(Boolean).length !== 1)
    throw new Error('Use trace (--session ID (or latest) | --form FORM | --target FORM | --pass ID (or latest) | --report FILE) [--json].');
  if (values.report) return tracePreview(values.report, !!values.json);
  requireJournalCopy(path);
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    if (target) return JSON.stringify(transaction(db, 'BEGIN', () => targetHistory(db, target)), null, 2);
    const report = transaction(db, 'BEGIN', () => trace(db, values.session, values.form, values.pass));
    if (values.json) return JSON.stringify(report, null, 2);
    const count = (n: number, noun: string) => n + ' ' + noun + (n === 1 ? '' : 's');
    const schedules = report.passes.filter(p => p.trigger === 'schedule').length;
    const lines = [values.pass ? 'Pass ' + values.pass : report.session ? 'Session ' + report.session : 'Form ' + report.form,
      count(report.cards.length, 'assignment') + ' · ' + count(report.passes.length - schedules, 'comparison') +
        (schedules ? ' · ' + count(schedules, 'schedule check') : '')];
    for (const card of report.cards) {
      lines.push(`  [${card.position}] ${card.card} · ${card.reason} · ${card.presented ?? 'display unconfirmed'}`);
      if (card.decision) lines.push(`    decision ${card.decision} · pass ${card.pass}`);
      for (const e of card.events) {
        lines.push(`    ${e.kind} ${e.id} · ${e.at}`);
        for (const reason of e.untested ?? []) lines.push('      ' + reason);
      }
      for (const t of card.teaching) lines.push(`    taught ${t.id} · ${t.objective}`);
    }
    for (const pass of report.passes) {
      const trigger = pass.reviewCause ? 'schedule · ' + pass.reviewCause : pass.trigger;
      lines.push(`Pass ${pass.id} · ${pass.day} · ${trigger} · ${pass.model} · ${count(pass.members.length, 'candidate')}`);
      if (pass.summary && pass.stock) {
        const s = pass.summary;
        lines.push(`  Supply ${s.supply} · daily average ${s.daily} · target ${s.target} · pending ${s.pending} · vacancies ${s.vacancies}`,
          `  Kept ${s.kept} valid cards · held ${s.held} · retired ${s.retired} · written ${s.written} · retried ${s.retried} · rejected ${s.rejected}`);
        for (const item of pass.stock.held) lines.push(`    Held ${item.decision} · ${item.reason}`);
        for (const item of pass.stock.retired) lines.push(`    Retired ${item.decision} · ${item.reason}`);
      }
      if (pass.failure) lines.push(`  Failed · ${pass.failure}`);
      for (const { id, revision, group, forms, preparation } of pass.decisions) {
        if (report.form && !forms.includes(report.form)) continue;
        const label = forms.join(' / ') || group.members.map(m => m.id).join(' + ');
        lines.push(`  ${verdict(group)} · ${label} · ${group.focus} · ${group.introduction}`,
          `    decision ${id} · revision ${revision} · ${group.rationale}`);
        if (group.infeasibilityReason) lines.push('    Cannot prepare · ' + group.infeasibilityReason);
        for (const member of group.members.slice(1)) lines.push(`    ${member.id} · ${member.rationale}`);
        if (preparation) {
          preparation.attempts.forEach(({ outcome, reason, step }, i) =>
            lines.push(`    Attempt ${i + 1} · ${outcome} · ${step ? step + ' · ' : ''}${reason}`));
          lines.push(`    ${preparation.status} · ${preparation.detail}`);
        }
      }
    }
    return lines.join('\n');
  } finally { db.close(); }
}
