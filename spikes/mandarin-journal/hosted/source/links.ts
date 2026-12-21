import { z } from 'zod';
import { readingNotes, resolveAnchor } from '../../annotations.ts';
import type { State, TutorDelivery } from '../../journal.ts';
import { resolveLookupRange } from '../../reader-lookup-input.ts';
import { documentsFor, resolveReadingReference } from '../../reading.ts';
import type { RecordedEvent } from '../../record.ts';
import { requireSource, SourceError } from './errors.ts';
import { sha256 } from './manifest.ts';
import type { Sidecars } from './sidecars.ts';
import type { RawTables } from './tables.ts';

const strings = z.array(z.string());
const evidence = z.array(z.object({
  events: strings, context: strings.optional(), judgments: strings, teaching: z.array(z.int()).optional(),
}));

export class MissingReferences extends SourceError {
  readonly counts: Record<string, number>;
  constructor(counts: Record<string, number>) {
    super('Missing or inconsistent references');
    this.counts = counts;
  }
}

export function checkLinks(s: State, rows: RawTables, events: RecordedEvent[], files: Sidecars) {
  const broken: Record<string, number> = {};
  function link(category: string, present: unknown) {
    if (!present) broken[category] = (broken[category] ?? 0) + 1;
  }
  const saved = new Set(s.saved.map(item => item.id));
  const notes = new Map(s.annotationThreads.map(thread => [thread.id, thread.anchor]));
  const threads = new Map(s.threads.map(thread => [thread.id, thread]));
  const documents = new Map(documentsFor(s.reading).map(doc => [doc.id, doc.paragraphs]));
  const media = new Map(s.media.map(item => [item.id, item.anchor]));
  const attempts = new Set(s.attempts.map(attempt => attempt.id));
  const eventIds = new Map(events.map(event => [event.id, event]));
  const shots = new Set<string>();
  function screenshot(id: unknown) {
    if (id === undefined) return;
    link('attachment', typeof id === 'string' && files.attachments.has(id));
    if (typeof id === 'string') shots.add(id);
  }
  const reading = { ...s.reading, annotations: [...s.reading.annotations, ...readingNotes(s.annotationThreads)] };
  const messages = [...s.tutor, ...s.threads.flatMap(thread => thread.turns)];
  for (const item of [...s.saved, ...messages]) {
    screenshot(item.attachmentId);
    const ref = item.reference;
    if (!ref) continue;
    if (ref.kind === 'reading') {
      try { resolveReadingReference(ref.id, reading); } catch { link('readingReference', false); }
    } else if (ref.kind === 'attempt') link('attemptReference', attempts.has(ref.id));
    else if (ref.kind === 'reflection') link('reflectionReference', s.reflections.some(r => r.id === ref.id));
    else link('annotationReference', ref.kind === 'annotation' && notes.has(ref.id));
  }
  for (const event of events) {
    screenshot(event.context.attachmentId);
    if (event.kind === 'flag' || event.kind === 'callback') link('answerEvent', event.ref && attempts.has(event.ref));
    if (event.kind === 'admissionWithdrawalUndone') link('withdrawal', event.ref &&
      eventIds.get(event.ref)?.kind === 'admissionWithdrawn' && eventIds.get(event.ref)?.targets[0] === event.targets[0]);
    if (event.kind === 'annotation') link('annotation', event.ref && notes.has(event.ref));
  }
  const devShots = new Set<string>();
  for (const note of rows.dev_notes) {
    if (note.attachment_id !== null) {
      link('developerScreenshot', files.devNotes.has(note.attachment_id));
      devShots.add(note.attachment_id);
    }
  }
  link('activeThread', threads.has(s.activeThreadId));
  const intakes = new Map(s.wordIntakes.map(item => [item.id, item]));
  const submissions = new Set(s.tutor.filter(m => m.role === 'user' && m.id).map(m => m.id));
  for (const m of messages) {
    if (m.captureOriginId) link('captureOrigin', submissions.has(m.captureOriginId));
    if (m.captureQuestionId) link('captureQuestion', submissions.has(m.captureQuestionId));
    // Earlier generations can outlive their intake's current request ID.
    if (m.wordIntakeId) link('messageIntake', intakes.has(m.wordIntakeId));
    if (m.lookingInto) link('messageIntake', intakes.has(m.lookingInto));
    if (m.reference?.threadId) link('messageThread', threads.has(m.reference.threadId));
  }
  for (const item of s.saved) {
    if (item.reference?.threadId) link('savedThread', threads.has(item.reference.threadId));
    if (item.triage?.status === 'done') {
      for (const word of item.triage.words) {
        const intake = intakes.get(word.intakeId);
        link('triageIntake', intake && (!intake.externalNoteId || intake.externalNoteId === item.id));
      }
    }
  }
  for (const intake of s.wordIntakes) {
    for (const id of intake.savedIds ?? []) link('intakePiece', saved.has(id));
    if (intake.externalNoteId) link('externalNote', saved.has(intake.externalNoteId));
  }
  for (const { anchor } of s.annotationThreads) {
    try { resolveAnchor(s, anchor); } catch { link('annotationAnchor', false); }
  }
  for (const reflection of s.reflections) {
    const thread = threads.get(reflection.threadId);
    link('reflectionThread', thread);
    for (const item of reflection.takeaways) {
      const anchor = notes.get(item.annotationId);
      const turn = thread?.turns.find(t => t.id === item.messageId);
      link('takeaway', turn && anchor?.surface === 'chat' && anchor.ownerId === reflection.threadId &&
        anchor.startId === turn.id && anchor.endId === turn.id && anchor.quote === (item.quote || turn.text));
    }
  }
  for (const key of [...s.board.archivedGroups, ...s.board.deletedGroups]) {
    link('boardGroup', (key.startsWith('chat:') && threads.has(key.slice(5))) ||
      (key.startsWith('read:') && documents.has(key.slice(5))));
  }
  const pieces = {
    saved, annotation: notes, media,
    line: new Set(s.threads.flatMap(t => t.turns.filter(m => m.role === 'user').map(m => m.id))),
    observation: new Set(s.tutor.filter(m => m.kind === 'observation').map(m => m.id)),
  };
  for (const piece of s.board.deletedPieces) link('hiddenPiece', pieces[piece.kind]?.has(piece.pieceId));
  for (const { anchor } of [...s.media, ...s.mediaJobs, ...s.mediaDecisions]) {
    link('mediaAnchor', anchor.kind === 'word' ? saved.has(anchor.id) :
      anchor.kind === 'annotation' ? notes.has(anchor.id) : documents.has(anchor.id));
  }
  for (const { anchor, mediaId } of s.mediaDecisions) {
    if (!mediaId) continue;
    const target = media.get(mediaId);
    link('media', target && target.kind === anchor.kind && target.id === anchor.id);
  }

  for (const { document_id } of rows.reading_import_receipts) {
    link('readingImport', s.reading.imports.some(doc => doc.id === document_id));
  }
  for (const id of [...Object.keys(s.reading.bookmarkedAt ?? {}), ...Object.keys(s.reading.finished ?? {})]) {
    link('readingDocument', documents.has(id));
  }
  for (const positions of [s.reading.positions, s.reading.sittingStarts ?? {}]) {
    for (const [doc, block] of Object.entries(positions)) {
      link('readingPosition', documents.has(doc) && (block === null || documents.get(doc)?.some(p => p.id === block)));
    }
  }
  const { practice } = s;
  requireSource(Number.isSafeInteger(practice.index) && practice.index >= 0 && practice.index <= practice.cards.length,
    'Invalid practice cursor');
  if (practice.pendingRecall) link('pendingAnswer', practice.cards[practice.index]?.id === practice.pendingRecall.card.id);
  const undo = practice.session?.undoRemoval;
  if (undo) link('withdrawalUndo', eventIds.get(undo.withdrawalId)?.kind === 'admissionWithdrawn');
  for (const [i, attempt] of s.attempts.entries()) link('attempt', attempt.id === rows.practice_attempts[i].id);
  for (const lapse of practice.wordLapses ?? []) {
    for (const id of lapse.pending) link('wordVariant', attempts.has(id));
  }
  const receipts = new Map(rows.receipts.map(row => [row.id, row.fingerprint]));
  const pendingDeliveries: TutorDelivery[] = [];
  for (const row of rows.tutor_action_confirmations) {
    if (row.pending === null) continue;
    const delivery: TutorDelivery = JSON.parse(row.pending);
    pendingDeliveries.push(delivery);
    link('tutorDelivery', delivery.request.id === row.id && delivery.action.kind === row.kind &&
      receipts.get(row.id) === sha256(Buffer.from(JSON.stringify(delivery.request))));
    link('tutorRequest', delivery.request.type === 'tutor');
  }
  for (const target of rows.targets) {
    if (target.correction_json) link('correction', eventIds.has(JSON.parse(target.correction_json).eventId));
  }

  const teaching = new Set(rows.teaching_events.map(row => row.id));
  const decisions = new Map(rows.curation_decisions.map(row => [row.id, row]));
  const revisions = new Set(rows.curation_revisions.map(row => row.id));
  const judgments = new Set(rows.judgments.map(row => row.id));
  for (const row of rows.opportunity_teaching) link('teaching', teaching.has(row.teaching_id));
  for (const row of rows.curation_passes) {
    for (const [seq, id] of Object.entries(z.record(z.string(), z.string()).parse(JSON.parse(row.event_ids_json)))) {
      link('curationEvent', eventIds.get(id)?.seq === Number(seq));
    }
  }
  for (const row of rows.curation_revisions) {
    for (const id of strings.parse(JSON.parse(row.predecessors_json))) link('predecessor', id !== row.id && revisions.has(id));
    for (const item of evidence.parse(JSON.parse(row.evidence_json))) {
      for (const id of [...item.events, ...item.context ?? []]) link('eventEvidence', eventIds.has(id));
      for (const id of item.judgments) link('judgmentEvidence', judgments.has(id));
      for (const id of item.teaching ?? []) link('teachingEvidence', teaching.has(id));
    }
  }
  for (const row of rows.curation_members) {
    if (row.decision) link('curationPass', decisions.get(row.decision)?.pass === row.pass);
  }
  for (const row of rows.curation_preparations) {
    const plan = JSON.parse(row.plan);
    link('preparation', decisions.get(row.decision)?.revision === row.revision &&
      plan.id === row.decision && plan.revision === row.revision);
  }
  const spans = new Set(rows.activity_spans.map(row => row.id));
  for (const row of rows.activity_links) link('activity', spans.has(row.spanId));
  for (const row of rows.activity_spans) {
    if (row.lookupLatency) link('lookupLatency', files.lookups.has(JSON.parse(row.lookupLatency).decisionId));
    link('activityAction', spans.has(row.actionId));
    if (row.parentId) link('activityParent', spans.has(row.parentId));
    for (const id of strings.parse(JSON.parse(row.dependencies))) link('activityDependency', spans.has(id));
  }
  for (const row of rows.activity_reader_comparisons) {
    link('readerComparison', files.lookups.has(row.decisionId) && files.lookups.has(row.answerId));
  }

  // Historical cards and displayed message snapshots may outlive the deck
  // or predate stable IDs. Keep their anchors, never match by spelling.
  const cards = new Set([...practice.cards, ...s.pending, ...s.attempts.map(a => a.card)].map(card => card.id));
  let historicalSources = 0;
  for (const row of files.lookups.values()) {
    if ('source' in row) {
      const source = row.source;
      const found = source.kind === 'practice' ? cards.has(source.cardId) :
        source.kind === 'chat' ? threads.get(source.threadId)?.turns.some(m => m.id === source.messageId) :
        s.tutor.some(m => m.id === source.messageId);
      if (!found) historicalSources++;
    } else {
      const range = resolveLookupRange({ ...row, kind: row.input.kind, start: row.input.start, end: row.sourceEnd },
        documents.get(row.documentId));
      link('lookupPassage', range.input?.text === row.input.text && range.input.end === row.input.end);
    }
  }
  if (Object.keys(broken).length) throw new MissingReferences(broken);
  return { pendingDeliveries, historicalSources, unreferencedAttachments: files.attachments.size - shots.size,
    unreferencedDeveloperScreenshots: files.devNotes.size - devShots.size };
}
