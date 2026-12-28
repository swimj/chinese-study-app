import { z } from 'zod';
import { discardOldPictures } from '../../src/storage/legacy-pictures.ts';
import { readingFinishes } from '../../src/reading/reading.ts';
import { activeWithdrawals } from '../../src/intake/admission.ts';
import { collectLookups } from '../../src/reading/lookup-encounters.ts';
import { lookupOutcomes, lookupReviews, MIN_LOOKUPS } from '../../src/intake/lookup-admission.ts';
import { readPracticeStorage } from '../../src/storage/practice-storage.ts';
import { openLanguageRelease } from '../../src/reading/reader-language-release.ts';
import { events, judgments, productionKinds, targets, type EventKind } from '../../src/storage/record.ts';
import { openWork } from '../../src/practice/session.ts';
import { checked, requireSource } from './errors.ts';
import { checkLinks } from './links.ts';
import { verifiedFiles } from './manifest.ts';
import { readSidecars } from './sidecars.ts';
import { readDatabase } from './sqlite.ts';
import { classification, readTables } from './tables.ts';

// Validate collection boundaries before using their lengths in a public report.
// The original bodies and all nested fields stay in the private result.
const knownEvents = {
  externalLearningMoment: true, chat: true, ask: true, annotation: true, answer: true, addWord: true, capture: true,
  reflect: true, lesson: true, refresh: true, reminder: true, callback: true, flag: true, knownContrast: true, skip: true,
  admissionWithdrawn: true, admissionWithdrawalUndone: true,
} satisfies Record<EventKind, true>;
const records = z.array(z.looseObject({}));
const collections = z.object({
  settings: z.object({ pictures: z.enum(['off', 'quiet', 'normal']).optional(), timeZone: z.string().optional() }),
  board: z.object({ archivedGroups: z.array(z.string()), deletedGroups: z.array(z.string()), deletedPieces: records }),
  wordIntakes: records, saved: records, activity: records, learning: records.optional(), tutor: records,
  media: records.optional(), mediaJobs: records.optional(), mediaDecisions: records.optional(),
  threads: z.array(z.object({ turns: records })), reflections: z.array(z.object({ takeaways: records })),
  annotationThreads: z.array(z.object({ messages: records })),
  reading: z.object({ annotations: records, imports: z.array(z.object({ paragraphs: records })) }),
  attempts: records, pending: records, practiceTime: records,
  practice: z.object({ cards: records, wordLapses: z.array(z.object({ pending: z.array(z.string()) })).optional() }),
});

// Never call openJournal, upgrade a blob, render a view or resume a job.
// Materialize the lazy attempt history before the disposable database closes.
export function readSource(copy: string, path: string) {
  const { manifest, manifestDigest, files, root } = verifiedFiles(copy, path);
  const release = checked('Language release unavailable or damaged', () => openLanguageRelease(manifest.release.id));
  try {
    requireSource(release.identity.id === manifest.release.id && release.identity.digest === manifest.release.digest,
      'Language release digest mismatch');
    const sidecars = checked('Invalid source sidecar', () => readSidecars(files, release));
    return readDatabase(root, files, db => {
      const rows = readTables(db);
      requireSource(rows.journal.length === 1 && rows.practice_state.length === 1 &&
        rows.journal[0].id === 1 && rows.practice_state[0].id === 1, 'Missing journal or practice state');
      return checked('Invalid journal record or embedded JSON', () => {
        const body = JSON.parse(rows.journal[0].body);
        const state = { ...readPracticeStorage(db, body).s };
        const { media } = collections.parse(state);
        // Never sweep an unfamiliar kind of image into the automatic exclusion.
        const automatic = z.object({ origin: z.literal('system'), source: z.object({ provider: z.literal('wikidata-commons') }) });
        requireSource(!media || media.every(item => automatic.safeParse(item).success), 'Unsupported media origin');
        // Only the decoded copy changes. Link checks use the retained pieces.
        const { exclusions: pictureExclusions } = discardOldPictures(state);
        requireSource(!state.settings.timeZone || state.settings.timeZone === manifest.timeZone,
          'Learner time zone differs from source');
        const ledger = events(db);
        requireSource(ledger.every(event => Object.hasOwn(knownEvents, event.kind)), 'Unsupported event kind');
        const { pendingDeliveries, ...links } = checkLinks(state, rows, ledger, sidecars);
        return { manifest, manifestDigest, rows, state, pictureExclusions, sidecars, links, pendingDeliveries, events: ledger,
          withdrawals: activeWithdrawals(ledger), judgments: judgments(db), targets: targets(db),
          lookupReviews: lookupReviews(db) };
      });
    });
  } finally { release.close(); }
}
export type Source = ReturnType<typeof readSource>;

// Only schema-owned keys, fixed categories and counts belong in this projection.
export function inventory(source: Source) {
  const { rows, state: s, sidecars, manifest, links } = source;
  const { practice } = s;
  const decisions = [...sidecars.lookups.values()];
  const receipts = new Map(sidecars.catalog?.receipts.map(row => [row.decisionId, row]));
  const { encounters } = collectLookups(decisions, false);
  const reviewed = lookupOutcomes(encounters, source.lookupReviews);
  const judgeFrom = rows.record_meta.find(row => row.key === 'judge_from')?.value;
  const noticed = new Set(source.judgments.filter(j => /[:/]notice-v\d+$/.test(j.source) ||
    j.source === 'rule:covered-chat').map(j => j.eventId));
  for (const { kind, context } of source.events)
    if (kind === 'reflect' && Array.isArray(context.chatIds)) for (const id of context.chatIds) noticed.add(id);
  return {
    components: manifest.states,
    files: manifest.files.length,
    tables: Object.fromEntries(classification.map(({ name, category }) => [name, { category, rows: rows[name].length }])),
    journal: {
      saved: s.saved.length, hiddenPieces: s.board.deletedPieces.length, archivedGroups: s.board.archivedGroups.length,
      deletedGroups: s.board.deletedGroups.length, withdrawnWords: source.withdrawals.size, intakes: s.wordIntakes.length,
      tutorMessages: s.tutor.length, threads: s.threads.length, turns: s.threads.reduce((n, t) => n + t.turns.length, 0),
      hiddenThreads: s.threads.filter(t => t.hiddenFromBar).length, reflections: s.reflections.length,
      takeaways: s.reflections.reduce((n, r) => n + r.takeaways.length, 0), annotations: s.annotationThreads.length,
      annotationMessages: s.annotationThreads.reduce((n, t) => n + t.messages.length, 0),
      readingImports: s.reading.imports.length, readingBlocks: s.reading.imports.reduce((n, d) => n + d.paragraphs.length, 0),
      bookmarks: Object.keys(s.reading.bookmarkedAt ?? {}).length, positions: Object.keys(s.reading.positions).length,
      sittingStarts: Object.keys(s.reading.sittingStarts ?? {}).length, finishes: Object.keys(readingFinishes(s.reading)).length,
      savedPassages: s.annotationThreads.filter(t => t.anchor.surface === 'read' && t.capturedAt).length,
      passageDiscussions: s.annotationThreads.filter(t => t.anchor.surface === 'read' && t.messages.length).length,
      readingNotes: s.reading.annotations.length, legacyLearning: s.learning?.length ?? 0, activity: s.activity.length,
      sessionCards: practice.cards.length, practiceTimes: s.practiceTime.length, attempts: s.attempts.length,
      confirmedDeliveries: rows.tutor_action_confirmations.filter(row => row.confirmed_at !== null).length,
    },
    sidecars: {
      attachments: sidecars.attachments.size, developerScreenshots: sidecars.devNotes.size,
      decisions: decisions.length, wrongFlags: decisions.filter(row => row.feedback).length,
      learnedEntries: sidecars.catalog?.entries.length ?? 0,
      learnedSenses: sidecars.catalog?.entries.reduce((n, entry) => n + entry.senses.length, 0) ?? 0,
      growthReceipts: receipts.size,
    },
    outstanding: {
      pendingAnswers: Number(!!practice.pendingRecall), pendingFeedback: s.attempts.filter(a => a.pendingFeedback).length,
      pendingHooks: s.attempts.filter(a => a.result.hook?.status === 'pending').length,
      pendingCards: s.pending.length, openSessions: Number(!!practice.session && !practice.session.ended),
      followUps: practice.session && !practice.session.ended ? openWork(practice).length : 0,
      wordVariants: practice.wordLapses?.reduce((n, lapse) => n + lapse.pending.length, 0) ?? 0,
      tutorDeliveries: source.pendingDeliveries.length,
      wordPreparation: s.wordIntakes.filter(i => i.status === 'pending').length,
      clarifications: s.wordIntakes.filter(i => i.status === 'clarify').length,
      externalReviews: s.saved.filter(item => item.triage?.status === 'pending').length,
      unplannedRequests: rows.practice_requests.filter(row => row.decision === null).length,
      selectedPreparations: rows.curation_preparations.filter(p => p.status === 'selected').length,
      readyPreparations: rows.curation_preparations.filter(p => p.status === 'ready').length,
      unreviewedLookupEvidence: encounters.filter(e => e.count >= MIN_LOOKUPS).length - reviewed.length,
      lookupGrowth: decisions.filter(row => !receipts.has(row.id) || (row.feedback && !receipts.get(row.id)?.flagged)).length,
      unjudgedLanguage: source.events.filter(e => judgeFrom && e.at && e.at >= judgeFrom &&
        (productionKinds.includes(e.kind) || e.kind === 'chat' && e.context.noticeAfter)
        && (e.kind !== 'answer' || !['choice', 'recall', 'read', 'revision'].includes(String(e.context.kind)))
        && !noticed.has(e.id)).length,
      unfinishedSpans: rows.activity_spans.filter(row => !row.finishedAt).length,
      incompleteShadows: rows.activity_recall_shadows.filter(row => !row.binary || !row.fourWay).length,
    },
    brokenLinks: {},
    unknown: { historicalLookupSources: links.historicalSources, historicalSenses: sidecars.historicalSenses.length,
      eventTimes: source.events.filter(event => event.at === null).length },
    unreferenced: { attachments: links.unreferencedAttachments, developerScreenshots: links.unreferencedDeveloperScreenshots },
    exclusions: {
      recoveryCatalog: Number(!!sidecars.previousCatalog),
      sharedMemory: Number(manifest.states.shm !== 'absent'),
      curationOwners: rows.curation_worker.filter(row => row.pid !== null || row.owner !== null).length,
      reviewOwners: rows.curation_worker.filter(row => row.review_pid !== null || row.review_owner !== null).length,
      automaticPictures: source.pictureExclusions,
      activityOwners: rows.activity_spans.filter(row => row.ownerPid !== null).length,
      shadowOwners: rows.activity_recall_shadows.filter(row => row.ownerPid !== null).length,
      graderLeases: Number(!!practice.pendingRecall?.grader),
    },
  };
}
