// A snapshot for comparison, independent of the Daily mix queue and its limits.
import { lstatSync, readdirSync, realpathSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';
import { isAdmission, type AdmissionBody } from './admission.ts';
import { addDays, learningDay } from './day.ts';
import { admittedOf, practicePriorities, zoneOf } from './journal.ts';
import { lookupOutcomes, lookupReviews } from './lookup-admission.ts';
import { readingEvidence, type LookupEncounter } from './lookup-encounters.ts';
import { practiceHistoryByForm } from './practice.ts';
import { practiceContext } from './practice-storage.ts';
import { requireJournalCopy } from './private-report.ts';
import { signalsFrom, type Signal } from './priority.ts';
import { coolingReadForms, readCheckCandidates, type ReadCheck } from './read-checks.ts';
import { events, hasRecord, judgments, skippedPracticeForms, targets, type RecordedEvent, type Target } from './record.ts';
import type { ExternalTriage } from './situations/external-triage.ts';
import type { Notice } from './situations/notice.ts';

type Source = 'priority' | 'noticed' | 'admitted' | 'admitted-unpractised' | 'word-piece' | 'explicit-save' | 'reading-save'
  | 'ask' | 'lookup' | 'external' | 'read-check';
export type Candidate = {
  id: string;
  label: string;
  sources: Source[];
  events: number[];
  target?: Pick<Target, 'id' | 'kind' | 'origin' | 'gloss' | 'correction'>;
  admission?: string;
  lookups?: LookupEncounter[];
  lookupCardEvents?: number[];
  readCheck?: ReadCheck;
  readingSaves?: { threadId: string; at: string }[];
};

function excerpt(value: unknown, limit = 400) {
  if (typeof value !== 'string' || !value) return undefined;
  return value.length > limit ? value.slice(0, limit) + '…' : value;
}

// Keep the speaker and the source of each inference. In particular, a notice's
// private note and a reply to the learner are entirely different evidence.
function evidence(event: RecordedEvent, signals: Signal[], admission?: AdmissionBody,
  notice?: Notice, triage?: ExternalTriage, marginReply?: string) {
  const { seq, at, kind, surface, text, context, targets } = event;
  const request = admission?.request;
  return {
    seq, at, kind, surface, text: excerpt(text), targets: targets.length ? targets : undefined,
    respondingTo: excerpt(context.respondingTo ?? context.prompt ?? context.context),
    tutorSaid: excerpt(context.tutorSaid ?? marginReply, 800),
    ...(kind === 'externalLearningMoment' && {
      forms: context.forms, difficulty: excerpt(context.difficulty), explicitSave: context.explicitSave, triage,
    }),
    ...(kind === 'addWord' && { intent: context.intent, sent: excerpt(context.sent) }),
    ...(admission && {
      intake: { explicit: request?.explicit ?? admission.explicit, sent: excerpt(request?.sent),
        context: excerpt(request?.context), replies: request?.replies.map(reply => excerpt(reply)),
        explanation: excerpt(request?.explanation), decisions: admission.decisions },
    }),
    ...(kind === 'lesson' && { sentences: context.sentences, correction: context.correction }),
    ...(kind === 'refresh' && { sentence: context.sentence, help: context.choice }),
    ...(kind === 'reminder' && { form: context.form, meaning: context.meaning }),
    ...(kind === 'answer' && { exercise: context.kind, format: context.format, correct: context.correct, outcome: context.outcome,
      recognition: context.recognition, taught: context.taught, reference: excerpt(context.reference) }),
    ...(signals.length && { signals: signals.map(({ form, role, evidence, confusedForms }) => ({
      form, role, confusedForms, quote: excerpt(evidence, 140),
      note: excerpt(notice?.needs.find(n => n.form === form)?.note ?? notice?.uses.find(u => u.form === form)?.note),
    })) }),
  };
}

function learningRecord(db: DatabaseSync) {
  const ledger = events(db);
  const flagged = new Set(ledger.filter(e => e.kind === 'flag').map(e => e.ref));
  const history = practiceHistoryByForm(ledger.filter(e => !flagged.has(e.id)));
  const byId = new Map(ledger.map(e => [e.id, e]));
  const interpretations = judgments(db);
  const signals = new Map<string, Signal[]>();
  for (const signal of signalsFrom(interpretations, byId)) {
    const rows = signals.get(signal.eventId) ?? [];
    rows.push(signal);
    signals.set(signal.eventId, rows);
  }
  const admissions = new Map<string, AdmissionBody>();
  const notices = new Map<string, Notice>();
  const triage = new Map<string, ExternalTriage>();
  // Judgments are in completion order. A failed rerun never replaces a result.
  for (const { eventId, body, source } of interpretations) {
    if ((body as { failed?: string }).failed) continue;
    if (isAdmission(source)) admissions.set(eventId, body as AdmissionBody);
    if (/[:/]notice-v\d+$/u.test(source)) notices.set(eventId, body as Notice);
    if (/\/external-triage-v\d+$/u.test(source)) triage.set(eventId, body as ExternalTriage);
  }
  return { ledger, flagged, history, byId, signals, admissions, notices, triage };
}

function candidatePool(excluded: ReadonlyMap<string, string>) {
  const candidates: Candidate[] = [];
  const byForm = new Map<string, Candidate>();
  function create(label: string) {
    const item: Candidate = { id: 'C' + (candidates.length + 1), label, sources: [], events: [] };
    candidates.push(item);
    return item;
  }
  function formItem(form: string) {
    if (excluded.has(form)) return;
    const item = byForm.get(form) ?? create(excerpt(form) ?? form);
    byForm.set(form, item);
    return item;
  }
  function link(item: Candidate, source?: Source, event?: RecordedEvent) {
    if (source && !item.sources.includes(source)) item.sources.push(source);
    if (event && !item.events.includes(event.seq)) item.events.push(event.seq);
  }
  return { candidates, byForm, create, formItem, link };
}

function collect(db: DatabaseSync, path: string, now: Date, lookupLedger: boolean) {
  if (!hasRecord(db)) throw new Error('Use a snapshot with a journal learning record.');
  const zone = zoneOf(db);
  const since = addDays(learningDay(now, zone), -6);
  const recent = (at: string | null) => at && learningDay(at, zone) >= since;
  const reading = readingEvidence(path);
  const reviews = lookupReviews(db);
  const outcomes = lookupOutcomes(reading(), reviews);
  const grants = admittedOf(db, [], outcomes);
  const priority = practicePriorities(db, now, zone, outcomes);
  const ranked = priority.ranked();
  const rankedForms = new Set(ranked.map(r => r.target.form));
  const allTargets = targets(db);
  const excluded = new Map<string, string>();
  for (const t of allTargets) if (t.hosted?.dismissed) excluded.set(t.form, 'dismissed');
  for (const form of skippedPracticeForms(db, now, zone)) excluded.set(form, 'skipped today');
  for (const form of priority.retired)
    excluded.set(form, priority.learnerWithdrawals.has(form) ? 'withdrawn' : 'retired');
  if (!lookupLedger) {
    for (const { body, encounter } of reviews) {
      if (body.decisions.some(d => d.admit) && excluded.get(encounter.form) === 'retired')
        excluded.set(encounter.form, 'lookup admission unverifiable without ledger');
    }
  }

  const { ledger, flagged, history, byId, signals, admissions, notices, triage } = learningRecord(db);

  const { candidates, byForm, create, formItem, link } = candidatePool(excluded);
  // Ranking already applied backpressure. Recover admissions independently,
  // including those with natural use but no exercise or lesson.
  for (const { id, form, kind, origin, correction, gloss } of allTargets) {
    if (!rankedForms.has(form) && !grants.has(form) && !correction && origin !== 'noticed' && origin !== 'saved') continue;
    const item = formItem(form);
    if (!item) continue;
    item.target = { id, kind, origin, gloss, correction };
    if (rankedForms.has(form)) link(item, 'priority');
    if (origin === 'saved') link(item, 'word-piece');
    if (origin === 'noticed' || correction) link(item, 'noticed');
  }
  const hostedAttempts = new Set(allTargets.filter(t => t.hosted?.attempts).map(t => t.form));
  for (const [form, reason] of grants) {
    const item = formItem(form);
    if (!item) continue;
    item.admission = reason;
    const trained = hostedAttempts.has(form) || history.get(form)?.some(e => e.kind === 'lesson' ||
      (e.kind === 'answer' && e.context.kind !== 'read' && e.targets.includes(form)));
    link(item, trained ? 'admitted' : 'admitted-unpractised');
  }
  const context = practiceContext(db);
  const threads = new Map((context.annotationThreads ?? []).map(thread => [thread.id, thread]));
  const checks = readCheckCandidates(db, reading('read'), now, zone, (form, id) =>
    context.saved?.find(piece => piece.id === id && piece.title === form)?.word,
    coolingReadForms(db, now, zone), priority.retired);
  for (const check of checks) {
    const item = formItem(check.form);
    if (!item) continue;
    item.readCheck = check;
    link(item, 'read-check');
  }
  // A selection can be the only record of interest. It need not have a target.
  for (const e of ledger) {
    if (e.kind === 'addWord' && e.context.intent === 'save' && !admissions.has(e.id)) {
      const item = formItem(e.text);
      if (item) link(item, 'explicit-save', e);
    }
    if (e.kind === 'capture' && e.surface === 'read') {
      const item = formItem(e.text);
      if (item) link(item, 'reading-save', e);
    }
  }
  // Saving an existing margin discussion can set capturedAt without another
  // capture event. Join the two representations of a selection by thread.
  for (const { id, capturedAt, anchor } of threads.values()) {
    if (anchor.surface !== 'read' || !capturedAt) continue;
    const item = formItem(anchor.quote);
    if (!item) continue;
    link(item, 'reading-save');
    (item.readingSaves ??= []).push({ threadId: id, at: capturedAt });
  }
  for (const encounter of reading('read')) {
    if (!recent(encounter.lastAt) && !byForm.has(encounter.form) &&
        !outcomes.some(o => o.encounter.form === encounter.form)) continue;
    const item = formItem(encounter.form);
    if (!item) continue;
    (item.lookups ??= []).push({ ...encounter, sentence: excerpt(encounter.sentence) ?? '' });
    link(item, 'lookup');
    // Feedback on a different target can explain the expression the learner
    // tapped. Link the card as context without counting its grade for this form.
    if ('source' in encounter && encounter.source.kind === 'practice') {
      const { cardId } = encounter.source;
      for (const event of ledger) {
        if (event.ref !== cardId || flagged.has(event.id) ||
            !['lesson', 'answer', 'refresh', 'reminder'].includes(event.kind)) continue;
        const sources = (item.lookupCardEvents ??= []);
        if (!sources.includes(event.seq)) sources.push(event.seq);
      }
    }
  }
  for (const [form, item] of byForm) {
    for (const event of history.get(form) ?? []) {
      // A distractor isn't an attempt on this expression.
      if (event.kind !== 'answer' || event.targets.includes(form)) link(item, undefined, event);
    }
  }

  const replies = new Map<string, string>();
  for (const e of ledger) {
    if (flagged.has(e.id)) continue;
    const thread = e.ref ? threads.get(e.ref) : undefined;
    if (thread && e.kind === 'annotation') {
      const i = thread.messages.findIndex(m => m.role === 'user' && m.id === e.id);
      const reply = i >= 0 && thread.messages[i + 1];
      if (reply && reply.role === 'assistant') replies.set(e.id, reply.text);
    }
    const admission = admissions.get(e.id);
    const associated = new Set((admission?.decisions ?? []).map(d => d.form));
    const explicit = admission?.request?.explicit ?? admission?.explicit ?? (e.context.intent === 'save');
    if (explicit) for (const form of associated) {
      const item = formItem(form);
      if (item) link(item, 'explicit-save', e);
    }
    if (e.kind === 'addWord' && !associated.size) associated.add(e.text);
    if (e.kind === 'annotation' && thread?.capturedAt) associated.add(thread.anchor.quote);
    const observed = signals.get(e.id) ?? [];
    for (const signal of observed) {
      if (signal.role === 'needed' || signal.role === 'flawed') associated.add(signal.form);
      else {
        const item = byForm.get(signal.form);
        if (item) link(item, undefined, e);
      }
    }
    const external = e.kind === 'externalLearningMoment';
    const route = triage.get(e.id);
    if (route) for (const form of route.words) associated.add(form);
    const ask = e.kind === 'ask' || replies.has(e.id) || e.context.intent === 'ask';
    let represented = false;
    for (const form of associated) {
      const item = byForm.get(form);
      if (!item) continue;
      represented = true;
      link(item, external ? 'external' : ask ? 'ask' : undefined, e);
      if (e.surface === 'externalTutor' && e.ref) link(item, 'external', byId.get(e.ref));
      if (observed.some(s => s.form === form && (s.role === 'needed' || s.role === 'flawed'))) link(item, 'noticed');
    }
    // Keep broader questions in play even when intake supplied no lexical target.
    if ((external && (route?.material || !represented)) || (!represented && ask && recent(e.at))) {
      if (!route?.material && associated.size && [...associated].every(form => excluded.has(form))) continue;
      const item = create((external ? 'External note ' : 'Question ') + e.seq);
      link(item, external ? 'external' : 'ask', e);
      if (external) for (const answer of ledger) {
        if (answer.context.externalNoteId === e.id && !flagged.has(answer.id)) link(item, undefined, answer);
      }
    }
  }
  for (const item of candidates) item.events.sort((a, b) => a - b);
  const cited = new Set(candidates.flatMap(c => [...c.events, ...(c.lookupCardEvents ?? [])]));
  const citedEvents = ledger.filter(e => cited.has(e.seq));
  const input = {
    asOf: now.toISOString(), zone, recentSince: since, lookupLedger,
    excluded: Object.fromEntries(excluded), candidates,
    evidence: citedEvents.map(e => evidence(e, signals.get(e.id) ?? [], admissions.get(e.id),
      notices.get(e.id), triage.get(e.id), replies.get(e.id))),
  };
  // Keep the old ordering for comparison after the run, out of the tutor prompt.
  const baseline = ranked.map(({ target, purpose, stage, refresh, contrast, reasons }) =>
    ({ form: target.form, purpose, stage, refresh: !!refresh, contrast, reasons }));
  return { input, baseline, eventIds: Object.fromEntries(citedEvents.map(e => [e.seq, e.id])) };
}

function hasLookupCopy(path: string) {
  const dir = path + '.lookups';
  const ledger = lstatSync(dir, { throwIfNoEntry: false });
  if (!ledger) return false;
  if (!ledger.isDirectory()) throw new Error('Use a separate copy of the lookup directory.');
  for (const name of readdirSync(dir)) {
    if (!name.endsWith('.json')) continue;
    const file = lstatSync(join(dir, name));
    if (!file.isFile() || file.nlink !== 1) throw new Error('Use a separate copy of the lookup files.');
  }
  return true;
}

export function curationPool(snapshot: string, now: Date) {
  requireJournalCopy(snapshot);
  const file = lstatSync(snapshot);
  if (!file.isFile() || file.nlink !== 1) throw new Error('Use a standalone copy of the journal.');
  const path = realpathSync.native(snapshot);
  const lookupLedger = hasLookupCopy(path);
  // immutable prevents SQLite creating WAL/SHM files. It can miss uncheckpointed
  // writes, so require a standalone snapshot, as produced by journal:copy-live.
  for (const suffix of ['-wal', '-journal']) {
    if (statSync(path + suffix, { throwIfNoEntry: false })?.size)
      throw new Error('Use a standalone SQLite snapshot without pending journal or WAL data.');
  }
  const db = new DatabaseSync(pathToFileURL(path).href + '?immutable=1', { readOnly: true });
  try {
    return collect(db, path, now, lookupLedger);
  } finally {
    db.close();
  }
}
export type CurationInput = ReturnType<typeof curationPool>['input'];
