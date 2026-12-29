import { atomic, consistentRead } from '../storage/journal-repository.ts';
// The comparison history belongs to the journal. Plans may expire, but no
// later preparation, lesson or change of mind rewrites the tutor's decision.
import { createHash, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import type { Store } from '../storage/unit.ts';
import { openSnapshot, comparisonTrace, assignmentTrace, type LocalSnapshot } from './curation-local.ts';
export { initializeHistory } from './curation-local.ts';
import { insertPass, recordMember, opportunityFor, addOpportunity, addRevision, revisionMatches, addDecision,
  linkTeaching, priorDecision, decisionRows, teachingLinks } from './curation-storage.ts';
import { parseArgs } from 'node:util';
import type { Candidate, CurationInput, curationPool } from './curation-pool.ts';
import type { inventory } from './curation-supply.ts';
import type { Group } from './curation-report.ts';
import type { CurationView } from './curation-view.ts';
import type { Plan } from './curation-worker.ts';
import type { QueuedCard } from '../journal.ts';
import { targetHistory } from './target-history.ts';
import { requireJournalCopy } from '../tools/private-report.ts';

type Snapshot = Pick<ReturnType<typeof curationPool>, 'input' | 'eventIds'>;
type StockTrace = ReturnType<typeof inventory> & {
  kept: string[];
  held: { decision: string; reason: string }[];
};

export const tutorTriggers = {
  restart: 'on restart',
  rollover: 'at the start of a new learning day',
  quiet: 'quiet after changes',
  retry: 'retry after failed comparison',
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

export type Pass = {
  reviewCause?: ReviewTrigger;
  stock?: StockTrace;
  id: string; at: string; day: string; trigger: string; model: string; version: string; instructions: string;
  input: CurationView; effort: string; usage?: unknown; raw?: unknown; failure?: string;
};
// Saved plans and previews can predate the current response schema.
type RecordedGroup = Omit<Group, 'introduction'> & {
  introduction: Group['introduction'] | 'revision' | 'reminder';
};
export type HistoricalDecision = { id: string; revision: string; group: RecordedGroup; members: Candidate[] };

// A newly admitted target may subsume an earlier selection. Carry identity
// across that change only with a shared source, the same forms and no competing
// member for that source. Failed comparisons never replace a prior assessment.
function history(db: Store, input: CurationInput) {
  const keys = new Set(input.candidates.map(c => c.key));
  const read = priorDecision(db);
  return (c: Candidate) => {
    const selections = c.target || c.admission ? [
      ...c.events.flatMap(seq => ['event:' + seq, 'save:' + JSON.stringify([seq, c.forms[0]])]),
      ...(c.readingSaves ?? []).map(s => 'thread:' + s.threadId),
      ...(c.lookups ?? []).map(e => 'lookup:' + JSON.stringify([e.form, e.acceptedSenseId ?? [e.pinyin, e.gloss]])),
    ] : [];
    return read([c.key, ...selections.filter(key => !keys.has(key))], c.forms);
  };
}

export function addPrior(db: Store, input: CurationInput) {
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
function recordRevision(db: Store, pass: string, members: Candidate[], group: Group, snapshot: Snapshot,
  read: ReturnType<typeof history>) {
  const previous = new Map(members.map(c => [c.key, read(c)]));
  const identity = (c: Candidate) => String(previous.get(c.key)?.identity ?? c.key);
  const ordered = [...members].sort((a, b) => identity(a) < identity(b) ? -1 : identity(a) > identity(b) ? 1 : 0);
  const keys = JSON.stringify(ordered.map(identity));
  const existing = opportunityFor(db, keys);
  const opportunity = existing ? String(existing.id) : randomUUID();
  if (!existing) addOpportunity(db, opportunity, keys);
  const predecessors = [...new Set([...previous.values()].flatMap(row => row ? [String(row.revision)] : []))];
  const forms = JSON.stringify(group.pair ?? [...new Set(ordered.flatMap(c => c.forms))]);
  const objectives = JSON.stringify(group.objectives);
  const evidence = JSON.stringify(ordered.map(c => ({
    key: c.key, identity: identity(c), target: c.target, admission: c.admission, readingSaves: c.readingSaves, practiceSaves: c.practiceSaves,
    messageSaves: c.messageSaves, lookups: c.lookups,
    material: c.material && hash(c.material.source),
    events: c.events.map(seq => snapshot.eventIds[seq]), context: c.lookupCardEvents?.map(seq => snapshot.eventIds[seq]),
    judgments: snapshot.input.evidence.filter(e => c.events.includes(e.seq)).flatMap(e => e.judgmentIds),
    teaching: c.teaching?.map(t => t.id),
  })));
  if (predecessors.length === 1 &&
      revisionMatches(db, predecessors[0], opportunity, forms, evidence, group.focus, objectives, group.introduction))
    return predecessors[0];

  const revision = randomUUID();
  addRevision(db, { id: revision, opportunity, pass, predecessors, reason: group.rationale,
    forms, evidence, focus: group.focus, objectives, introduction: group.introduction });
  return revision;
}

export function appendPass(db: Store, snapshot: Snapshot, info: Pass, groups: Group[]): HistoricalDecision[] {
  return atomic(db, () => {
    const { input, eventIds } = snapshot;
    const lookups = input.candidates.filter(c => c.lookups).map(c => [c.key, c.lookups]);
    insertPass(db, info, { input, eventIds }, hash(info.instructions), hash(JSON.stringify(lookups)));
    const record = (c: Candidate, decision: string | null = null, assessment: string | null = null) =>
      recordMember(db, info.id, c, decision, assessment);
    if (info.failure !== undefined) {
      if (groups.length) throw new Error('A failed pass cannot publish decisions');
      for (const c of input.candidates) record(c);
      return [];
    }

    const read = history(db, input);
    const remaining = new Map(input.candidates.map(c => [c.id, c]));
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
      addDecision(db, info.id, id, revision, group);
      // Other delivered excerpts can concern a different sense of this spelling.
      // Keep those in the pass input, without certifying this objective as taught.
      if (group.taughtAt !== null) {
        const receipt = members.flatMap(c => c.teaching ?? []).find(t => t.id === group.taughtAt);
        if (!receipt) throw new Error('Teaching receipt outside the selected opportunity');
        linkTeaching(db, revision, receipt.id, group.focus);
      }
      members.forEach((member, i) => record(member, id, group.members[i].rationale));
      return { id, revision, group, members };
    });
    for (const c of remaining.values()) record(c);
    return decisions;
  });
}

export type RecordedAttempt = {
  at?: string; outcome: string; reason?: string; step?: string; activitySpanId?: string;
  rejectedDraft?: unknown; reminderDraft?: unknown; acceptedLesson?: QueuedCard;
};

export function passDecisions(db: Store, id: string) {
  return decisionRows(db, id).map(d => {
    const group: RecordedGroup = JSON.parse(String(d.body_json));
    const forms: string[] = JSON.parse(String(d.forms_json));
    return {
      id: String(d.id), revision: String(d.decisionRevision), opportunity: d.opportunity,
      predecessors: JSON.parse(String(d.predecessors_json)), reason: d.reason, forms, group,
      evidence: JSON.parse(String(d.evidence_json)), teaching: teachingLinks(db, String(d.decisionRevision)),
      preparation: d.status == null ? null : { status: String(d.status), at: String(d.at), detail: String(d.detail),
        attempts: JSON.parse(String(d.attempts ?? '[]')) as RecordedAttempt[],
        card: JSON.parse(String(d.card)) as QueuedCard | null, plan: JSON.parse(String(d.plan)) as Plan },
    };
  });
}

function passTrace(db: LocalSnapshot, id: string) {
  const { row, members, retired } = comparisonTrace(db, id);
  const input: CurationView | CurationInput = JSON.parse(String(row.input_json));
  const snapshot: CurationInput | undefined = row.snapshot_json ? JSON.parse(String(row.snapshot_json)) : undefined;
  const decisions = passDecisions(db, id);
  const stock: StockTrace | undefined = row.stock_json ? JSON.parse(String(row.stock_json)) : undefined;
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

export const previewFormat = 'journal-curation-v5';
export function isPreviewFormat(format: unknown) {
  return format === previewFormat || typeof format === 'string' && /^journal-curation-v[1-4]$/.test(format);
}

function listTrace(snapshot?: CurationInput, form?: string) {
  if (!snapshot) return [];
  const lines: string[] = [];
  for (const c of snapshot.candidates) {
    const state = c.eligibility;
    if (!state || form && !c.forms.includes(form)) continue;
    lines.push(`  ${state.open ? 'On' : 'Off'} list · ${c.label} · ${c.key} · ${state.reason}` +
      (state.event ? ' · event ' + state.event : '') + (state.decision ? ' · decision ' + state.decision : ''));
    if (state.released) lines.push(`    Released ${state.released.decision} · ${state.released.reason}`);
  }
  for (const [word, reason] of Object.entries(snapshot.excluded)) {
    if (!form || word === form) lines.push(`  Off list · ${word} · ${reason}`);
  }
  return lines;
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
  return ['Dry run · ' + report.model + ' · ' + report.version, 'Card feasibility was not checked.', ...listTrace(report.snapshot), ...groups.map(g =>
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
  const db = openSnapshot(path);
  try {
    if (target) return JSON.stringify(consistentRead(db, () => targetHistory(db, target)), null, 2);
    const report = consistentRead(db, () => {
      const { session, form, cards, passIds } = assignmentTrace(db, values.session, values.form, values.pass);
      return { session, form, cards, passes: passIds.map(id => passTrace(db, id)) };
    });
    if (values.json) return JSON.stringify(report, null, 2);
    const count = (n: number, noun: string) => n + ' ' + noun + (n === 1 ? '' : 's');
    const schedules = report.passes.filter(p => p.trigger === 'schedule').length;
    const lines = [values.pass ? 'Pass ' + values.pass : report.session ? 'Session ' + report.session : 'Form ' + report.form,
      count(report.cards.length, 'assignment') + ' · ' + count(report.passes.length - schedules, 'comparison') +
        (schedules ? ' · ' + count(schedules, 'schedule check') : '')];
    for (const card of report.cards) {
      lines.push(`  [${card.position}] ${card.card} · ${card.reason} · ${card.presented ?? 'display unconfirmed'}`);
      if (card.decision) lines.push(`    decision ${card.decision} · pass ${card.pass}`);
      for (const e of card.events) lines.push(`    ${e.kind} ${e.id} · ${e.at}`);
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
      lines.push(...listTrace(pass.snapshot, report.form));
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
