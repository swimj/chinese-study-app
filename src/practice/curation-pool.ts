import type { JournalStorage } from '../storage/journal-storage.ts';
import { openWritingEnabled } from './open-writing.ts';
// The same evidence cutoff feeds background curation and the private preview.
import { lstatSync, readdirSync, realpathSync, statSync } from 'node:fs';
import { join } from 'node:path';
import type { Store } from '../storage/unit.ts';
import { hasComparisons, topicPreferences } from './curation-storage.ts';
import { openSnapshot } from './curation-local.ts';
import { isAdmission, type AdmissionBody } from '../intake/admission.ts';
import { describeAnnotation, JournalConflict } from '../reading/annotations.ts';
import { practiceList, type Eligibility } from './curation-eligibility.ts';
import { addPrior } from './curation-history.ts';
import { previewSupply } from './curation-supply.ts';
import { learningDay } from './day.ts';
import { admittedOf, practicePriorities, zoneOf } from '../journal.ts';
import { lookupOutcomes, lookupReviews } from '../intake/lookup-admission.ts';
import { readGrowthReceipts } from '../reading/reader-catalog.ts';
import { readingEvidence, type LookupEncounter } from '../reading/lookup-encounters.ts';
import { requestsForCuration, type PracticeRequest } from './practice-requests.ts';
import { practiceHistoryByForm } from './practice.ts';
import { practiceContext } from '../storage/practice-storage.ts';
import { requireJournalCopy } from '../tools/private-report.ts';
import { signalsFrom, type Signal } from './priority.ts';
import { coolingReadForms, isCooling, readCheckCandidates, type ReadCheck } from './read-checks.ts';
import { documentsFor } from '../reading/reading.ts';
import { events, hasRecord, judgments, skippedPracticeForms, targets, type RecordedEvent, type Target } from '../storage/record.ts';
import type { ExternalTriage } from '../tutor/situations/external-triage.ts';
import { learnerLines } from '../tutor/chat-notices.ts';
import type { MessageAuthor } from '../tutor/message-selection.ts';
import type { Notice } from '../tutor/situations/notice.ts';
import { evidenceOfTeaching } from './teaching-events.ts';

type Source = 'target' | 'material' | 'observation' | 'noticed' | 'admitted' | 'admitted-unpractised' | 'word-piece' | 'explicit-save' | 'reading-save' | 'practice-save' | 'message-save'
  | 'request' | 'ask' | 'lookup' | 'external' | 'read-check';
export type Candidate = {
  /** id is local to the model call. key follows the same evidence across calls. */
  id: string;
  key: string;
  label: string;
  forms: string[];
  eligibility?: Eligibility;
  request?: PracticeRequest & { message: string };
  prior?: { focus: string; rationale: string; infeasibilityReason?: string; decision: string; at: string; revision: string };
  teaching?: { id: number; objective: string; excerpt: string }[];
  material?: { source: string; reading?: boolean; externalNoteId?: string };
  topicPreferences?: { description: string; at: string }[];
  observation?: { seq: number; line: string };
  practice?: {
    due?: string | null; stage?: string;
    newLesson: boolean; correction: boolean; refresh: boolean; contrast: boolean;
  };
  sources: Source[];
  events: number[];
  target?: Target;
  admission?: string;
  lookups?: LookupEncounter[];
  lookupCardEvents?: number[];
  readCheck?: ReadCheck;
  readCheckCooling?: boolean;
  messageSaves?: { at: string; sentence: string; author: MessageAuthor; note?: string }[];
  practiceSaves?: { at: string; sentence: string; note?: string }[];
  readingSaves?: {
    threadId: string; at: string;
    source?: { documentId: string; title: string; sentence: string };
  }[];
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
    ...(kind === 'chat' && { threadId: event.ref, quick: !!context.quick }),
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
    ...(kind === 'lesson' && { sentences: context.sentences, correction: context.correction, readingSense: context.readingSense, graduation: context.graduation }),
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

function learningRecord(db: Store) {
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
  const judgmentIds = new Map<string, string[]>();
  // Judgments are in completion order. A failed rerun never replaces a result.
  for (const { eventId, body, source, id } of interpretations) {
    if ((body as { failed?: string }).failed) continue;
    const ids = judgmentIds.get(eventId) ?? [];
    ids.push(id);
    judgmentIds.set(eventId, ids);
    if (isAdmission(source)) admissions.set(eventId, body as AdmissionBody);
    if (/[:/]notice-v\d+$/u.test(source)) notices.set(eventId, body as Notice);
    if (/\/external-triage-v\d+$/u.test(source)) triage.set(eventId, body as ExternalTriage);
  }
  return { ledger, flagged, history, byId, signals, admissions, notices, triage, judgmentIds };
}

function candidatePool(excluded: ReadonlyMap<string, string>) {
  const candidates: Candidate[] = [];
  const byForm = new Map<string, Candidate>();
  function create(key: string, label: string, forms: string[] = []) {
    const item: Candidate = { id: 'C' + (candidates.length + 1), key, label, forms, sources: [], events: [] };
    candidates.push(item);
    return item;
  }
  function formItem(form: string, origin: string) {
    if (excluded.has(form)) return;
    const item = byForm.get(form) ?? create(origin, excerpt(form) ?? form, [form]);
    byForm.set(form, item);
    return item;
  }
  function link(item: Candidate, source?: Source, event?: RecordedEvent) {
    if (source && !item.sources.includes(source)) item.sources.push(source);
    if (event && !item.events.includes(event.seq)) item.events.push(event.seq);
  }
  return { candidates, byForm, create, formItem, link };
}

// Model commit checks and local serving revisit the same ledger. Share the
// reader's directory-version cache for the lifetime of this journal handle.
const readers = new WeakMap<Store, { path: JournalStorage; read: ReturnType<typeof readingEvidence> }>();
function lookupReader(db: Store, path: JournalStorage) {
  let reader = readers.get(db);
  if (!reader || reader.path !== path) {
    reader = { path, read: readingEvidence(path) };
    readers.set(db, reader);
  }
  return reader.read;
}

const sentences = new Intl.Segmenter('zh', { granularity: 'sentence' });

export function collectCuration(db: Store, path: JournalStorage, now: Date, lookupLedger = typeof path !== 'string' || !!statSync(path + '.lookups', { throwIfNoEntry: false })) {
  if (!hasRecord(db)) throw new Error('Use a snapshot with a journal learning record.');
  const zone = zoneOf(db);
  const reading = lookupReader(db, path);
  const reviews = lookupReviews(db);
  const outcomes = lookupOutcomes(reading(), reviews, reading.supports);
  const encounters = reading('read');
  const grants = admittedOf(db, [], outcomes);
  const { states, corrections, retired, learnerWithdrawals } = practicePriorities(db, now, zone, outcomes);
  const status = new Map(states().map(row => [row.target.form, row]));
  const { introductions, knownContrasts } = corrections();
  const allTargets = targets(db);
  const excluded = new Map<string, string>();
  for (const t of allTargets) if (t.hosted?.dismissed) excluded.set(t.form, 'dismissed');
  for (const form of skippedPracticeForms(db, now, zone)) excluded.set(form, 'skipped today');
  for (const form of retired)
    excluded.set(form, learnerWithdrawals.has(form) ? 'withdrawn' : 'retired');
  if (!lookupLedger) {
    for (const { body, encounter } of reviews) {
      if (body.decisions.some(d => d.admit) && excluded.get(encounter.form) === 'retired')
        excluded.set(encounter.form, 'lookup admission unverifiable without ledger');
    }
  }

  const record = learningRecord(db);
  const { ledger, flagged, history, byId, signals, admissions, notices, triage, judgmentIds } = record;

  // Hold a new line until its notice settles. Once it supplies a point the
  // target already carries the encounter, including when a reflection owns it.
  const reflected = new Map<string, string>();
  for (const event of ledger) {
    if (event.kind === 'reflect' && Array.isArray(event.context.chatIds))
      for (const id of event.context.chatIds) reflected.set(id, event.id);
  }
  const { requestedEvents, unplanned } = requestsForCuration(db);
  const { candidates, byForm, create, formItem, link } = candidatePool(excluded);
  for (const request of unplanned) {
    const event = byId.get(request.eventId);
    if (!event) throw new Error('Missing learner message for practice request');
    const item = create('request:' + event.seq, request.title, request.forms);
    item.request = { ...request, message: event.text };
    link(item, 'request', event);
  }
  // The learner's targets and admissions are inputs regardless of scheduling
  // or the size of the backlog. Backfill never mutates the learning record.
  for (const target of allTargets) {
    const { id, form, origin, correction } = target;
    const item = formItem(form, 'target:' + id);
    if (!item) continue;
    const row = status.get(form);
    if (!row) throw new Error('Missing practice state for active target ' + id);
    item.target = row.target;
    if (row.target.senseId) item.key = 'lookup:' + JSON.stringify([form, row.target.senseId]);
    if (correction && flagged.has(correction.eventId)) item.target = { ...row.target, correction: undefined };
    item.practice = {
      due: row.life?.due ?? row.comparisonRecall?.due, stage: row.stage, newLesson: !!row.fresh,
      correction: introductions.has(form), refresh: !!row.refresh, contrast: !!row.contrast,
    };
    link(item, 'target');
    if (origin === 'saved') link(item, 'word-piece');
    if (origin === 'noticed' || correction) link(item, 'noticed');
    if (correction && !flagged.has(correction.eventId)) link(item, undefined, byId.get(correction.eventId));
  }
  const hostedAttempts = new Set(allTargets.filter(t => t.hosted?.attempts).map(t => t.form));
  for (const [form, reason] of grants) {
    const item = formItem(form, 'admission:' + form);
    if (!item) continue;
    item.admission = reason;
    const trained = hostedAttempts.has(form) || history.get(form)?.some(e => e.kind === 'lesson' ||
      (e.kind === 'answer' && e.context.kind !== 'read' && e.targets.includes(form)));
    link(item, trained ? 'admitted' : 'admitted-unpractised');
  }
  const context = practiceContext(db);
  // Keep the historical admission judgment intact. When the learner has
  // corrected a save, show the curator what the word means now.
  const savedWords = new Map(context.saved?.filter(item => item.dictionary).map(item => [item.id, item]));
  for (const intake of context.wordIntakes ?? []) {
    if (intake.savedIds?.length !== 1) continue;
    const item = savedWords.get(intake.savedIds[0]);
    const admission = admissions.get(intake.id);
    const request = admission?.request;
    if (!item?.dictionary || !item.word || !admission || !request) continue;
    const original = request.forms.find(f => f.form === item.title);
    if (original && (original.pinyin !== item.word.pinyin || original.gloss !== item.word.meaning))
      admissions.set(intake.id, { ...admission, request: { ...request, explanation: item.dictionary.explanation } });
  }
  const threads = new Map((context.annotationThreads ?? []).map(thread => [thread.id, thread]));
  const documents = new Map(context.reading ? documentsFor(context.reading).map(doc => [doc.id, doc]) : []);
  const cooling = coolingReadForms(db, now, zone);
  const checks = readCheckCandidates(db, encounters, now, zone, (form, id) => {
    const piece = context.saved?.find(item => item.id === id && item.title === form);
    if (piece?.word) return { ...piece.word, senseId: piece.dictionary?.senseId };
  }, new Set(), retired, 'allSenses');
  const selections = new Map(context.saved?.filter(item => item.practice || item.message).map(item => [item.id, item]));
  // A selection can be the only record of interest. It need not have a target.
  for (const e of ledger) {
    if (e.kind === 'addWord' && e.context.intent === 'save' && !admissions.has(e.id)) {
      const item = formItem(e.text, 'event:' + e.seq);
      if (item) link(item, 'explicit-save', e);
    }
    if (e.kind === 'capture' && (e.surface === 'chat' || e.surface === 'tutor')) {
      const item = formItem(e.text, 'event:' + e.seq);
      if (!item) continue;
      const save = e.ref && selections.get(e.ref);
      if (!save || !save.message || !e.at) throw new Error('Missing message selection for capture ' + e.id);
      const { sentence, author } = save.message;
      link(item, 'message-save', e);
      (item.messageSaves ??= []).push({ at: e.at, sentence, author, note: save.detail || undefined });
    }
    if (e.kind === 'capture' && e.surface === 'practice') {
      const item = formItem(e.text, 'event:' + e.seq);
      if (!item) continue;
      const save = e.ref && selections.get(e.ref);
      if (!save || !save.practice || !e.at) throw new Error('Missing practice selection for capture ' + e.id);
      link(item, 'practice-save', e);
      (item.practiceSaves ??= []).push({ at: e.at, sentence: save.practice.sentence, note: save.detail || undefined });
    }
    if (e.kind === 'capture' && e.surface === 'read') {
      const item = formItem(e.text, 'event:' + e.seq);
      if (item) link(item, 'reading-save', e);
    }
  }
  // Saving an existing margin discussion can set capturedAt without another
  // capture event. Join the two representations of a selection by thread.
  for (const { id, capturedAt, anchor } of threads.values()) {
    if (anchor.surface !== 'read' || !capturedAt) continue;
    const item = formItem(anchor.quote, 'thread:' + id);
    if (!item) continue;
    link(item, 'reading-save');
    // The sentence can be the only evidence for a sense. An older save
    // without a resolvable position still carries its quote and thread.
    const doc = documents.get(anchor.ownerId);
    const paragraph = doc?.paragraphs.find(p => p.id === anchor.startId);
    const sentence = paragraph && sentences.segment(paragraph.text).containing(anchor.startOffset)?.segment.trim();
    (item.readingSaves ??= []).push({ threadId: id, at: capturedAt,
      ...(doc && sentence && { source: { documentId: doc.id, title: doc.title, sentence } }) });
  }
  // Keep distinct catalogue senses and contextual glosses as separate
  // opportunities. Share an established focus only with matching evidence.
  const sameGloss = (meaning?: string | null, pinyin?: string | null) =>
    (encounter: LookupEncounter) => encounter.gloss === meaning && (!pinyin || pinyin === encounter.pinyin);
  const senses = new Map<string, Candidate[]>();
  const senseCounts = new Map<string, number>();
  for (const { form } of encounters) senseCounts.set(form, (senseCounts.get(form) ?? 0) + 1);
  // Growth can identify a contextual answer after the gesture. Join only
  // for comparison here, keeping the original sample for admission and grading.
  const receipts = encounters.some(e => !e.acceptedSenseId && byForm.get(e.form)?.target?.senseId)
    ? (typeof path === 'string' ? readGrowthReceipts(path) : path.db.catalog?.receipts) : undefined;
  const linked = new Map(receipts?.filter(r => !r.flagged).map(r => [r.decisionId, r.senseId]));
  for (const encounter of encounters) {
    const { form, acceptedSenseId, gloss, pinyin } = encounter;
    if (excluded.has(form)) continue;
    const related = byForm.get(form);
    const subject = related?.target?.senseId;
    const identity = acceptedSenseId ?? (subject && linked.get(reading.decisionId(encounter)!));
    const anchored = related && (subject && identity ? subject === identity : !related.lookups && (
      (related.target && sameGloss(related.target.gloss, related.target.pinyin)(encounter)) ||
      (!related.target?.gloss && senseCounts.get(form) === 1)));
    const sense = acceptedSenseId ?? [pinyin, gloss];
    const key = 'lookup:' + JSON.stringify([form, sense]);
    const item = anchored ? related : create(key, form, [form]);
    // Admission creates a target for the same lookup, not a new encounter.
    if (item.target?.origin === 'lookup') item.key = key;
    const alternatives = senses.get(form) ?? [];
    if (!alternatives.includes(item)) alternatives.push(item);
    senses.set(form, alternatives);
    (item.lookups ??= []).push(encounter);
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
  for (const check of checks) {
    const sense = senses.get(check.form)?.find(c => c.lookups?.some(sameGloss(check.meaning, check.pinyin)));
    if (isCooling(cooling, check)) {
      // Keep the timing distinction private. A cooling check must neither
      // introduce a candidate nor offer the tutor a recognition exercise.
      const existing = sense ?? byForm.get(check.form);
      if (existing) existing.readCheckCooling = true;
      continue;
    }
    const item = sense ?? formItem(check.form, 'check:' + JSON.stringify([check.form, check.pinyin, check.meaning]));
    if (!item) continue;
    item.readCheck = check;
    link(item, 'read-check');
  }
  for (const [form, attempts] of history) {
    for (const event of attempts) {
      // Never attach one sense's recognition result to a different sense.
      if (event.kind === 'answer' && !event.targets.includes(form)) continue;
      const check = event.context.kind === 'read' && senses.get(form)?.find(c =>
        c.lookups?.some(e => e.gloss === event.context.meaning && (!event.context.pinyin || e.pinyin === event.context.pinyin)));
      const item = check || byForm.get(form);
      if (item) link(item, undefined, event);
    }
  }

  // A reader's note can ask for an open writing exercise on an entire
  // passage, even when there is no lexical target to admit. Keep the note,
  // surrounding turns and quoted text together under the original thread.
  const discussions = new Map<string, Candidate>();
  for (const thread of threads.values()) {
    const { id, anchor, messages } = thread;
    if (!messages.some(m => m.role === 'user' && !requestedEvents.has(m.id ?? '')) || !anchor.ownerId || excluded.has(anchor.quote)) continue;
    let source: string;
    try {
      source = describeAnnotation(context, thread);
    } catch (error) {
      // A removed passage can outlive its source in a historical journal.
      if (error instanceof JournalConflict) continue;
      throw error;
    }
    const item = create('discussion:' + id, 'Discussion of ' + excerpt(anchor.quote, 90));
    item.material = { source, reading: anchor.surface === 'read' };
    link(item, 'material');
    discussions.set(id, item);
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
    const discussion = thread && discussions.get(thread.id);
    if (discussion && (e.kind === 'annotation' || e.kind === 'capture'))
      link(discussion, replies.has(e.id) ? 'ask' : undefined, e);
    const admission = admissions.get(e.id);
    const associated = new Set((admission?.decisions ?? []).map(d => d.form));
    const explicit = admission?.request?.explicit ?? admission?.explicit ?? (e.context.intent === 'save');
    if (explicit) for (const form of associated) {
      const item = formItem(form, 'save:' + JSON.stringify([e.seq, form]));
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
    let represented = requestedEvents.has(e.id) || !!discussion && e.kind === 'annotation';
    for (const form of associated) {
      const item = byForm.get(form);
      if (!item) continue;
      represented = true;
      link(item, external ? 'external' : ask ? 'ask' : undefined, e);
      if (e.surface === 'externalTutor' && e.ref) link(item, 'external', byId.get(e.ref));
      if (observed.some(s => s.form === form && (s.role === 'needed' || s.role === 'flawed'))) link(item, 'noticed');
    }
    if ((external && (route?.material || !represented)) || (!represented && (ask || e.kind === 'annotation'))) {
      if (!route?.material && associated.size && [...associated].every(form => excluded.has(form))) continue;
      const item = create('event:' + e.seq, (external ? 'External note ' : 'Question ') + e.seq);
      link(item, external ? 'external' : 'ask', e);
      if (external) {
        if (route?.material) {
          const note = context.saved?.find(piece => piece.id === e.id);
          item.material = { source: [note?.source, note?.title, note?.detail ?? e.text, 'Tutor review · ' + route.reason].join('\n'),
            externalNoteId: e.id };
        }
        for (const answer of ledger) {
          if (answer.context.externalNoteId === e.id && !flagged.has(answer.id)) link(item, undefined, answer);
        }
      } else item.material = { source: [e.text, excerpt(e.context.respondingTo)].filter(Boolean).join(' · '), reading: e.surface === 'read' };
    }
    // An extra teaching possibility remains private. It never becomes a
    // notice, target, error, grade, or outstanding exercise by being spotted.
    if (e.kind === 'chat' || (e.kind === 'answer' && e.context.kind === 'open')) {
      const reading = notices.has(e.id) ? e.id : reflected.get(e.id);
      const observation = e.kind !== 'chat' || !e.context.noticeAfter ||
        (reading && notices.has(reading) && learnerLines(e).join('\n') === e.text &&
          !signals.get(reading)?.some(s => (s.role === 'needed' || s.role === 'flawed') &&
            (reading === e.id || e.text.includes(s.role === 'flawed' ? s.form : s.evidence ?? s.form))));
      // The optional writing mode can still use the conversation as a topic.
      if (!observation && !openWritingEnabled) continue;
      const item = create('observation:' + e.seq, 'Learner line ' + e.seq);
      if (observation) item.observation = { seq: e.seq, line: e.text };
      link(item, observation ? 'observation' : 'material', e);
      if (e.kind === 'chat') {
        item.material = { source: [e.context.topic, e.text].filter(Boolean).join(' · ') };
        link(item, 'material');
      }
    }
  }
  if (context.reading) {
    for (const document of documents.values()) {
      const position = context.reading.positions[document.id];
      if (!position) continue;
      const paragraph = document.paragraphs.find(p => p.id === position);
      if (!paragraph) continue;
      for (const passage of new Set([document.paragraphs[0], paragraph])) {
        const item = create('reading:' + JSON.stringify([document.id, passage.id]), document.title);
        item.material = { source: document.title + ' · ' + excerpt(passage.text), reading: true };
        link(item, 'material');
      }
    }
  }
  // An everyday question is itself a contender, never a source-free fallback.
  const topics = topicPreferences(db);
  if (openWritingEnabled && (topics?.length || candidates.some(c => c.material))) {
    const item = create('everyday', 'Start a fresh everyday conversation with an open question');
    item.material = { source: '' };
    if (topics?.length) item.topicPreferences = topics;
    link(item, 'material');
  }
  const { pairs, detached } = practiceList(db, candidates, record);
  const eventIds = new Map(ledger.map(e => [e.seq, e.id]));
  for (const item of candidates) {
    const state = item.eligibility;
    if (state?.mistake && state.event && !item.events.includes(state.event)) item.events.push(state.event);
    item.events.sort((a, b) => a - b);
    const ids = [...item.events, ...(item.lookupCardEvents ?? [])].map(seq => eventIds.get(seq)!);
    const teaching = evidenceOfTeaching(db, item.forms, ids);
    if (teaching.length) item.teaching = teaching;
  }
  const cited = new Set(candidates.flatMap(c => [...c.events, ...(c.lookupCardEvents ?? [])]));
  const citedEvents = ledger.filter(e => cited.has(e.seq));
  // Keep exercise preferences separate from attempts and candidate provenance.
  const since = new Date(now.getTime() - 14 * 86_400_000).toISOString();
  const recentSkips = ledger.flatMap(({ kind, at, context, targets }) =>
    kind === 'skip' && context.skipExercise && at && at >= since && at <= now.toISOString()
      ? [{ at, exercise: context.kind, prompt: excerpt(context.prompt, 180), forms: targets }] : []).slice(-10);
  const input = {
    ...(pairs.length && { practisedPairs: pairs }),
    ...(recentSkips.length && { recentSkips }),
    asOf: now.toISOString(), zone, today: learningDay(now, zone), cutoff: ledger.at(-1)?.seq ?? 0, lookupLedger,
    excluded: Object.fromEntries(excluded), candidates, ...(knownContrasts.length && { knownContrasts }),
    evidence: citedEvents.map(e => ({
      ...evidence(e, signals.get(e.id) ?? [], admissions.get(e.id), notices.get(e.id), triage.get(e.id), replies.get(e.id)),
      judgmentIds: judgmentIds.get(e.id) ?? [],
    })),
  };
  return { input, detached, eventIds: Object.fromEntries(citedEvents.map(e => [e.seq, e.id])) };
}

// Re-read only the facts that can close an opportunity while the model
// is running. Keep the original IDs and evidence in the frozen pass.
export function recheckList(db: Store, original: Candidate[]) {
  const candidates = original.map(c => ({ ...c }));
  const { pairs } = practiceList(db, candidates, learningRecord(db));
  return { pairs, closed: new Set(candidates.filter(c => !c.eligibility?.open).map(c => c.id)) };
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
  const db = openSnapshot(path, true);
  try {
    const snapshot = collectCuration(db, path, now, lookupLedger);
    if (hasComparisons(db)) addPrior(db, snapshot.input);
    const planning = previewSupply(db, snapshot.input.zone);
    return { ...snapshot, planning };
  } finally {
    db.close();
  }
}
export type CurationInput = ReturnType<typeof curationPool>['input'];
