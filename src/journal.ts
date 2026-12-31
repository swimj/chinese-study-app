import { threadSummary } from './server/content.ts';
import { flaggedTeaching as flaggedIds } from './practice/teaching-events.ts';
import type { JournalStorage } from './storage/journal-storage.ts';
import { creditPracticeTime, type PracticeCredit, type PracticeInterval } from './practice/practice-time.ts';
import { openWritingEnabled } from './practice/open-writing.ts';
import { createHash, randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { setTimeout as delay } from 'node:timers/promises';
import type { Store } from './storage/unit.ts';
import * as repository from './storage/journal-repository.ts';
import { atomic, consistentRead, storedZone } from './storage/journal-repository.ts';
export { storedZone };
import { initializePractice, invalidatePractice, practiceContext, readPracticeStorage,
  writePractice, type StorageSnapshot } from './storage/practice-storage.ts';
import { contentGap, curationWorker, finalGap, initializeCuration, retireUnsupportedPractice, inspectPool, invalidatePlans, recordServing, takeReady, waitingExercises,
  waitingCardError, type Availability, type Compare, type Gap, type Plan, type Preparation, type ReviewCandidate, type Selection, type WriterAttempt } from './practice/curation-worker.ts';
import { requested, scheduled, scheduledTarget, type Stock } from './practice/curation-supply.ts';
import { awaitingPreparation, recordRequest, type PracticeRequest } from './practice/practice-requests.ts';
import { exerciseError } from './practice/cue-content.ts';
import type { CardWriting } from './practice/card-writing.ts';
import type { ExerciseAction } from './tutor/situations/core.ts';
import { demoCuration } from './tools/demo-curation.ts';
import { initializeTeaching, syncTeaching, confirmDisplay, recordReadReveal, teachingEncounter } from './practice/teaching-events.ts';
import { z } from 'zod';
import { practiceSelection, practiceSubject, refreshView, resolvePracticeText, type PracticePlace, type PracticeSelection } from './practice/practice-selection.ts';
import { conversationMessage, messageSelection, resolveMessageSelection, type MessagePlace } from './tutor/message-selection.ts';
import type { MessageSource, PracticeVisit } from './reading/reader-lookup-input.ts';
import { activityOutcome, activityStep, observeActivityWrite, type ActivityStore } from './activity/activity.ts';
import { finishPhoto, photoContext, photoLink, photoReply, photoSeen, requestReply, retryPhoto, type PhotoSession } from './intake/photo.ts';
import { AttachmentError, attachmentIdSchema, fetchAttachment } from './storage/attachments.ts';
import { captureFocusSchema, captureIntentSchema, captureKindSchema, intentLabels, type CaptureDecision, type CaptureFocus } from './tutor/situations/capture.ts';
import { checkReadingSize, createImportReviewer, legacyImportWarning } from './reading/import-validation.ts';
import { extractArticle, ImportError } from './reading/article.ts';
import { judgeImport } from './reading/import-judge.ts';
import { articleUrl, importArticle } from './reading/import-reading.ts';
import { importRenderedReading, type ExtensionImport } from './reading/extension-import.ts';
import { capturedMoment, routeExternalMoment, type NoteTriage } from './tutor/external-triage.ts';
import { learningMomentFields, momentWindowMs, sameLearningMoment } from './tutor/external-learning-moment.ts';
import {
  initialReading,
  documentsFor,
  applyReadingPosition,
  recentReadingIds,
  recentReadingSources,
  readingFinishes,
  readingSummary,
  resolveReadingReference,
  readingSource,
  type ReadingState,
} from './reading/reading.ts';
import {
  anchorSchema,
  anchorForQuote,
  describeAnnotation,
  JournalConflict,
  readingNotes,
  resolveAnchor,
  type AnnotationThread,
} from './reading/annotations.ts';
export { JournalConflict } from './reading/annotations.ts';
import { catalogue, demoFriend, demoTutor, type Card } from './practice/practice.ts';
import { runPracticeRecallShadow } from './practice/practice-recall-shadow.ts';
import { beginRecallShadow, initializeRecallShadows, interruptRecallShadow, recallShadowJob } from './activity/recall-shadow-activity.ts';
import { recallShadowPolicy, runRecallShadow, type RecallShadowProvider } from './practice/recall-shadow-provider.ts';
import { likelyRecallTypo, type RecallLexicon } from './practice/recall-typo.ts';
import { refreshNote, refreshTargetRanges } from './tutor/situations/refresh.ts';
import { cueContext, cueParts, givesReading, repeatsRecall } from './tutor/situations/recall.ts';
import { inferredKind, rotatingExercise, VARIANTS_PER_WORD, type WordLapse } from './practice/word-lapse.ts';
import { demoRefresh } from './tools/demo-refresh.ts';
import type { Beat, TeachTarget } from './practice/teaching.ts';
import { assignPolicy } from './practice/lifecycle.ts';
import { addDays, learnerZone, learningDay, practiceDay, validZone } from './practice/day.ts';
import { coolingReadForms, isCooling, readCheckCandidates, READ_CHECKS_PER_SESSION, readResponses, type ReadCheck } from './practice/read-checks.ts';
import { conversationContext, quickChatTitle } from './tutor/conversation-context.ts';
import { exchangeHistory } from './tutor/exchanges.ts';
import { readingQuestions, recentReadingTurns } from './reading/questions.ts';
import { messageEvents } from './storage/evidence-storage.ts';
import { partnerTurnLimit, tutorTurnLimit } from './tutor/history-view.ts';
import { friendTurn, RejectedDraft, situationPrompt, TUTOR_MODEL, tutorTurn, type TurnContext } from './tutor/tutor.ts';
import { preparationSteps, promptVersions, validateTurn, type Reflection as TutorReflection, type SituationName, type SituationOutput, type TutorAction } from './tutor/situations/index.ts';

import {
  addWord, addWordAction, clarifyWordAction, retryWordAction, resumeWord, reusableWord, finishWord, wordRequest,
  describeSaved, intakeReply, isExplicitSave, needsChoice, reuseWord, refreshSavedWords, switchWordSense, switchWordSenseAction,
  OfflineWordUnavailable, type WordIntake, type SavedWordItem, type WordDecision,
} from './intake/word-intake.ts';
import { activeWithdrawals, admitted, admittedWords, admissionFormsByEvent, admissionSource, legacySaves, withEncounterEvidence, type AdmissionBody, type AdmissionInput, type AdmissionRequest } from './intake/admission.ts';
import { openReaderCatalog, type ReaderCatalogStore } from './reading/reader-catalog.ts';
import { stashDecision } from './reading/reader-growth.ts';
import type { startReaderGrowth } from './reading/reader-growth-queue.ts';
import { historyPage, type HistoryQuery } from './reading/history-page.ts';
import { historyWords, type HistoryLookup } from './reading/history-words.ts';
import { lookupEncounters, readingEvidence, sentenceFor, type LookupEncounter, type ReadingSense } from './reading/lookup-encounters.ts';
import {
  admittedWithLookups, retiredAdmissionForms, lookupCandidates, lookupKey, lookupOutcomes, lookupRequest, lookupReviews,
  storeLookupReview, type LookupOutcome, type LookupReview,
} from './intake/lookup-admission.ts';
import { discardOldPictures } from './storage/legacy-pictures.ts';
import { correctionForms, correctionPractice, type CorrectionPractice, type PreparedCorrectionRecall } from './practice/noticed-lessons.ts';
import { OfflineCorrectionUnavailable } from './tutor/situations/correction-lesson.ts';
import { citationAnchors, citedSpan, recallsForm, recordNoticedTargets } from './practice/noticed-targets.ts';
import { CHAT_QUIET_MS, chatTurns, nextChatStretch, recordChatNotice, reflectionText } from './tutor/chat-notices.ts';
import { CHAT_NOTICE_SOURCE } from './tutor/situations/chat-notice.ts';
import { noticeSourcesFor, type NoticeRequest } from './tutor/situations/notice.ts';
import { FEEDBACK_PROMPT, type CorrectionCallback, type RecallCallback, type RecallProposal, type RetryJudgment } from './tutor/situations/feedback.ts';
import {
  addJudgment, appendEvent, createRecordTables, events as recordEvents, formsIn, judgedToday, judgments as recordJudgments,
  eventById, hasRecord, recentExternalMoments, recentRefreshSentences, skippedPracticeForms, type RecordedEvent, meta, nextUnjudged, productionKinds, setMeta, targets as recordTargets, targetByForm, upsertTarget, type Target, type NewEvent, type JudgmentRecord, type NoticedCorrection,
} from './storage/record.ts';
import { asPair, contrastEncounter, knowsPair, type ContrastQuiz, type Pair } from './practice/contrast-lessons.ts';
import { choiceForms, contrastHistory, writtenForm, type ComparisonRecall, type Contrasts } from './practice/contrast.ts';
import { targetStates, signalsFrom, type ChoiceJudgment, type Ranked } from './practice/priority.ts';
import {
  AHEAD, DAILY_TARGET_SECONDS, MAX_FAILURES, RECALL_GAP,
  cardsInPracticeDay, closesWork, currentCard, dueAllowed, finishCard, finishesSession, formsFor, freshAllowed,
  needsCard, newSession, noteFailure, openWork, pendingWork, reservationSlots, resume, rollPracticeDay, scheduledOpening, scheduleReserved, settleWrap, stale, wrappingUp,
  type CardKind, type Purpose, type Reservation, type TutorPurpose, type Session, type Stage,
} from './practice/session.ts';

const text = z.string().trim().min(1).max(8000);
const conversationFields = {
  message: z.string().trim().max(8000).default(''),
  attachmentId: attachmentIdSchema.optional(),
};
function hasMessage(a: { message: string; attachmentId?: string }) {
  return Boolean(a.message || a.attachmentId);
}
const source = z.string().max(12000);
const id = z.string().uuid();
type PieceKind = 'annotation' | 'saved' | 'line' | 'observation';
type Board = {
  archivedGroups: string[];
  deletedGroups: string[];
  deletedPieces: { kind: PieceKind; pieceId: string; actionId: string }[];
};
const emptyBoard = (): Board => ({ archivedGroups: [], deletedGroups: [], deletedPieces: [] });

export const actionSchema = z.discriminatedUnion('type', [
  addWordAction, clarifyWordAction, retryWordAction, switchWordSenseAction,
  photoReply, retryPhoto, photoLink, photoSeen,
  z.object({ id, type: z.literal('externalLearningMoment'), ...learningMomentFields }),
  z.object({ id, type: z.literal('retryExternalTriage'), noteId: id }),
  z.object({
    id, type: z.literal('capture'), text: z.string().trim().max(2048).default(''),
    context: z.string().trim().max(2000).optional(),
    attachmentId: attachmentIdSchema.optional(),
    captureKind: captureKindSchema.optional(),
    captureIntent: captureIntentSchema.optional(),
    photoPath: z.enum(['explore', 'later']).optional(),
    focus: captureFocusSchema.optional(),
    question: z.string().trim().min(1).max(2048).optional(),
    response: z.string().trim().min(1).max(2000).optional(),
  }).refine(a => !!(a.text || a.attachmentId), 'Write a note or attach a screenshot.')
    .refine(a => {
      if (a.focus && !a.attachmentId) return false;
      if (a.attachmentId && a.captureKind && !['photo', 'anything'].includes(a.captureKind)) return false;
      if (a.captureKind === 'photo' && !a.attachmentId) return false;
      if (a.photoPath) return a.captureKind === 'photo' && !a.captureIntent && !a.question && !a.response;
      if (a.captureKind === 'word' && (a.text.length > 320 || !/\p{Script=Han}/u.test(a.text))) return false;
      if (a.captureIntent === 'custom' ? !a.question : a.question) return false;
      if (a.response && !['understanding', 'wording', 'tone'].includes(a.captureIntent ?? '')) return false;
      if (a.captureKind === 'phrase') return !!a.captureIntent && !['read', 'sense'].includes(a.captureIntent);
      if (a.captureKind === 'photo') return !!a.captureIntent && !['wording', 'tone'].includes(a.captureIntent);
      return !a.captureIntent;
    }, 'Choose a valid action for this capture.'),
  z.object({
    id,
    type: z.literal('tutor'),
    ...conversationFields,
    surface: text,
    source,
    sourceLabel: text.optional(),
    referenceId: text.optional(),
    practiceSelection: practiceSelection.optional(),
    messageSelection: messageSelection.optional(),
    wordReplyTo: z.object({ intakeId: id, requestId: id }).optional(),
    captureQuestionId: id.optional(),
    expectedLastTurnId: text.nullable().optional(),
  }).refine(hasMessage, 'Write a message or attach an image.'),
  z.object({ id, type: z.literal('chat'), ...conversationFields, source, threadId: text.optional(),
    target: z.literal('thread').optional(), expectedLastTurnId: text.nullable().optional(),
    pasted: z.array(z.tuple([z.int().nonnegative(), z.int().positive()])).optional(),
  }).refine(hasMessage, 'Write a message or attach an image.')
    .refine(a => a.pasted?.every(([start, end], i, ranges) =>
      start >= (ranges[i - 1]?.[1] ?? 0) && start < end && end <= a.message.length) ?? true, 'Invalid paste range.')
    .refine(a => !a.target || (a.threadId !== undefined && a.expectedLastTurnId !== undefined),
      'An independent send needs a conversation and its displayed last turn.'),
  z.object({ id, type: z.literal('reflect'), source, threadId: text.optional() }),
  z.object({
    id,
    type: z.literal('practice'),
    mode: z.literal('Daily mix'),
    continue: z.boolean().optional(),
  }),
  z.object({
    id,
    type: z.literal('newThread'),
    title: z.string().trim().min(1).max(120),
    source: source.optional(),
    quick: z.literal(true).optional(),
  }),
  z.object({
    id, type: z.literal('selectThread'), threadId: text.optional(), messageId: text.optional(),
    quick: z.literal(true).optional(),
  })
    .refine(a => Boolean(a.threadId) !== Boolean(a.messageId), 'Choose a conversation or a message.'),
  z.object({ id, type: z.literal('closeQuickChat'), threadId: text }),
  z.object({
    id, type: z.literal('importReading'), url: z.string().trim().min(1).max(4096),
    acceptPreview: id.optional(), pastedText: z.string().optional(),
  }),
  z.object({
    id, type: z.literal('importPdf'), title: z.string().trim().min(1).max(120),
    fingerprint: z.string().regex(/^[a-f0-9]{64}$/), paragraphs: z.array(z.string()),
  }),
  // Keep the legacy flag in the fingerprint when an older tab retries a bookmark.
  z.object({ id, type: z.literal('readingPosition'), documentId: text, paragraphId: text,
    bookmarkOnly: z.literal(true).optional(), setBookmark: z.literal(true).optional() }),
  z.object({
    id, type: z.literal('captureMessage'), selection: messageSelection,
    note: z.string().trim().min(1).max(1600).optional(),
  }),
  z.object({
    id, type: z.literal('capturePractice'), selection: practiceSelection,
    note: z.string().trim().min(1).max(1600).optional(),
  }),
  z.object({
    id, type: z.literal('captureReading'), anchor: anchorSchema.extend({ surface: z.literal('read') }),
    note: z.string().trim().min(1).max(1600).optional(),
  }),
  z.object({
    id,
    type: z.literal('annotate'),
    documentId: text,
    paragraphId: text,
    quote: source,
    text: z.string().trim().min(1).max(1600),
  }),
  z
    .object({
      id,
      type: z.literal('annotationPost'),
      anchor: anchorSchema.optional(),
      annotationId: text.optional(),
      message: text,
      askTutor: z.boolean(),
    })
    .refine(
      (a) => Boolean(a.anchor) !== Boolean(a.annotationId),
      'Choose a selection or an existing annotation.',
    ),
  z.object({ id, type: z.literal('answer'), translationOpened: z.boolean().optional(), answer: text, cardId: text,
    shownAt: z.iso.datetime().optional(), afterTypoPause: z.literal(true).optional() }),
  z.object({ id, type: z.literal('refreshChoice'), cardId: text, choice: z.enum(['remembered', 'checked', 'refreshed']) }),
  z.object({ id, type: z.literal('reveal'), translationOpened: z.boolean().optional(), cardId: text }),
  z.object({ id, type: z.literal('contrastFeedback'), cardId: text, response: z.enum(['known', 'skip']) }),
  z.object({ id, type: z.literal('skipExercise'), cardId: text }),
  z.object({ id, type: z.literal('skipForToday'), cardId: text, attemptId: text, form: text }),
  z.object({ id, type: z.literal('withdrawAdmission'), cardId: text, form: text.optional() }),
  z.object({ id, type: z.literal('undoAdmissionWithdrawal'), withdrawalId: id }),
  z.object({ id, type: z.literal('next'), cardId: text, checkOutcome: z.enum(['confirmed', 'forgotten']).optional() }),
  z.object({ id, type: z.literal('wrapPractice'), sessionId: text }),
  z.object({ id, type: z.literal('flagExercise'), attemptId: text }),
  z.object({ id, type: z.literal('lessOfThisTopic'), attemptId: text }),
  z.object({ id, type: z.literal('saveReading'), title: text, detail: text, source }),
  z.object({ id, type: z.literal('organizeReadings'), documentIds: z.array(text).nonempty(),
    disposition: z.enum(['visible', 'archived', 'deleted']) }),
  // The browser reports its IANA zone; learning days follow it (src/practice/day.ts).
  z.object({ id, type: z.literal('timeZone'), timeZone: z.string().max(64).refine(validZone, 'Unknown time zone.') }),
]);
type Action = z.infer<typeof actionSchema>;
const quickPracticeTypes = ['reveal', 'next', 'skipExercise', 'skipForToday', 'withdrawAdmission', 'undoAdmissionWithdrawal',
  'contrastFeedback', 'refreshChoice', 'flagExercise', 'wrapPractice'] as const satisfies readonly Action['type'][];
type QuickPracticeAction = Extract<Action, { type: typeof quickPracticeTypes[number] }>;
export function isQuickPracticeAction(action: Action): action is QuickPracticeAction {
  return quickPracticeTypes.some(type => type === action.type);
}
const practiceActions = new Set<Action['type']>(['practice', 'lessOfThisTopic', 'answer', ...quickPracticeTypes]);
type Reference = {
  kind: 'attempt' | 'reflection' | 'reading' | 'annotation';
  id: string;
  quote: string;
  label: string;
  threadId?: string;
};
type Message = {
  role: 'user' | 'assistant';
  text: string;
  source?: string;
  id?: string;
  reference?: Reference;
  sourceLabel?: string;
  kind?: 'observation';
  wordIntakeId?: string;
  wordRequestId?: string;
  /** A status line while an intake is prepared; its outcome replaces it. */
  lookingInto?: string;
  attachmentId?: string;
  focus?: CaptureFocus;
  /** Clarifications that have no event still need a date in Home History. */
  at?: string;
  /** Older clients can submit Stash without choosing a capture kind. */
  fromStash?: true;
  captureKind?: HomeCapture['captureKind'];
  captureIntent?: HomeCapture['captureIntent'];
  captureOriginId?: string;
  captureQuestionId?: string;
  captureResolved?: boolean;
};
type Thread = {
  id: string; title: string; source?: string; quickChatAt?: string; hiddenFromBar?: true;
  turns: (Message & { id: string })[];
};
type Reflection = {
  id: string;
  threadId: string;
  overview: string;
  takeaways: { annotationId: string; messageId: string; quote: string; text: string }[];
  end: number;
};
/** flagged: when the learner marked the exercise as bad; it then counts for nothing. */
type Attempt = {
  /** Identifies this showing even when another session reuses the card ID. */
  practiceVisitId?: string;
  id: string; card: QueuedCard; answer: string; result: Result; flagged?: string;
  /** Local attempt evidence only. Keep out of events and all tutor inputs. */
  translationOpened?: boolean;
  /** Only set when continuing after a meaning check. Older checks have no reported outcome. */
  checkOutcome?: Extract<Action, { type: 'next' }>['checkOutcome'];
  topicPreference?: TopicPreference;
  gradeSource?: 'rule' | 'tutor' | 'rule_fallback';
  tutorVerdict?: 'valid_alternative' | 'ambiguous_cue' | 'miss';
  /** Older journals committed the rule miss before requesting feedback. */
  pendingFeedback?: { sessionId?: string; onRetry: boolean };
};
// The persisted pendingRecall slot also holds unlisted sentence revisions while the tutor grades them.
type PendingTextAnswer = Pick<Attempt, 'id' | 'card' | 'answer' | 'translationOpened'> & {
  at: string;
  grader?: { pid: number; until: number };
  /** Grade a submission from a retired deck without scheduling work in a new one. */
  priorSessionId?: string;
};
type SkipItem = { form: string; attemptId: string };
type Activity = { id: string; at: string; text: string; source: string; reference?: Reference };
// Historical responses retain the original copy and optional encounter.
type Reminder = { pieceId: string; form: string; meaning: string; context?: string };

// rationale is the tutor's reason for choosing this exercise. It stays with the
// card and is never treated as evidence about the learner.
// targets are the forms the journal asked this card to practice, when it asked for any.
// purpose is why the journal asked for it; queued and catalogue cards have none.
// stage distinguishes vocabulary recalls from the one recall after a comparison.
// A lesson card (kind lesson, purpose teach) carries only teaching: the beat sequence
// that introduces a never-studied target; it asks nothing, and the word's recall comes
// on a later card. introduction appears only on cards in older history: the removed
// Build vocabulary mode taught from material on the exercise card itself.
export type QueuedCard = Omit<Card, 'kind'> & {
  writing?: CardWriting;
  curation?: { decision: string; forms: string[] };
  /** Older cards can have planning notes in source. */
  sourceIsEncounter?: true;
  everydayQuestion?: true;
  readingOrigin?: { form: string; documentId: string };
  externalNoteId?: string;
  correction?: NoticedCorrection;
  correctionRecall?: PreparedCorrectionRecall & { writing?: CardWriting };
  contrastPair?: Pair;
  contrastQuiz?: ContrastQuiz & { writing?: CardWriting };
  contrastDismissed?: true;
  /** The choice that earned this scheduled recall. */
  comparisonEvent?: string;
  refresher?: { note: string; callback: string };
  refreshChoice?: Extract<Action, { type: 'refreshChoice' }>['choice'];
  followUp?: QueuedCard;
  secondFollowUp?: QueuedCard;
  /** A miss can owe both the same exercise and a correction on a different expression. */
  retry?: QueuedCard;
  /** Stable exercise identity across retries. */
  retryOf?: string;
  /** Alternatives accepted in this cloze can include synonyms local to its sentence. */
  wordVariant?: true;
  attemptId?: string;
  /** Feedback can point to a closer another card has already opened. */
  sharedWork?: SkipItem[];
  /** Known spellings of the expression across two cues that share this reservation. */
  reinforcedForms?: string[];
  /** A lesson or refresh that also serves as reinforcement for a later answer. */
  reinforcedFor?: (SkipItem & { forms: string[] })[];
  skippedLessonForms?: string[];
  followUpTo?: string;
  refreshPinyin?: string;
  sourceAnswerId?: string;
  refreshSource?: Ranked['refresh'];
  savedWordId?: string;
  savedSenseId?: string;
  readingSense?: ReadingSense;
  title?: string; introduction?: string; teaching?: Beat[]; rationale?: string;
  targets?: string[]; purpose?: Purpose; stage?: Stage;
} & (
  | { kind: Card['kind'] | 'lesson' | 'refresh'; reminder?: never; readCheck?: never }
  | { kind: 'revision'; instruction: string; reminder?: never; readCheck?: never }
  | { kind: 'reminder'; reminder: Reminder; readCheck?: never }
  | { kind: 'read'; readCheck: ReadCheck; readRevealed?: true; reminder?: never }
);
/** What an action records beside the journal: events, and rule judgments made on the spot. */
/** admitted: forms admitted as targets to teach, with the reason (src/intake/admission.ts). */
export type PracticeInputs = {
  target: (form: string) => Target | undefined;
  corrections: () => CorrectionPractice;
  retiredChoice: (card: QueuedCard) => boolean;
  states: () => Map<string, Ranked>;
  admitted: () => Map<string, string>;
  retiredForms: () => Set<string>;
  learnerWithdrawals: () => ReadonlyMap<string, string>;
  retiredContrastCue: (answer: string, prompt: string) => boolean;
  lookupOutcomes: () => LookupOutcome[];
  supportsReadCheck: (s: State, check: ReadCheck) => boolean;
  coolingReadForms: (now: Date, zone: string) => Set<string>;
  catalogReading: (form: string) => string | undefined;
  teachingEncounter: (id: number) => string | undefined;
  event: (id: string) => RecordedEvent | undefined;
  refreshSentences: (form: string) => string[];
  skippedForms: () => Set<string>;
  exerciseSkips: () => ReturnType<typeof exerciseSkipHistory>;
};
export type TutorDelivery = {
  request: Extract<Action, { type: 'tutor' }>;
  source: string;
  reference?: Reference;
  reply: string;
  action: TutorAction;
};
type Outbox = PracticeInputs & {
  sensesFor: ReturnType<ReaderCatalogStore['snapshot']>['sensesFor'];
  switchedForm?: string;
  resolveSelection: (selection: PracticeSelection) => { place: PracticePlace; card: QueuedCard; attemptId?: string };
  tutorDelivery?: TutorDelivery;
  practiceRequest?: PracticeRequest;
  lookupPractice: NonNullable<TurnContext['lookupPractice']>;
  readingHistory: (documentId: string) => State['tutor'];
  readAttachment: (id: string) => Promise<Buffer>;
  attemptChanges: StorageSnapshot['changes'];
  observations: Message[];
  recentExternalMoments: (since: string, until: string) => RecordedEvent[];
  events: NewEvent[];
  judgments: JudgmentRecord[];
  currentPracticeInputs: () => PracticeInputs;
  judge: (eventId: string, input: AdmissionInput) => Promise<JudgmentRecord>;
};
type Item = SavedWordItem & {
  practice?: PracticePlace;
  message?: MessagePlace;
  triage?: NoteTriage; reference?: Reference;
  attachmentId?: string; focus?: CaptureFocus; photo?: PhotoSession;
};
/** landed: whether an open answer landed as an apt reply, judged by the feedback; not shown as a grade. */
type RevealHook = { status: 'pending' | 'failed' } | { status: 'ready'; text: string };
type Result =
  | { correct: boolean | null; feedback: string; landed?: boolean; retryReleased?: true; outcome?: undefined; hook?: undefined }
  | { correct: false; feedback: string; outcome: 'revealed'; hook: RevealHook; landed?: undefined };
type TopicPreference = { description: string; at: string };
// cards holds the whole session in order; index is the card in front of the learner.
type Practice = { started?: boolean; mode: string; cards: QueuedCard[]; index: number; result: Result | null;
  topicPreferences?: TopicPreference[];
  pendingRecall?: PendingTextAnswer; session?: Session; wordLapses?: WordLapse[] };
export type State = {
  board: Board;
  wordIntakes: WordIntake[];
  tutor: Message[];
  activeThreadId: string;
  threads: Thread[];
  reflections: Reflection[];
  annotationThreads: AnnotationThread[];
  activity: Activity[];
  reading: ReadingState;
  saved: Item[];
  // Earlier versions copied the tutor's practice rationales here and fed them
  // back as learner evidence. Existing entries are retained but no longer read.
  learning?: { text: string; source: string }[];
  attempts: Attempt[];
  pending: QueuedCard[];
  practice: Practice;
  practiceTime: PracticeCredit[];
  notice: string;
  settings: { timeZone?: string };
};
export const initial = (): State => ({
  board: emptyBoard(),
  wordIntakes: [],
  tutor: [],
  activeThreadId: 'first',
  threads: [{ id: 'first', title: 'Conversation', turns: [] }],
  reflections: [],
  annotationThreads: [],
  activity: [],
  reading: initialReading(),
  saved: [],
  attempts: [],
  pending: [],
  practice: { mode: 'Daily mix', cards: [], index: 0, result: null },
  practiceTime: [],
  notice: '',
  settings: {},
});
/** Model reads of the learner's language per learner day. */
const NOTICE_DAILY_LIMIT = 150;
export const live = !!process.env.OPENAI_API_KEY && process.env.JOURNAL_DEMO !== '1';
type Backend = {
  compare?: Compare;
  recallShadow?: RecallShadowProvider;
  importReading?: (url: URL) => ReturnType<typeof importArticle>;
  tutor: typeof tutorTurn;
  friend: typeof friendTurn;
  mode: 'live' | 'demo';
};
// JOURNAL_DEMO_DELAY_MS makes each offline tutor turn take about as long as a
// live one, to watch background preparation in the browser.
const demoDelay = Number(process.env.JOURNAL_DEMO_DELAY_MS) || 0;
const slow = <T>(value: T) => (demoDelay ? new Promise<T>((r) => setTimeout(() => r(value), demoDelay)) : Promise.resolve(value));
export const engine: Backend = live
  ? { tutor: tutorTurn, friend: friendTurn, mode: 'live' }
  : {
      tutor: async (ctx, onText) => {
        const turn = demoTutor(ctx);
        if (!onText || !turn.reply) return slow(turn);
        const chars = Array.from(turn.reply);
        const split = Math.ceil(chars.length / 2);
        onText(chars.slice(0, split).join(''));
        await slow(undefined);
        if (split < chars.length) onText(chars.slice(split).join(''));
        return turn;
      },
      friend: async (ctx, onText) => {
        const reply = await slow(demoFriend(ctx));
        onText?.(reply);
        return reply;
      },
      mode: 'demo',
    };

type ReadingFor = (form: string) => string | undefined;

function availableUndo(session: Session | undefined, withdrawals: () => ReadonlyMap<string, string>) {
  const undo = session?.undoRemoval;
  return undo && withdrawals().get(undo.form) === undo.withdrawalId ? undo : null;
}

function lessonTargetRanges(text: string, form: string) {
  const anchors = citationAnchors(form);
  if (!anchors) return refreshTargetRanges(text, form);
  const ranges = [];
  let offset = 0;
  while (anchors.length && offset < text.length) {
    // Find a complete construction, then work backwards from its end. In
    // “把门关上，别把这件事看得太绝对” the second 把 belongs to the pattern.
    for (const anchor of anchors) {
      const start = text.indexOf(anchor, offset);
      if (start < 0) return ranges;
      offset = start + anchor.length;
    }
    const match = [];
    let before = offset;
    for (const anchor of anchors.toReversed()) {
      const start = text.lastIndexOf(anchor, before - anchor.length);
      match.push({ start, end: start + anchor.length });
      before = start;
    }
    ranges.push(...match.reverse());
  }
  return ranges;
}

// Derive marks at display time so saved lessons use the same positions as new ones.
function teachingView(card: QueuedCard) {
  if (card.kind !== 'lesson') return card.teaching;
  return card.teaching?.map((beat, i) => {
    // Earlier corrections put the contrast directly after the corrected sentence.
    if (card.correction && beat.id !== 'the-change') return beat;
    const corrected = beat.parts.find(part => part.kind === 'chinese');
    const parts = beat.parts.map(part => {
      if (part.kind !== 'chinese' || (card.correction && part !== corrected)) return part;
      return { ...part, targetRanges: lessonTargetRanges(part.text, card.contrastPair?.[i] ?? card.answer) };
    });
    return { ...beat, parts };
  });
}

function practiceCardView(s: State, readingFor?: (form: string, targeted: boolean) => string | undefined) {
  function answerReading(card: QueuedCard, answered: boolean) {
    if (card.kind === 'lesson' || card.kind === 'open' || card.kind === 'revision' || card.kind === 'read') return;
    if (card.kind === 'refresh' && card.refreshChoice !== 'refreshed') return;
    if ((card.kind === 'recall' || card.kind === 'choice') && !answered) return;
    const form = card.reminder?.form ?? card.answer;
    if (!/\p{Script=Han}/u.test(form)) return;
    // Use the encounter's sense for refresh pairs and for reminders of a particular save.
    const savedId = card.reminder?.pieceId ?? card.savedWordId;
    const saved = savedId ? s.saved.find(item => item.id === savedId && item.title === form) : undefined;
    const opener = card.followUpTo && !card.refreshPinyin
      ? s.practice.cards.find(c => c.id === card.followUpTo && c.answer === form) : undefined;
    const note = (card.refresher ?? opener?.refresher)?.note;
    const encounterReading = card.refreshPinyin || (note && refreshNote(form, note)?.pinyin);
    const targeted = !card.followUpTo && (!!card.reminder || !!card.targets?.includes(form));
    const pinyin = encounterReading || saved?.word?.pinyin?.trim() || readingFor?.(form, targeted);
    if (pinyin) return { form, pinyin };
  }
  function externalNoteId(card: QueuedCard) {
    if (card.externalNoteId) return card.externalNoteId;
    const eventId = card.correction?.eventId ?? card.refreshSource?.eventId;
    if (eventId && s.saved.some(note => note.id === eventId && note.triage)) return eventId;
  }
  function publicCard({ writing, ...card }: QueuedCard): QueuedCard {
    for (const slot of reservationSlots) {
      if (card[slot]) card[slot] = publicCard(card[slot]);
    }
    if (card.correctionRecall) {
      const { writing, ...recall } = card.correctionRecall;
      card.correctionRecall = recall;
    }
    if (card.contrastQuiz) {
      const { writing, ...quiz } = card.contrastQuiz;
      card.contrastQuiz = quiz;
    }
    return card;
  }
  function publicAttempt({ pendingFeedback, ...attempt }: Attempt) {
    return { ...attempt, ...(openWritingEnabled && attempt.card.kind === 'open' && { canDownplayTopic: true }),
      ...(pendingFeedback && { pendingFeedback: true }),
      card: { ...publicCard(attempt.card), ...refreshView(attempt.card),
        externalNoteId: externalNoteId(attempt.card), answerReading: answerReading(attempt.card, true) } };
  }
  return { answerReading, externalNoteId, publicAttempt };
}

function publicPractice(s: State, attempts: Attempt[],
  withdrawals: () => ReadonlyMap<string, string>, cards = practiceCardView(s),
  availability?: () => Availability) {
  const now = new Date();
  const zone = learnerZone(s.settings);
  const today = practiceDay(now, zone);
  // Earlier UTC dates cannot overlap today's waking day in any learner zone.
  const earliest = addDays(today, -1);
  const spentSeconds = s.practiceTime.reduce((sum, credit) =>
    credit.at >= earliest && practiceDay(credit.at, zone) === today ? sum + credit.seconds : sum, 0);
  const p = s.practice,
    putAway = stale(p, now, zone),
    session = putAway ? undefined : p.session,
    ended = !!session?.ended,
    current = session ? currentCard(p) : putAway ? undefined : p.cards[p.index],
    // A generating session with nothing in front of the learner is waiting for its next card.
    waiting = !!session && !ended && !session.stopped && !current;
  const skipItems = current ? skippableWork(p, current).map(({ form, attemptId }) => ({ form, attemptId })) : [];
  const forms = current && !p.pendingRecall ? removalForms(current, p.result ? skipItems : []) : [];
  return {
    attempts: attempts.map(cards.publicAttempt),
    notice: s.notice,
    practice: {
      mode: p.mode,
      daily: { targetSeconds: DAILY_TARGET_SECONDS, spentSeconds },
      ...(p.pendingRecall && { pendingRecall: { id: p.pendingRecall.id, answer: p.pendingRecall.answer } }),
      skipItems,
      // A single control can identify its target by the current card alone.
      removalForms: !p.result && forms.length === 1 ? [null] : forms,
      undoRemoval: availableUndo(session, withdrawals),
      card: current
        ? {
            id: current.id,
            kind: current.kind,
            ...(current.contrastPair && !p.result && { canDismissContrast: true }),
            externalNoteId: cards.externalNoteId(current),
            ...(current.readingOrigin && { readingOrigin: current.readingOrigin }),
            ...(current.format && { format: current.format }),
            ...(current.kind === 'revision' && { instruction: current.instruction }),
            ...cueContext(current),
            choices: current.choices,
            purpose: current.purpose,
            teaching: teachingView(current),
            ...(current.kind === 'recall' && { shownAt: session?.shownAt }),
            answerReading: cards.answerReading(current, !!p.result),
            lookupParts: practiceLookupParts(current, !!p.result),
            ...(current.kind === 'reminder' ? { reminder: current.reminder } : {}),
            ...(current.kind === 'read' && {
              readCheck: { form: current.readCheck.form, context: current.readCheck.context,
                ...(current.readCheck.contextStart !== undefined && { contextStart: current.readCheck.contextStart }),
                ...(current.readRevealed && { meaning: current.readCheck.meaning, pinyin: current.readCheck.pinyin }) },
              readRevealed: current.readRevealed,
            }),
            ...refreshView(current),
          }
        : null,
      result: p.result && {
        ...p.result,
        ...(p.result.correct && skipItems.some(item => lapseFor(p, item)?.remaining === 1) && { oneCorrectLeft: true }),
      },
      done: ended || (!!p.started && !putAway && !current && !waiting),
      session: session
        ? {
            id: session.id,
            ...(!ended && !current && session.stopped === 'exhausted' &&
              { availability: availability?.() }),
            wrappingUp: wrappingUp(p),
            spentMinutes: Math.round(session.spent / 60),
            finished: p.index,
            exercises: p.cards.slice(0, p.index).filter((c) => c.kind !== 'lesson' && c.kind !== 'refresh').length,
            ready: Math.max(0, p.cards.length - p.index - (current ? 1 : 0)),
            ended,
            waiting,
            stopped: ended && p.index < p.cards.length ? null : session.stopped ?? null,
            // Whether finishing the current card ends the session.
            last: !!current && finishesSession(p),
          }
        : null,
    },
  };
}
function publicState<V extends ReturnType<typeof publicPractice>>(db: Store, s: State, mode: Backend['mode'], practice: V,
  historyLookup?: HistoryLookup) {
  return { ...journalView(db, s, mode, practice), pending: pendingCards(s), activity: s.activity, saved: s.saved,
    historyWords: historyWords(s, repository.lookupSource(db), historyLookup) };
}

function journalView<V extends ReturnType<typeof publicPractice>>(db: Store, s: State, mode: Backend['mode'], practice: V) {
  const hiddenNotes = new Set(s.board.deletedPieces.filter(p => p.kind === 'annotation').map(p => p.pieceId));
  const deleted = new Set(s.board.deletedGroups);
  const annotationThreads = s.annotationThreads.filter(t => !hiddenNotes.has(t.id) &&
    !(t.anchor.surface === 'chat' && deleted.has('chat:' + t.anchor.ownerId)));
  const events = messageEvents(db);
  const threads = s.threads.filter(t => !deleted.has('chat:' + t.id));
  return {
    mode,
    ...exchangeHistory(s, events),
    readingQuestions: readingQuestions(s.tutor, annotationThreads, events),
    board: s.board,
    wordIntakes: s.wordIntakes,
    tutor: s.tutor,
    activeThreadId: s.activeThreadId,
    threads: threads.map(({ id, title, source, turns }) => ({ id, title, source, hasTurns: turns.length > 0 })),
    quickChats: threads.filter((t): t is Thread & { quickChatAt: string } => !!t.quickChatAt && !t.hiddenFromBar).reverse()
      .sort((a, b) => b.quickChatAt.localeCompare(a.quickChatAt)).map(threadSummary),
    chat: activeThread(s).turns,
    reflections: s.reflections.map(r => ({ ...r, takeaways: r.takeaways.filter(t => !hiddenNotes.has(t.annotationId)) })),
    reading: {
      bookmarkedAt: s.reading.bookmarkedAt,
      positions: s.reading.positions,
      finished: s.reading.finished,
      recentIds: recentReadingIds(s.reading),
      annotations: readingNotes(annotationThreads),
      documents: documentsFor(s.reading).map(doc => ({
        ...readingSummary(doc, s.reading),
        ...legacyImportWarning(doc),
      })),
    },
    annotationThreads,
    settings: s.settings,
    ...practice,
  };
}

function deletedPiece(board: Board, kind: PieceKind, id: string) {
  return board.deletedPieces.some(p => p.kind === kind && p.pieceId === id);
}

// Saving a previously deleted piece is a new choice. Delayed saves compare
// the deletion with the original action that requested the save.
function showSaved(board: Board, ids: string[], canRestore: (actionId: string) => boolean = () => true) {
  board.deletedPieces = board.deletedPieces.filter(p => p.kind !== 'saved' || !ids.includes(p.pieceId) || !canRestore(p.actionId));
}

function organizeReadings(s: State, { documentIds, disposition }: Extract<Action, { type: 'organizeReadings' }>) {
  const available = new Set(documentsFor(s.reading).map(d => d.id));
  const archived = new Set(s.board.archivedGroups);
  const deleted = new Set(s.board.deletedGroups);
  for (const id of documentIds) {
    if (!available.has(id)) throw new JournalConflict('This board item is unavailable.');
    const key = 'read:' + id;
    if (deleted.has(key) && disposition !== 'deleted') throw new JournalConflict('This board item has been deleted.');
    if (disposition === 'archived') archived.add(key);
    else archived.delete(key);
    if (disposition === 'deleted') deleted.add(key);
  }
  s.board.archivedGroups = [...archived];
  s.board.deletedGroups = [...deleted];
}

// Only a fresh import can reopen a deletion. Old action receipts and stale
// Restore buttons must not undo a later decision on another device.
function reopenImport(board: Board, documentId: string) {
  const key = 'read:' + documentId;
  if (!board.archivedGroups.includes(key) && !board.deletedGroups.includes(key)) return false;
  board.archivedGroups = board.archivedGroups.filter(k => k !== key);
  board.deletedGroups = board.deletedGroups.filter(k => k !== key);
  return true;
}

function selectedThread(s: State, { messageId, threadId }: Extract<Action, { type: 'selectThread' }>) {
  const selected = messageId
    ? s.threads.find(thread => thread.turns.some(turn => turn.id === messageId))
    : s.threads.find(thread => thread.id === threadId);
  if (!selected || s.board.deletedGroups.includes('chat:' + selected.id) ||
      (messageId && deletedPiece(s.board, 'line', messageId)))
    throw new JournalConflict(messageId ? 'This message could not be found.' : 'This chat is unavailable.');
  return selected;
}

function activeThread(s: State): Thread {
  const thread = s.threads.find((t) => t.id === s.activeThreadId);
  if (!thread) throw new Error('Missing active conversation');
  return thread;
}
/**
 * Asks the tutor in one situation and validates the result, whichever backend
 * produced it, before the journal applies anything.
 */
async function consult<K extends SituationName>(
  backend: Backend,
  name: K,
  ctx: TurnContext,
  onReplyText?: (text: string) => void,
): Promise<SituationOutput<K>> {
  return validateTurn(name, await backend.tutor(ctx, onReplyText), ctx);
}

// Keep the receipt outside the model output, including when a rejected draft
// is sent back for repair. Each call owns its time even in a multi-call lesson.
async function consultWriter<K extends keyof typeof preparationSteps | 'feedback' | 'wordVariant'>(
  backend: Backend, name: K, ctx: TurnContext, capture?: (draft: unknown) => void,
) {
  const writerVersion = situationPrompt(name, ctx);
  const result = await backend.tutor(ctx).catch(error => {
    if (error instanceof RejectedDraft) capture?.(error.draft);
    throw error;
  });
  const writing = { writerVersion, writtenAt: new Date().toISOString() };
  capture?.(result);
  try {
    return { output: validateTurn(name, result, ctx), writing };
  } catch (error) {
    if (!capture || !(error instanceof Error) || error.constructor !== Error) throw error;
    throw new RejectedDraft(error.message, result);
  }
}

/** Run the same standalone situation for fresh intakes and operator reruns. */
export async function judgeAdmission(request: AdmissionRequest, backend: Backend = engine): Promise<AdmissionBody> {
  const ctx: TurnContext = {
    trigger: 'admit', admission: request, message: request.sent, source: request.context ?? '', surface: 'Admission',
    tutorHistory: [], chatHistory: [], saved: [],
  };
  try {
    return { explicit: request.explicit, request, decisions: await consult(backend, 'admit', ctx) };
  } catch (error) {
    const failed = error instanceof Error && error.message ? error.message : 'Admission judgment failed';
    return { explicit: request.explicit, request, decisions: [], failed };
  }
}
function logActivity(s: State, text: string, source: string, reference?: Reference) {
  s.activity.push({ id: randomUUID(), at: new Date().toISOString(), text, source, reference });
}
function pendingCards(s: State) {
  return s.pending.map(card => ({ title: card.title ?? (cardEncounter(card) || card.prompt), ...cueContext(card) }));
}
function taskContext(trigger: TurnContext['trigger'], surface: string, message = '', source = ''): TurnContext {
  return { trigger, surface, message, source, tutorHistory: [], chatHistory: [], saved: [] };
}
function context(
  s: State,
  trigger: TurnContext['trigger'],
  message: string,
  surface: string,
  src: string,
  chat = activeThread(s),
): TurnContext {
  return {
    trigger,
    message,
    surface,
    source: src,
    ...conversationContext(s, chat),
    recentReadings: trigger === 'ask' ? recentReadingSources(s.reading, src) : undefined,
    annotations: s.annotationThreads.flatMap((t) => {
      const { title } = resolveAnchor(s, t.anchor);
      return t.messages.map((m) => ({ role: m.role, text: m.text, source: title, quote: t.anchor.quote }));
    }),
  };
}
function appendSaved(s: State, item: Item) {
  s.saved.push(item);
  logActivity(s, 'Saved ' + item.kind.toLowerCase() + ' · ' + item.title, item.reference?.label ?? item.source, item.reference);
}
/** A stash records a deliberate save on the event that asked the tutor to keep it. */
async function applyAction(
  s: State, response: { action: TutorAction | null; reply: string }, ctx: TurnContext,
  outbox: Outbox, eventId: string, reference?: Reference, canRestore?: (deletionId: string) => boolean,
) {
  const a = response.action;
  if (!a) return;
  if (a.kind !== 'practice') {
    const kind = a.kind === 'stash' ? 'Word' : 'Note';
    const previous = s.saved.find(item => item.kind === kind && item.title === a.title &&
      item.detail === a.detail && item.source === ctx.source);
    if (previous) showSaved(s.board, [previous.id], canRestore);
    else appendSaved(s, { id: randomUUID(), savedAt: new Date().toISOString(), kind,
      title: a.title, detail: a.detail, source: ctx.source, reference });
    if (a.kind === 'stash') {
      outbox.judgments.push(await outbox.judge(eventId, {
        forms: [{ form: a.title, gloss: a.detail, pinyin: '', example: '' }],
        explicit: true, sent: ctx.message, context: ctx.source, replies: [], explanation: response.reply,
      }));
    }
    return;
  }
  // A pending delivery recorded before requests existed can lack forms.
  outbox.practiceRequest = { eventId, title: a.title, detail: a.detail, forms: a.forms ?? [], encounter: ctx.source };
  logActivity(s, 'Requested practice · ' + a.title, ctx.source, reference);
}
function fromEncounter(source = '') {
  return { source, sourceIsEncounter: true as const };
}

function cardEncounter(card: QueuedCard) {
  return card.sourceIsEncounter ? card.source : '';
}

// The action has already passed its situation's validator.
function exerciseCard(a: ExerciseAction | null, encounter: string): QueuedCard | undefined {
  if (!a) return;
  return { ...a.exercise, id: randomUUID(), title: a.title, rationale: a.detail, ...fromEncounter(encounter) };
}
/** What a card on a target needs to know about it. */
type TargetInfo = Pick<Ranked['target'], 'form' | 'gloss' | 'pinyin' | 'senseId'>;
/** key is the session identity. Only encounter can become card text. */
type PracticeSource = {
  replaceReservation?: string;
  replacement?: { followUpTo: string; sourceAnswerId?: string; retryOf?: string };
  passage?: boolean; savedExpression?: { form: string; documentId?: string };
  key: string; encounter?: string; externalNoteId?: string; difficulty?: string; purpose: TutorPurpose;
  contrastLesson?: Omit<NonNullable<TurnContext['contrastLesson']>, 'previousPrompts'>;
  target?: TargetInfo; correction?: NoticedCorrection; readingSense?: ReadingSense; contrast?: boolean; openForms?: string[];
  stage?: Stage; comparisonRecall?: ComparisonRecall; taughtWith?: string[]; refresh?: ReturnType<typeof refreshMaterial>;
} | { key: string; purpose: 'read'; readCheck: ReadCheck; stage?: never };
/** A review can commit while a lesson or follow-up is being generated. */
function retiredSource(pick: PracticeSource | undefined, retired: ReadonlySet<string>) {
  if (!pick || !retired.size) return false;
  if (pick.purpose === 'read') return retired.has(pick.readCheck.form);
  if (pick.correction) return correctionForms(pick.correction).some(form => retired.has(form));
  if (pick.openForms?.some(form => retired.has(form))) return true;
  return !!pick.target && retired.has(pick.target.form);
}
const describeTarget = (t: TargetInfo) =>
  'Target: ' + t.form + (t.pinyin ? ' (' + t.pinyin + ')' : '') + (t.gloss ? ' · ' + t.gloss : '');
/** Older catalogue choices can ask for a gloss or a whole caption. */
function exerciseForm(card: QueuedCard): string {
  return card.targets?.[0] ?? card.expression ?? catalogue.find(c => c.expression && c.prompt === card.prompt)?.expression ?? card.answer;
}
/** The word(s) this card asks the learner to study. A gloss, an illustrative
 * sentence and the sample reply to an open question are not word targets. */
export function removablePracticeForms(card: QueuedCard): string[] {
  if (card.contrastPair) return card.contrastPair;
  if (card.curation?.forms.length && (card.curation.forms.length > 1 || card.kind === 'open')) {
    const forms = new Set(card.curation.forms);
    if (card.kind === 'choice' && choiceForms(exerciseForm(card), card.answer, card.choices).length)
      for (const choice of card.choices) forms.add(choice.trim());
    if (card.correction) for (const form of correctionForms(card.correction)) forms.add(form);
    return [...forms];
  }
  if (card.kind === 'reminder') return [card.reminder.form];
  if (card.kind === 'read') return [card.readCheck.form];
  if (card.kind === 'lesson' && card.correction) return correctionForms(card.correction);
  if (card.kind === 'revision') return [];
  if (card.kind === 'open') return (card.targets ?? []).filter(form => form !== card.answer);
  const target = exerciseForm(card).trim();
  const targets = card.targets?.length ? card.targets : [target];
  if (card.kind === 'choice' && choiceForms(target, card.answer, card.choices).length) {
    // Use the displayed order and the original spellings, including a reversed comparison.
    return [...new Set([...card.choices.map(form => form.trim()), ...targets])];
  }
  if (card.targets?.length || card.expression) return [...new Set(targets)];
  return targets.filter(form => /\p{Script=Han}/u.test(form));
}
type Retirement = Pick<PracticeInputs, 'retiredForms' | 'retiredContrastCue'>;
function retiredKind(card: QueuedCard) {
  return card.kind === 'reminder' || !openWritingEnabled && card.kind === 'open';
}
function retiredCard(card: QueuedCard, inputs: Retirement): boolean {
  if (retiredKind(card)) return true;
  const retired = inputs.retiredForms();
  if (!retired.size) return false;
  if (card.curation?.forms.some(form => retired.has(form)) || removablePracticeForms(card).some(form => retired.has(form))) return true;
  if (card.kind === 'open' || card.kind === 'revision') return false;
  if (card.kind === 'recall' && card.retryOf && inputs.retiredContrastCue(card.answer, card.prompt)) return true;
  // A prepared recall can carry a filled-in answer and the group that introduced it.
  return retired.has(card.answer) || retired.has(writtenForm(card.answer)) ||
    !!(card.correction && correctionForms(card.correction).some(form => retired.has(form))) ||
    !!(card.correctionRecall && retired.has(card.correctionRecall.answer));
}
function expressionForms(card: QueuedCard): string[] {
  if (card.contrastPair) return card.contrastDismissed ? [] : card.contrastPair.map(normalized);
  if (card.kind === 'reminder') return removablePracticeForms(card).map(normalized);
  if (card.kind === 'choice' || card.kind === 'recall')
    return [...new Set([exerciseForm(card), card.answer, ...(card.wordVariant ? [] : card.accepted ?? []), ...(card.targets ?? []),
      ...(card.reinforcedForms ?? [])].map(normalized))];
  if (card.kind === 'lesson' && card.correction) return [card.correction.form, ...card.correction.relatedForms].map(normalized);
  return card.targets?.map(normalized) ?? [];
}
// A choice can practise both sides of a contrast. An open reply's sample
// answer and a sentence revision's listed fixes are never expressions to rest.
function practiceForms(card: QueuedCard) {
  return [...new Set([...removablePracticeForms(card), ...(card.curation?.forms ?? []),
    ...(card.correction ? correctionForms(card.correction) : []), ...(card.readingOrigin ? [card.readingOrigin.form] : [])])];
}

function restsToday(card: QueuedCard, forms: ReadonlySet<string>) {
  return forms.size > 0 && (matchesForms(card, forms) || practiceForms(card).some(f => forms.has(normalized(f))));
}

const matchesForms = (card: QueuedCard, forms: ReadonlySet<string>) => expressionForms(card).some(form => forms.has(form));
/** Explicit targets in play, including the obligations opened by feedback. */
const cardForms = (card: QueuedCard) => card.kind === 'reminder' ? removablePracticeForms(card)
  : [...(card.targets ?? []), ...(card.kind === 'lesson' ? card.correction?.relatedForms ?? [] : []), ...reservationSlots.flatMap(slot => card[slot]?.targets ?? [])];
function formsInDeck(s: State) {
  return new Set([...s.pending, ...cardsInPracticeDay(s.practice)].filter(c => !c.contrastDismissed)
    .flatMap(c => [...cardForms(c).map(normalized), ...(c.curation?.forms ?? []).map(normalized), ...expressionForms(c)]));
}
function blockedByCorrection(card: QueuedCard, progress: CorrectionPractice): boolean {
  if (!progress.heldForms.size && !card.correction) return false;
  if (card.kind === 'lesson' && card.correction) return !progress.introductions.has(card.correction.form) && (!card.curation || progress.heldForms.has(card.correction.form));
  if (card.followUpTo && progress.waiting.some(w => w.card.followUpTo === card.followUpTo &&
      w.card.kind === card.kind && (card.correction || card.contrastPair))) return false;
  const forms = expressionForms(card);
  for (const held of progress.heldForms) {
    if (forms.includes(normalized(held))) return true;
    // Untargeted cues and feedback can use a filled-in pattern as their answer.
    if (/[.…]/u.test(held) && forms.some(f => citedSpan(f, held))) return true;
  }
  return false;
}

function sourceIntake(s: State, saved: Item) {
  return s.wordIntakes.find(intake => intake.savedIds?.includes(saved.id) && intake.context?.trim());
}

/** Where the learner met a saved word, in their own context: the passage around it, or what they wrote when saving it. */
function encounterOf(s: State, saved: Item | undefined, event?: PracticeInputs['event'], forCard: 'tutor' | 'read' = 'tutor'): string | undefined {
  if (!saved) return;
  const thread = saved.reference?.kind === 'annotation' && s.annotationThreads.find((t) => t.id === saved.reference!.id);
  if (thread) {
    try {
      const { title, blocks } = resolveAnchor(s, thread.anchor);
      if (forCard === 'read') return blocks.map(b => b.text).join('\n');
      const notes = thread.messages.filter((m) => m.role === 'user' && !/^\s*save\s*$/i.test(m.text)).map((m) => 'Learner’s note: ' + m.text);
      const passage = blocks.map((b) => (b.role ? (b.role === 'user' ? 'Learner: ' : 'Conversation partner: ') : '') + b.text).join('\n');
      return [title, passage.slice(0, 900), ...notes].join('\n');
    } catch {
      return;
    }
  }
  // These source strings are tutor inputs encoded as JSON. The reference keeps the human-facing quotation.
  if (saved.reference?.kind === 'attempt' || saved.reference?.kind === 'reflection')
    return saved.reference.quote;
  if (forCard === 'read' && saved.reference?.kind === 'reading') {
    const [docId, paragraphId] = saved.reference.id.split('/');
    const doc = documentsFor(s.reading).find(d => d.id === docId);
    return doc?.paragraphs.find(p => p.id === paragraphId)?.text ?? saved.reference.quote;
  }
  const intake = sourceIntake(s, saved);
  if (intake?.externalNoteId && !saved.reference) return event?.(intake.externalNoteId)?.text;
  if (forCard === 'read' && intake) {
    // Home combines the source and the learner's command for intake. Show the original source when available.
    const original = s.tutor.find(m => m.id === intake.id && m.role === 'user')?.source;
    if (original) return original;
  }
  if (intake?.context) return intake.context.trim();
  return saved.source && saved.source !== saved.title ? saved.source : undefined;
}
/** What teaching knows about a target: its reading and gloss, where the learner met it, and the example saved with it. */
export function teachTarget(s: State, target: TargetInfo, saved?: Item, event?: PracticeInputs['event']): TeachTarget {
  const encounter = encounterOf(s, saved, event);
  return {
    form: target.form,
    pinyin: target.pinyin ?? saved?.word?.pinyin ?? null,
    gloss: target.gloss ?? saved?.word?.meaning ?? null,
    ...(encounter ? { encounter } : {}),
    ...(saved?.word?.example ? { savedExample: { text: saved.word.example, translation: saved.word.translation } } : {}),
  };
}
const recordedText = (value: unknown) => typeof value === 'string' ? value : undefined;

function lessonPiece(s: State, form: string, savedWordId: string | undefined, taughtAt: string | null) {
  if (savedWordId) return s.saved.find(item => item.id === savedWordId && item.title === form);
  // Before lessons recorded the piece ID, a single existing save was unambiguous.
  const matches = s.saved.filter(item => item.kind === 'Word' && item.title === form &&
    taughtAt && item.savedAt && item.savedAt <= taughtAt);
  return matches.length === 1 ? matches[0] : undefined;
}

/** A saved word carries the reading selection or the intake that led to it. */
function savedRefreshSource(s: State, saved: Item, event: PracticeInputs['event']) {
  const intake = s.wordIntakes.find(w => w.savedIds?.includes(saved.id));
  if (intake?.externalNoteId && !saved.reference) {
    const capture = event(intake.externalNoteId);
    return { label: 'External tutor · ChatGPT', quote: capture?.text, context: recordedText(capture?.context.tutorSaid), saved };
  }
  return {
    label: saved.reference?.label ?? (intake ? 'Your word intake' : 'Saved in your journal'),
    quote: saved.reference?.quote || intake?.context || intake?.text || saved.source,
    context: encounterOf(s, saved, event),
    saved,
  };
}

/** Ground the displayed callback and the generation input in recorded material. */
function refreshEncounter(s: State, form: string, event: RecordedEvent, lookup: PracticeInputs['event'], evidence?: string) {
  const excerpt = evidence || event.text;
  const tutorSaid = recordedText(event.context.tutorSaid);
  const saved = typeof event.context.savedWordId === 'string'
    ? s.saved.find(w => w.id === event.context.savedWordId)
    : undefined;
  let source: { label: string; quote?: string; context?: string; saved?: Item };
  switch (event.kind) {
    case 'externalLearningMoment':
      source = { label: 'External tutor · ChatGPT', quote: excerpt, context: tutorSaid };
      break;
    case 'chat':
    case 'reflect': {
      const lines = event.text.split('\n');
      const quote = lines.find(line => evidence && line.includes(evidence))
        ?? lines.find(line => line.includes(form)) ?? excerpt;
      const topic = s.threads.find(t => t.id === event.ref)?.title ?? recordedText(event.context.topic) ?? 'Conversation';
      source = { label: 'Your chat · ' + topic, quote, context: tutorSaid };
      break;
    }
    case 'annotation': {
      const thread = s.annotationThreads.find(t => t.id === event.ref);
      const anchor = thread?.anchor;
      const owner = anchor?.surface === 'read'
        ? documentsFor(s.reading).find(doc => doc.id === anchor.ownerId)
        : s.threads.find(t => t.id === anchor?.ownerId);
      source = {
        label: owner?.title ?? 'Your margin note',
        quote: anchor?.quote || recordedText(event.context.respondingTo) || excerpt,
        context: excerpt,
      };
      break;
    }
    case 'ask': {
      const message = s.tutor.find(m => m.id === event.id);
      const reference = message?.reference;
      source = {
        label: reference?.label ?? message?.sourceLabel ?? 'Your tutor conversation',
        quote: reference?.quote || excerpt,
        context: [excerpt, recordedText(event.context.respondingTo), tutorSaid].filter(Boolean).join('\n'),
      };
      break;
    }
    case 'lesson': {
      const readingSense = event.context.readingSense as ReadingSense | undefined;
      if (readingSense) {
        const labels = { practice: 'Your earlier practice', chat: 'Your conversation', tutor: 'Your tutor conversation' };
        const label = readingSense.source ? labels[readingSense.source.kind] : 'Your reading';
        source = { label, quote: readingSense.sentence };
        break;
      }
      const sentences = Array.isArray(event.context.sentences)
        ? event.context.sentences.filter((sentence): sentence is string => typeof sentence === 'string')
        : [];
      const original = lessonPiece(s, form, recordedText(event.context.savedWordId), event.at);
      const example = sentences.find(sentence => sentence.includes(form)) ?? sentences[0];
      source = original ? savedRefreshSource(s, original, lookup) : { label: 'Your lesson', quote: example };
      break;
    }
    case 'answer': {
      const prompt = recordedText(event.context.prompt);
      source = event.context.kind !== 'open' && saved
        ? savedRefreshSource(s, saved, lookup)
        : { label: 'Your earlier practice', quote: event.context.kind === 'open' ? excerpt : prompt };
      const explanation = recordedText(event.context.explanation);
      // Older typed misses kept the completed feedback only on the attempt.
      const feedback = tutorSaid ?? (event.context.kind === 'recall' && event.context.outcome !== 'revealed'
        ? s.attempts.find(a => a.id === event.id)?.result.feedback : undefined);
      source.context = [source.context, prompt, explanation, feedback].filter(Boolean).join('\n');
      break;
    }
    default:
      return;
  }
  const quote = source.quote?.trim().replace(/\s+/g, ' ');
  if (!quote) return;
  const clipped = quote.length > 96 ? quote.slice(0, 95) + '…' : quote;
  const callback = source.label + ' · “' + clipped + '”';
  const encounter = [...new Set([source.label, source.quote, source.context?.slice(0, 900)].filter(Boolean))].join('\n');
  return { callback, encounter, saved: source.saved };
}

function refreshMaterial(s: State, inputs: PracticeInputs, form: string, refresh: NonNullable<Ranked['refresh']>) {
  const event = inputs.event(refresh.eventId);
  if (!event) throw new Error('Missing source event for a refresh candidate');
  const prior = event.kind === 'answer' ? event.context.refreshSource as Ranked['refresh'] : undefined;
  const previousEvent = prior && inputs.event(prior.eventId);
  const basis = previousEvent && prior ? prior : refresh;
  const encounterEvent = previousEvent ?? event;
  const origin = refreshEncounter(s, form, encounterEvent, inputs.event, basis.evidence);
  return { basis, encounterEvent, origin };
}

function refreshRequest(inputs: PracticeInputs, target: TargetInfo, material: ReturnType<typeof refreshMaterial>,
  previousPrompts: string[], taughtWith: string[] = [], sense?: ReadingSense): NonNullable<TurnContext['refresh']> {
  const { basis, encounterEvent, origin } = material;
  if (!origin) throw new Error('Missing encounter for refresh');
  // The recorded sense takes precedence over the first entry for this spelling.
  const word = origin.saved?.word;
  return {
    form: target.form,
    gloss: basis.gloss ?? word?.meaning ?? (encounterEvent.kind === 'lesson' ? target.gloss : null),
    pinyin: sense?.pinyin ?? word?.pinyin ?? null,
    ...(word?.example ? { savedExample: { text: word.example, translation: word.translation } } : {}),
    encounter: origin.encounter,
    previousPrompts: [...previousPrompts, ...inputs.refreshSentences(target.form)], taughtWith,
  };
}

/** Generate first recalls after their gap, or immediately for completed lessons during wrap-up. */
function sessionRecalls(p: Practice, sparse = false): PracticeSource[] {
  const wrapping = wrappingUp(p);
  const open = openWork(p);
  return pendingWork(p.cards).filter(hasExpression)
    .filter(w => wrapping ? open.some(o => o.opener === w.opener) : sparse || w.ready)
    .filter(w => w.reservation ? exerciseError(reservedCard(w)!) : w.opener.kind === 'lesson')
    .map(({ opener, form, reservation }): PracticeSource => {
      if (reservation) {
        const prior = opener[reservation]!;
        return { key: 'replace:' + prior.id, replaceReservation: prior.id,
          purpose: opener.kind === 'lesson' ? 'settle' : 'review', stage: prior.stage,
          target: { form, gloss: opener.kind === 'lesson' ? opener.explanation : null, pinyin: prior.readingSense?.pinyin ?? null },
          readingSense: prior.readingSense, encounter: cardEncounter(prior), taughtWith: taughtSentences(opener.teaching ?? []) };
      }
      const target = { form, gloss: opener.explanation || null, pinyin: opener.readingSense?.pinyin ?? null, senseId: opener.savedSenseId };
      return { readingSense: opener.readingSense, key: describeTarget(target),
        encounter: opener.sourceIsEncounter ? opener.source : undefined,
        purpose: 'settle', stage: 'first', target, taughtWith: taughtSentences(opener.teaching ?? []) };
    });
}
// The form follows the purpose (formsFor): an expression being settled, reviewed or
// repaired is tested by typed recall; a choice only for a contrast the learner has
// demonstrably confused. A material slot can also invite open writing. A new
// word is taught on a lesson card, which asks for no exercise.
const purposeMessages: Record<Exclude<TutorPurpose, 'teach'>, string> = {
  requested: openWritingEnabled
    ? 'Write one exercise for the practice the learner asked for. Preserve their intended sense and task.'
    : 'Practise the particular language in the request through typed recall or choice. Preserve the intended sense. Return no exercise if neither fits.',
  settle:
    'The learner was taught the target expression and is settling it. Use a fresh situation for typed recall of this expression or one part of a pattern that spans clauses. Move beyond the examples used to teach it. The learner sees only the exercise, so never call it “the target”.',
  review:
    'A review of the target expression, which the learner has met before. Offer a typed recall exercise on this expression or one part of a pattern that spans clauses. The learner sees only the exercise, so never call it “the target”.',
  weakness:
    'The learner reached for or misused the target expression in their own Chinese. Test it with typed recall. Evoke what they were trying to say and make sure the learner has to supply the part they missed. The learner sees only the exercise, so never call it “the target”.',
  material:
    'Offer an open writing task on the supplied teaching intention. Use an everyday question when the tutor chose that opening. Give the learner a clear reason to speak.',
};
const contrastMessage =
  ' The learner has missed this expression more than once, or slipped on it in their own Chinese and has since had a recall. When the evidence shows exactly which forms they confused, as when they wrote one look-alike for another, a choice among those forms now fits: it shows whether they can tell them apart. When it shows no such confusion, use recall again.';
/** What the generator is asked for, given the card's purpose and the forms it may take. */
export function purposeMessage(purpose: TutorPurpose, forms: CardKind[]): string {
  if (purpose === 'teach') throw new Error('A new word is taught on a lesson card, not asked as an exercise');
  return purposeMessages[purpose] + (purpose !== 'requested' && forms.includes('choice') ? contrastMessage : '');
}
/** The Chinese sentences a teaching sequence showed, so a recall can move to a fresh situation. */
const taughtSentences = (beats: Beat[]) =>
  beats.flatMap((b) => b.parts.filter((p) => p.kind === 'chinese').map((p) => p.text));
function recentPracticePrompts(s: State): string[] {
  return [...new Set([
    ...s.attempts.filter(a => a.card.kind !== 'reminder' && a.card.kind !== 'read' && a.card.kind !== 'refresh').slice(-24).flatMap(a => cueParts(a.card)),
    ...cardsInPracticeDay(s.practice).filter(c => c.kind !== 'reminder' && c.kind !== 'read').flatMap(c => {
      const reserved = [...reservationSlots.map(slot => c[slot]), c.correctionRecall, c.contrastQuiz];
      return [...cueParts(c), ...reserved.flatMap(next => next ? cueParts(next) : [])];
    }),
    ...(s.practice.wordLapses ?? []).flatMap(lapse => lapse.variants.flatMap(cueParts)),
    ...s.pending.flatMap(cueParts),
  ])];
}
const RECENT_OPEN_PROMPTS = 6;
const RECENT_TOPIC_PREFERENCES = 3;

type OpenWriting = NonNullable<TurnContext['openWriting']>;
function openWritingContext(s: State, key: string, readingRole?: OpenWriting['readingRole']): OpenWriting {
  const prompts = [
    ...s.attempts.filter(a => a.card.kind === 'open').slice(-RECENT_OPEN_PROMPTS).map(a => a.card.prompt),
    ...s.practice.cards.slice(s.practice.index).filter(c => c.kind === 'open').map(c => c.prompt),
  ];
  return {
    material: !key ? 'none' : s.practice.session?.uses[key] ? 'revisited' : 'fresh',
    readingRole,
    recentPrompts: [...new Set(prompts)].slice(-RECENT_OPEN_PROMPTS),
    preferences: (s.practice.topicPreferences ?? []).map(({ description, at }) => ({
      description, daysAgo: Math.max(0, Math.floor((Date.now() - Date.parse(at)) / 86_400_000)),
    })),
  };
}

// A schema failure elsewhere in the response must not lose a readable kind.
const attemptedExercise = z.object({
  action: z.object({ exercise: z.object({ kind: z.enum(['choice', 'recall', 'open']) }) }),
});

/**
 * One model call for one card. Null when the tutor offered nothing new. Reads s, never writes it.
 * A new word gets a lesson card: teaching beats and nothing to answer.
 */
async function generateCard(s: State, pick: PracticeSource, backend: Backend, inputs: PracticeInputs,
  preparation?: Preparation): Promise<QueuedCard | null> {
  const plan = preparation?.plan;
  const writer = plan && { focus: plan.group.focus, earlierTeaching: selectedTeaching(plan)?.excerpt };
  // A pre-pause request can be waiting for a second draft. Its open
  // format and rejected prompt are no longer instructions for this writer.
  const prior = preparation?.rejection;
  const writingDraft = prior && (prior.kind === 'open' ||
    attemptedExercise.safeParse(prior.rejectedDraft).data?.action.exercise.kind === 'open');
  const rejection = !openWritingEnabled && writingDraft ? undefined : prior;
  async function render<K extends keyof typeof preparationSteps>(name: K, ctx: TurnContext) {
    if (!preparation) return consultWriter(backend, name, ctx);
    const { acceptedLesson } = preparation;
    const step = acceptedLesson ? 'firstRecall' : preparationSteps[name];
    if (rejection?.step === step) {
      const { reason, rejectedDraft } = rejection;
      ctx.preparationRetry = { step, reason, ...(rejectedDraft !== undefined && { rejectedDraft }) };
    }
    const attempt: WriterAttempt = { step, acceptedLesson };
    preparation.attempt = attempt;
    // Capture before validation or conversion can trim or discard fields.
    function capture(draft: unknown) {
      if (draft && typeof draft === 'object' && Object.values(draft).every(v => v == null || v === '' || v === false)) return;
      attempt.rejectedDraft = draft;
      const kind = ctx.exerciseForms && attemptedExercise.safeParse(draft).data?.action.exercise.kind;
      if (kind && ctx.exerciseForms?.includes(kind)) attempt.kind = kind;
    }
    return consultWriter(backend, name, ctx, capture);
  }

  if (pick.purpose === 'read') {
    const { readCheck } = pick;
    return { id: randomUUID(), kind: 'read', purpose: 'read', prompt: readCheck.form, targets: [readCheck.form],
      choices: [...readResponses.keys()], ...fromEncounter(readCheck.context), readCheck, answer: '', explanation: '' };
  }
  const mode = s.practice.mode;
  const sense = pick.readingSense;
  const target = pick.target;
  const savedWord = target && !sense ? s.saved.find(item => item.kind === 'Word' &&
    item.title === target.form && (target.senseId ? item.dictionary?.senseId === target.senseId :
      !item.dictionary || item.word?.meaning === target.gloss && (!target.pinyin || item.word?.pinyin === target.pinyin))) : undefined;
  const wordNoteId = savedWord && !savedWord.reference ? sourceIntake(s, savedWord)?.externalNoteId : undefined;
  const previousPrompts = [...recentPracticePrompts(s), ...[...inputs.exerciseSkips().prompts].slice(-24)];
  if (pick.comparisonRecall) {
    for (const prompt of pick.comparisonRecall.prompts) if (!previousPrompts.includes(prompt)) previousPrompts.push(prompt);
  }
  if (pick.contrastLesson) {
    const ctx = taskContext('contrastLesson', mode);
    ctx.contrastLesson = { ...pick.contrastLesson, previousPrompts };
    const { output: { beats, quiz }, writing } = await render('contrastLesson', ctx);
    const id = randomUUID();
    const { forms, encounter } = pick.contrastLesson;
    const shared = { writing, contrastPair: forms, ...fromEncounter(encounter) };
    if (pick.replacement) return { ...shared, ...quiz, ...pick.replacement, id, kind: 'choice', choices: forms };
    return {
      ...shared, id, kind: 'lesson', purpose: 'teach', prompt: forms.join(' / '), answer: '', explanation: '',
      choices: [], teaching: beats,
      contrastQuiz: { ...shared, ...quiz, id: randomUUID(), followUpTo: id, kind: 'choice', choices: forms },
    };
  }
  if (pick.correction) {
    const correction = pick.correction;
    const ctx = taskContext('correctionLesson', mode);
    ctx.writer = writer;
    const { form, relatedForms, line, flawedForm, reach, note } = correction;
    ctx.correctionLesson = { form, relatedForms, line, ...(reach !== undefined ? { reach } : { flawedForm }), note, previousPrompts };
    let pair: { output: SituationOutput<'correctionLesson'>; writing: CardWriting };
    try {
      pair = await render('correctionLesson', ctx);
    } catch (error) {
      if (!preparation && error instanceof OfflineCorrectionUnavailable) return null;
      throw error;
    }
    const { output: { beats, recall }, writing } = pair;
    const id = randomUUID();
    if (pick.replacement) return { ...recall, ...pick.replacement, id, writing, kind: 'recall', purpose: 'weakness',
      correction, targets: [form], choices: [], ...fromEncounter(line) };
    return {
      id, writing, correction, targets: [form], choices: [], ...fromEncounter(line), kind: 'lesson', purpose: 'teach', prompt: correction.form, answer: correction.form,
      explanation: '', teaching: beats, correctionRecall: { ...recall, writing, id: randomUUID() },
    };
  }
  if (pick.purpose === 'teach') {
    if (!target) throw new Error('A lesson needs a target');
    const ctx = taskContext('teach', mode);
    ctx.writer = writer;
    ctx.teach = sense ? { form: target.form, encounter: sense.sentence, gloss: sense.gloss, pinyin: sense.pinyin }
      : teachTarget(s, target, savedWord, inputs.event);
    if (pick.encounter) ctx.teach.encounter ??= pick.encounter;
    const { output: { beats }, writing } = await render('teach', ctx);
    return {
      id: randomUUID(), writing, kind: 'lesson', title: target.form, prompt: target.form, choices: [], answer: target.form,
      explanation: target.gloss ?? '', ...fromEncounter(ctx.teach.encounter), teaching: beats, targets: [target.form], purpose: 'teach',
      ...(sense ? { readingSense: sense } : {}),
      ...(savedWord ? { savedWordId: savedWord.id, savedSenseId: savedWord.dictionary?.senseId ?? undefined, externalNoteId: wordNoteId } : {}),
    };
  }
  if (pick.refresh && target) {
    const { basis, origin } = pick.refresh;
    if (origin) {
      const ctx = taskContext('refresh', mode);
      ctx.writer = writer;
      ctx.refresh = refreshRequest(inputs, target, pick.refresh, previousPrompts, pick.taughtWith, sense);
      if (backend.mode === 'live' || demoRefresh(ctx.refresh)) {
        const { output: { refresh }, writing } = await render('refresh', ctx);
        const id = randomUUID();
        const common = {
          writing, purpose: pick.purpose, stage: pick.stage, targets: [target.form], ...fromEncounter(origin.encounter),
          choices: [], answer: target.form, refreshSource: basis,
          ...(sense && { readingSense: sense }), ...(origin.saved && { savedWordId: origin.saved.id,
            savedSenseId: origin.saved.dictionary?.senseId ?? undefined, externalNoteId: sourceIntake(s, origin.saved)?.externalNoteId }),
        };
        return {
          ...common, id, kind: 'refresh', prompt: refresh.sentence, explanation: '',
          refresher: { note: refresh.note, callback: origin.callback },
          followUp: { ...common, id: randomUUID(), followUpTo: id, kind: 'recall', ...refresh.recall,
            refreshPinyin: refreshNote(target.form, refresh.note)?.pinyin },
        };
      }
    }
    if (preparation) throw new Error('No supported refresh source or renderer');
    return null;
  }
  let forms = formsFor(pick.purpose, pick.contrast);
  // Some direct plans allow either recall or choice. Repair the attempted
  // exercise in its original form, within the plan's current permissions.
  if (!forms.length) throw new Error('No exercise form available for ' + pick.purpose);
  if (rejection?.kind) {
    if (!forms.includes(rejection.kind)) throw new Error('The attempted exercise form is no longer eligible');
    forms = [rejection.kind];
  }
  const message = pick.comparisonRecall
    ? 'The learner recognized this expression among choices. Ask for it from memory in a fresh situation. Use a Mandarin sentence with one ____ for the expression, a short English hint and a full translation, even for a standalone word.'
    : pick.savedExpression
    ? (pick.savedExpression.documentId ? '' : 'The learner selected the expression on a practice card. The encounter is the displayed card text. ') +
      'Invite open writing on the supplied teaching intention. Give a concrete reason to use the expression and a natural example in the reference answer. Accept other natural ways to express the same idea.'
    : pick.externalNoteId
    ? 'Invite open writing about the broader difficulty in this exchange. Give the learner a clear reason to speak.'
    : purposeMessage(pick.purpose, forms);
  const encounter = pick.encounter ?? sense?.sentence ?? encounterOf(s, savedWord, inputs.event) ?? '';
  const ctx = taskContext('practice', mode, message, encounter);
  ctx.writer = writer;
  if (plan && requested(plan)) {
    ctx.learnerRequests = plan.members.flatMap(c => c.request
      ? [{ title: c.request.title, detail: c.request.detail, message: c.request.message }] : []);
  }
  if (plan?.forms.length && plan.group.objectives.includes('contrast')) ctx.compareForms = plan.forms;
  if (pick.taughtWith?.length) ctx.taughtWith = pick.taughtWith;
  ctx.difficulty = pick.difficulty;
  ctx.exerciseForms = forms;
  if (pick.purpose === 'material') ctx.openWriting = openWritingContext(s, pick.key,
    pick.savedExpression ? 'savedExpression' : pick.passage ? 'passage' : undefined);
  if (forms.includes('choice') && target && pick.openForms?.length)
    ctx.choiceContrast = { target: target.form, confusedForms: pick.openForms };
  if (savedWord?.word) ctx.practiceWord = { title: savedWord.title, ...savedWord.word };
  else if (target) ctx.practiceWord = { title: target.form, pinyin: target.pinyin ?? '', meaning: target.gloss ?? '', example: '', translation: '' };
  else if (pick.savedExpression) ctx.practiceWord = { title: pick.savedExpression.form, pinyin: '', meaning: '', example: '', translation: '' };
  ctx.previousPrompts = previousPrompts;
  const { output: response, writing } = await render('practiceGen', ctx);
  const card = exerciseCard(response.action, encounter);
  // Curated preparations can ask for a fresh prompt. Other callers skip repeats.
  if (!card) return null;
  if (pick.comparisonRecall) {
    if (card.kind !== 'recall' || !card.hint)
      throw new RejectedDraft('Use a new Mandarin sentence with one blank, an English hint and a translation');
    card.comparisonEvent = pick.comparisonRecall.eventId;
  }
  if (repeatsCard(card, previousPrompts)) {
    if (preparation) throw new RejectedDraft('The exercise repeated a previous prompt');
    return null;
  }
  // A writing selection cannot authorize an independent lexical drill.
  if (pick.purpose === 'material' && card.kind !== 'open') return null;
  card.writing = writing;
  card.purpose = pick.purpose;
  if (pick.replacement) Object.assign(card, pick.replacement);
  if (response.everydayQuestion) {
    card.everydayQuestion = true;
    card.source = '';
  } else if (pick.externalNoteId || wordNoteId) card.externalNoteId = pick.externalNoteId ?? wordNoteId;
  if (pick.savedExpression?.documentId)
    card.readingOrigin = { form: pick.savedExpression.form, documentId: pick.savedExpression.documentId };
  if (pick.stage) card.stage = pick.stage;
  if (target) card.targets = [target.form];
  if (sense) card.readingSense = sense;
  if (savedWord?.word) {
    card.savedWordId = savedWord.id;
    if (savedWord.dictionary?.senseId) card.savedSenseId = savedWord.dictionary.senseId;
  }
  return card;
}

function writingMaterial(plan: Selection) {
  if (plan.forms.length <= 1 && plan.group.objectives.includes('production')) {
    for (const member of plan.members) {
      const reading = member.readingSaves?.find(save => save.source)?.source;
      const sentence = reading?.sentence ?? member.practiceSaves?.[0]?.sentence ?? member.messageSaves?.[0]?.sentence;
      if (!sentence) continue;
      const [form] = member.forms;
      if (!form || member.forms.length !== 1) throw new Error('Expected one expression for a saved selection');
      return { source: sentence, savedExpression: { form, documentId: reading?.documentId } };
    }
  }
  return plan.members.find(c => c.material)?.material;
}

function selectedTeaching(plan: Selection) {
  return plan.members.flatMap(c => c.teaching ?? []).find(t => t.id === plan.group.taughtAt);
}

// Turn the selected objective into one supported generator request. There is
// deliberately no substitution of a word refresh when a distinction is hard.
function introduction(plan: Plan, s: State, inputs: PracticeInputs): PracticeSource | string {
  const { members, forms, group } = plan;
  if (requested(plan) && forms.some(f => inputs.retiredForms().has(f))) return 'Excluded form';
  const source = supportedIntroduction(plan, s, inputs);
  const planned = typeof source !== 'string' && 'wait' in source ? source.wait : source;
  if (!requested(plan)) return planned;
  if (typeof planned !== 'string') {
    if (group.introduction !== 'direct' || planned.purpose === 'read') {
      if (openWritingEnabled) return planned;
    } else if ('target' in planned && planned.target && forms.length === 1) return planned;
  }
  // Direct practice can use the learner's aim even without a vocabulary target.
  const encounters = members.flatMap(m => m.request?.encounter ? [m.request.encounter] : []);
  return { key: plan.id, purpose: 'requested', encounter: [...new Set(encounters)].join('\n') || undefined };
}

// A string means there is no supported source for this introduction.
// Timing alone can block preparation without changing the decision.
function supportedIntroduction(plan: Selection, s: State, inputs: PracticeInputs): PracticeSource | string | { wait: string } {
  const { members, forms, group } = plan;
  const { objectives, focus } = group;
  const target = members.find(c => c.target)?.target;
  const form = target?.form ?? forms[0];
  const row = target ? inputs.states().get(form) : undefined;
  const correction = row && inputs.corrections().introductions.get(form);
  if (!requested(plan) && group.introduction !== 'lesson' && forms.some(f => {
    const pending = inputs.corrections().introductions.get(f);
    return pending && inputs.event(pending.eventId)?.kind === 'chat';
  })) return 'Teach the noticed point first';
  const taught = selectedTeaching(plan);
  const contrast = objectives.includes('contrast');
  const refinement = objectives.includes('refinement');
  const grouped = forms.length > 1;
  const original = (taught && inputs.teachingEncounter(taught.id)) ?? members.find(c => c.observation)?.observation?.line;
  if (!requested(plan) && (contrast || group.introduction === 'contrastLesson') &&
      knowsPair(inputs.corrections().knownContrasts, forms)) return 'Learner already knows this contrast';
  if (group.introduction === 'contrastLesson') {
    const pair = asPair(group.pair);
    if (!pair || !contrast || objectives.length !== 1 || requested(plan))
      return 'A contrast lesson needs exactly two expressions and one discretionary contrast';
    if (pair.some(f => inputs.retiredForms().has(f) || inputs.target(f)?.hosted?.dismissed))
      return 'Excluded contrast expression';
    const events = plan.events.flatMap(id => inputs.event(id) ?? [])
      .filter(e => members.some(c => c.events.includes(e.seq)));
    const evidence = contrastEncounter(pair, members, events);
    if (!evidence) return 'Neither expression was looked up, saved, written or asked about in this group';
    return { key: pair.join(' / '), purpose: 'teach', contrastLesson: { ...evidence, focus } };
  }
  const lookup = members.find(c => c.forms.includes(form) && c.lookups?.length)?.lookups?.[0];
  if (group.introduction === 'lesson') {
    if (correction) return { key: correction.line, purpose: 'teach', correction };
    if (refinement && form && row) {
      // Older observations can lack the newer structured correction. Require
      // attributable learner wording before giving the correction generator a line.
      for (const id of plan.events) {
        const event = inputs.event(id);
        if (!event || !(event.kind === 'chat' || event.kind === 'answer' && event.context.kind === 'open')) continue;
        const span = citedSpan(event.text, form);
        if (span) return { key: event.text, purpose: 'teach', correction: {
          eventId: id, form, relatedForms: forms.filter(f => f !== form), line: event.text, flawedForm: span, note: '',
        } };
      }
    }
    if (contrast || refinement || grouped || !row || !row.fresh || !objectives.includes('production'))
      return 'No matching correction or admitted first vocabulary lesson';
    return { key: describeTarget(row.target), encounter: original ?? lookup?.sentence, purpose: 'teach', target: row.target, readingSense: row.readingSense };
  }
  if (group.introduction === 'refresh') {
    const basis = row?.refresh ?? row?.refreshWhenDue;
    if (!row || !basis || contrast || refinement || grouped || !objectives.includes('production'))
      return 'No grounded lexical unfamiliarity for this refresh';
    const refresh = refreshMaterial(s, inputs, form, basis);
    if (!refresh.origin && !requested(plan)) return 'No recorded encounter for this refresh';
    if (!row.refresh) return { wait: 'Refresh outside its due window' };
    return { key: describeTarget(row.target), purpose: row.purpose, stage: row.stage, target: row.target,
      readingSense: row.readingSense, refresh, taughtWith: row.taughtWith };
  }
  if (group.introduction !== 'direct') return 'No standalone renderer or grader for ' + group.introduction;
  if (objectives.length === 1 && objectives[0] === 'recognition') {
    const check = members.find(c => c.readCheck)?.readCheck;
    if (!check && !grouped && members.some(c => c.readCheckCooling)) return { wait: 'Recognition check is cooling down' };
    if (!check || grouped) return 'No eligible recognition check for this sense';
    return { key: check.form, purpose: 'read', readCheck: check };
  }
  if (scheduledTarget(plan)?.stage === 'comparison') {
    if (!row?.comparisonRecall) return 'Comparison recall no longer due';
    return { key: describeTarget(row.target), purpose: 'settle', stage: 'comparison', target: row.target,
      comparisonRecall: row.comparisonRecall, readingSense: row.readingSense, encounter: target?.correction?.line };
  }
  if (grouped && !contrast) return 'One typed answer cannot demonstrate this group of objectives';
  if (row && (row.target.origin !== 'saved' && row.target.origin !== 'lookup' || row.life || row.pressing || inputs.admitted().has(form))) {
    if (row.life && !row.stage || row.stage === 'first') return { wait: 'Recall outside its due window or already owed' };
    const openForms = row.contrasts?.filter(c => c.state === 'open' &&
      (requested(plan) || !knowsPair(inputs.corrections().knownContrasts, [form, c.confusedForm]))).map(c => c.confusedForm);
    return { key: describeTarget(row.target), encounter: row.readingSense?.sentence ?? original ?? lookup?.sentence ?? target?.correction?.line,
      purpose: row.purpose === 'teach' ? 'review' : row.purpose, target: row.target, readingSense: row.readingSense,
      stage: row.stage, taughtWith: row.taughtWith, contrast: row.contrast && openForms?.length !== 0, openForms };
  }
  if (contrast) return 'A direct contrast needs an eligible practice target in the group';
  if (!openWritingEnabled) return 'No supported production target';
  // A saved expression can support writing before it enters the vocabulary lifecycle.
  const material = writingMaterial(plan);
  if (!material) return 'No supported production target or writing source';
  if ('savedExpression' in material)
    return { purpose: 'material', savedExpression: material.savedExpression,
      key: material.source, encounter: material.source };
  if (refinement || forms.length) return 'No supported production target or writing source';
  // External material also carries a private triage review. Use the original capture.
  const external = material.externalNoteId && inputs.event(material.externalNoteId);
  if (material.externalNoteId && !external) return 'Missing external encounter';
  return { purpose: 'material', passage: material.reading, externalNoteId: material.externalNoteId,
    key: material.source, encounter: external ? external.text : material.source,
    difficulty: external ? recordedText(external.context.difficulty) : undefined };
}

async function preparePlan(preparation: Preparation, state: State, backend: Backend, inputs: PracticeInputs) {
  try {
    return await renderPlan(preparation, state, backend, inputs);
  } catch (error) {
    if (error instanceof RejectedDraft) return contentGap(error.message);
    throw error;
  }
}

async function renderPlan(preparation: Preparation, state: State, backend: Backend, inputs: PracticeInputs) {
  const { plan, rejection } = preparation;
  const source = introduction(plan, state, inputs);
  if (typeof source === 'string') return finalGap(source);
  const kept = rejection?.step === 'firstRecall' ? rejection.acceptedLesson : undefined;
  if (rejection?.step === 'firstRecall' && !kept) throw new Error('Missing accepted lesson for first recall retry');
  if (kept && (source.purpose !== 'teach' || source.target?.form !== kept.answer || source.correction))
    return finalGap('Lesson target changed before recall retry');
  const card = kept ?? await generateCard(state, source, backend, inputs, preparation);
  if (!card) return contentGap('No usable exercise from the selected renderer');
  if (card.kind === 'lesson' && !card.correction && !card.contrastPair) {
    if (source.purpose !== 'teach' || !source.target) throw new Error('Missing lesson target');
    preparation.acceptedLesson = card;
    const recall = await generateCard(state, {
      purpose: 'settle', target: source.target, key: source.key, encounter: card.source,
      stage: 'first', taughtWith: taughtSentences(card.teaching ?? []), readingSense: source.readingSense,
    }, backend, inputs, preparation);
    if (!recall || recall.kind !== 'recall' || !recallsForm(recall.prompt, recall.answer, card.answer))
      return contentGap('No matching fresh first recall for the lesson');
    card.followUp = { ...recall, followUpTo: card.id };
  }
  if ('savedExpression' in source && source.savedExpression &&
      (card.kind !== 'open' || !citedSpan(card.answer, source.savedExpression.form)))
    return contentGap('Writing task lost the selected expression in context');
  if (card.everydayQuestion && source.key) return contentGap('The exercise left the chosen material');
  return { card };
}

function planChecks(inputs: PracticeInputs, state: State) {
  return {
    invalid: (plan: Plan, card: QueuedCard) => planGap(plan, card, inputs, state),
    hold: (plan: Plan, card: QueuedCard) => planHold(plan, card, inputs, state),
  };
}

function planGap(plan: Plan, card: QueuedCard, inputs: PracticeInputs, state: State): Gap | undefined {
  if (!openWritingEnabled && card.kind === 'open') return finalGap('Open writing paused');
  if (inputs.exerciseSkips().ids.has(card.id)) return finalGap('Exercise already skipped');
  if (['choice', 'recall', 'open', 'refresh'].includes(card.kind) && inputs.exerciseSkips().prompts.has(card.prompt))
    return contentGap('The exercise repeated a skipped prompt');
  const retired = inputs.retiredForms();
  if (plan.forms.some(f => retired.has(f)) || retiredCard(card, inputs) || inputs.retiredChoice(card) ||
      card.followUp && retiredCard(card.followUp, inputs)) return finalGap('Excluded form or retired contrast');
  if (card.kind === 'lesson' && !card.correction && !card.contrastPair) {
    const row = inputs.states().get(card.answer);
    const stash = row?.target.hosted;
    if (row?.life) return finalGap('Vocabulary lesson already taught');
    if (!row || !(inputs.admitted().has(card.answer) || stash?.inStash && stash.mode === 'unstudied') ||
        !supportedQueuedSense(card, inputs)) return finalGap('Lesson grant or sense changed');
  }
  if (scheduledOpening(card) && card.stage !== 'comparison' && !requested(plan) && card.targets?.some(f => inputs.states().get(f)?.stage !== card.stage))
    return finalGap('Scheduled recall no longer due');
  if (card.purpose === 'settle' && card.targets?.some(f => inputs.states().get(f)?.life?.state === 'checked'))
    return finalGap('Scheduled check-up completed');
  if (card.kind === 'read' && !inputs.supportsReadCheck(state, card.readCheck))
    return finalGap('Recognition check lost its supporting sense');
  if (card.kind === 'recall' && card.targets && !card.targets.some(form => recallsForm(card.prompt, card.answer, form)))
    return contentGap('The cue tests a different expression');
  if (card.purpose === 'requested' && card.kind === 'recall' && plan.forms.length &&
      !plan.forms.some(form => [card.answer, ...card.accepted ?? []].some(answer => recallsForm(card.prompt, answer, form))))
    return contentGap('The recall lost the requested expression or pattern');
  if (plan.group.objectives.includes('contrast') && plan.forms.length > 1 &&
      (card.kind === 'choice' || card.kind === 'recall' || card.kind === 'open') &&
      !plan.forms.every(form => card.explanation.includes(form)))
    return contentGap('The explanation lost the selected contrast');
}

function planHold(plan: Plan, card: QueuedCard, inputs: PracticeInputs, state: State) {
  const now = new Date();
  const zone = learnerZone(state.settings);
  const corrections = inputs.corrections();
  const skipped = inputs.skippedForms();
  if (plan.forms.some(f => skipped.has(normalized(f))) || restsToday(card, skipped)) return 'Skipped today';
  if (!card.correction && (blockedByCorrection(card, corrections) || plan.forms.some(f => corrections.heldForms.has(f))))
    return 'Pending correction';
  if (card.kind === 'read' && isCooling(inputs.coolingReadForms(now, zone), card.readCheck))
    return 'Recognition check is cooling down';
  if (card.purpose === 'settle' && card.targets?.some(form => {
    const row = inputs.states().get(form);
    return row?.life && (!row.stage || row.stage === 'first');
  })) return 'Recall outside its due window or already owed';
  const p = state.practice;
  const dayCards = cardsInPracticeDay(p);
  const inPlay = formsInDeck(state);
  if (plan.forms.some(f => inPlay.has(normalized(f))) || duplicateCard(state, card)) return 'Duplicate or reserved in this deck';
  if (card.kind === 'lesson' && !lessonAvailable(p, inputs)) return 'One lesson already outstanding';
  if (card.kind === 'read' && dayCards.filter(c => c.kind === 'read').length >= READ_CHECKS_PER_SESSION) return 'Read check limit';
  if (card.purpose === 'settle' && !dueAllowed(dayCards)) return 'Scheduled recall limit';
}

/** One generation: a card, nothing new (null), or the error that stopped it. */
type Generated = QueuedCard | null | { failed: unknown };
function lessonAvailable(p: Practice, inputs: PracticeInputs) {
  return !!freshAllowed(p) && !inputs.corrections().waiting.some(({ card }) =>
    !restsToday(card, inputs.skippedForms()));
}

function repeatsCard(card: QueuedCard, previous: string[]) {
  return card.hint ? repeatsRecall(card.answer, card, previous) : previous.includes(card.prompt);
}

function duplicateCard(s: State, card: QueuedCard) {
  if (card.kind === 'read') return formsInDeck(s).has(normalized(card.readCheck.form));
  // Ordinary generation can finish after a word variant. Reserve its Mandarin
  // sentence too, even if the two calls supplied different English frames.
  const prompts = [...cueParts(card), ...(card.followUp ? cueParts(card.followUp) : [])];
  if (s.practice.wordLapses?.some(l => l.variants.some(cue => repeatsRecall(l.form, cue, prompts)))) return true;
  // Even untargeted material can produce a new cue for an expression already reinforced here.
  const forms = new Set(expressionForms(card));
  if (forms.size && cardsInPracticeDay(s.practice).some(c =>
    (c.kind === 'lesson' && c.id !== card.followUpTo && card.stage !== 'first' && matchesForms(c, forms)) ||
    reservationSlots.some(slot => c[slot] && matchesForms(c[slot], forms)))) return true;
  const previous = recentPracticePrompts(s);
  return repeatsCard(card, previous) || !!(card.followUp && repeatsCard(card.followUp, previous)) ||
    !!(card.correctionRecall && repeatsRecall(card.correctionRecall.answer, card.correctionRecall, previous));
}
// An owed exercise may share its target with the lesson that opened it.
function targetInPlay(p: Practice, outcome: QueuedCard) {
  return outcome.targets?.some(form => cardsInPracticeDay(p).some(c => {
    if (c.id === outcome.followUpTo) return false;
    if (outcome.kind === 'lesson' && outcome.correction)
      return c.kind === 'lesson' && c.correction?.form === outcome.correction.form;
    if (outcome.stage === 'first')
      return c.kind === 'recall' && c.purpose === 'settle' && c.targets?.includes(form);
    return cardForms(c).includes(form);
  }));
}

function replaceReservedExercise(p: Practice, priorId: string, outcome: QueuedCard) {
  // Preserve the obligation and spacing, changing only its unserved exercise.
  const work = pendingWork(p.cards).find(w => reservedCard(w)?.id === priorId);
  if (!work?.reservation) throw new Error('Missing practice reservation');
  const prior = work.opener[work.reservation]!;
  const { id, kind, prompt, hint, translation, answer, accepted, choices, explanation, writing } = outcome;
  const closer = { ...prior, id, kind, prompt, hint, translation, answer, accepted, choices, explanation, writing };
  p.cards[p.cards.indexOf(work.opener)] = { ...work.opener, [work.reservation]: closer };
}

/**
 * Applies one generation to the current session: a new card at the end, a note
 * that a source gave nothing, or a failure. Appending never touches the card in
 * front of the learner or its answer. While the session wraps up at the learner’s request, the
 * recall that closes it goes in front of other prepared cards; if none can be
 * prepared, the session ends instead of waiting.
 */
function applyGenerated(s: State, pick: PracticeSource | undefined, outcome: Generated, now: Date, inputs: PracticeInputs) {
  const p = s.practice;
  const session = p.session;
  if (!session) throw new Error('No practice session to prepare for');
  session.attempts++;
  const replace = pick && pick.purpose !== 'read' ? pick.replaceReservation : undefined;
  if (!pick) session.stopped = 'exhausted';
  else if (outcome && 'failed' in outcome) {
    noteFailure(session, outcome.failed, now);
    console.warn('[journal] practice card preparation failed (' + (session.failures + 1) + ' in a row)');
    if (++session.failures >= MAX_FAILURES) {
      session.stopped = 'failed';
      s.notice = 'The tutor could not prepare more practice this time.';
    }
  } else if (!outcome || inputs.exerciseSkips().prompts.has(outcome.prompt) ||
      retiredCard(outcome, inputs) ||
      restsToday(outcome, inputs.skippedForms()) || blockedByCorrection(outcome, inputs.corrections()) ||
      !replace && (duplicateCard(s, outcome) || targetInPlay(p, outcome))) {
    session.skipped.push(pick.key);
    session.empties = (session.empties ?? 0) + 1;
  } else {
    if (replace) replaceReservedExercise(p, replace, outcome);
    else if (wrappingUp(p) && !currentCard(p) && openWork(p).some(w => closesWork(w, outcome))) p.cards.splice(p.index, 0, outcome);
    else p.cards.push(outcome);
    session.failures = 0;
    session.empties = 0;
    // A learner waiting for this card sees it now.
    if (currentCard(p) === outcome) session.shownAt = now.toISOString();
  }
  scheduleReserved(p, p.index + Number(!!p.pendingRecall));
  if (!session.shownAt && currentCard(p)) session.shownAt = now.toISOString();
  // A lesson's recall can fail to generate. A reserved follow-up can still be finished.
  if (wrappingUp(p) && !p.result && !p.pendingRecall) settleWrap(p);
}
/** A saved deck or historical miss can outlive its comparison. Evaluate these
 * cards against the same replay as fresh generation, including unranked targets. */
function retiredChoices(history: () => Contrasts, lessons: () => CorrectionPractice) {
  let contrasts: Contrasts | undefined;
  return (card: QueuedCard) => {
    if (card.kind !== 'choice' || (card.targets?.length ?? 0) > 1) return false;
    const form = exerciseForm(card);
    const others = choiceForms(form, card.answer, card.choices);
    if (!others.length) return false;
    if (card.purpose !== 'requested' && others.some(other => knowsPair(lessons().knownContrasts, [form, other])))
      return true;
    contrasts ??= history();
    let pairs = contrasts.get(form);
    if (!pairs && !card.targets?.length) {
      const matches = [...contrasts].filter(([target]) => writtenForm(target) === writtenForm(form));
      if (matches.length === 1) pairs = matches[0][1];
    }
    return !!pairs?.some(pair => pair.state === 'retired' && others.includes(pair.confusedForm));
  };
}

function unavailableCard(inputs: Pick<PracticeInputs, 'corrections' | 'retiredChoice'> & Retirement) {
  return (card: QueuedCard) => retiredCard(card, inputs) || inputs.retiredChoice(card) || blockedByCorrection(card, inputs.corrections());
}

const firstRecall = (c: QueuedCard) => c.purpose === 'settle' && c.stage === 'first';

/** A returned lesson keeps its reviewed reading sense only while the ledger supports it. */
function supportedQueuedSense(card: QueuedCard, inputs: PracticeInputs) {
  const sense = card.readingSense;
  return card.kind !== 'lesson' || !sense || inputs.lookupOutcomes().some(({ encounter, decision }) =>
    decision.admit && encounter.form === card.answer && encounter.acceptedSenseId === sense.acceptedSenseId &&
    encounter.gloss === sense.gloss && encounter.pinyin === sense.pinyin);
}

function nextQueued(s: State, inputs: PracticeInputs): QueuedCard | undefined {
  if (needsCard(s.practice) && !wrappingUp(s.practice)) return eligibleQueued(s, inputs);
}

function eligibleQueued(s: State, inputs: PracticeInputs): QueuedCard | undefined {
  if (!s.pending.length) return;
  const p = s.practice;
  const unavailable = unavailableCard(inputs);
  const eligible = s.pending.filter(card => !waitingCardError(card) && !inputs.exerciseSkips().ids.has(card.id) && !restsToday(card, inputs.skippedForms()) &&
    !unavailable(card) && supportedQueuedSense(card, inputs));
  const first = eligible.find(firstRecall);
  if (first) return first;
  if (sessionRecalls(p).some(source => !p.session?.skipped.includes(source.key))) return;

  return eligible.find(card => card.kind !== 'lesson' || (lessonAvailable(p, inputs) &&
    (card.correction || inputs.states().get(card.answer)?.fresh)));
}

function hasValidQueued(s: State, inputs: PracticeInputs) {
  return s.pending.some(card => !waitingCardError(card) && !retiredCard(card, inputs) && !inputs.retiredChoice(card) && supportedQueuedSense(card, inputs));
}

function moveQueued(s: State, card: QueuedCard, now: Date) {
  const p = s.practice;
  const session = p.session;
  if (!session) throw new Error('No practice session to prepare for');
  const index = s.pending.indexOf(card);
  if (index === -1) throw new Error('The prepared card is missing from the practice queue');
  s.pending.splice(index, 1);
  p.cards.push(card);
  session.failures = 0;
  scheduleReserved(p, p.index + Number(!!p.pendingRecall));
  if (!session.shownAt && currentCard(p)) session.shownAt = now.toISOString();
}

/** Return to an open mix or its parked cards. A finished waking day gets a fresh deck. */
function startPractice(s: State, retry: boolean, outbox: Outbox) {
  const p = s.practice;
  const now = new Date();
  const session = stale(p, now, learnerZone(s.settings)) ? undefined : p.session;
  if (session) {
    if (session.stopped === 'exhausted' && !currentCard(p)) delete session.stopped;
    if (!session.ended && !(retry && session.stopped === 'failed' && !currentCard(p))) return;
    if (session.ended) {
      // A voluntary end can leave unanswered cards behind it, even in a finite starter deck.
      session.ended = false;
      delete session.wrapRequested;
      session.lastAt = now.toISOString();
      session.shownAt = currentCard(p) ? now.toISOString() : null;
    }
    if (retry && session.stopped === 'failed' && !currentCard(p)) resume(session, now);
    return;
  }
  // A new waking day returns parked personal cards to the queue.
  const remaining = p.cards.slice(p.index);
  s.pending.unshift(...remaining.filter((c) => !c.curation && c.kind !== 'reminder' && c.kind !== 'read' && !c.everydayQuestion &&
    !c.followUp && !c.followUpTo && !catalogue.some((seed) => seed.id === c.id)));
  s.pending = s.pending.filter(card => !outbox.retiredChoice(card) && supportedQueuedSense(card, outbox));
  s.practice = { started: true, mode: 'Daily mix', cards: [], index: 0, result: null, session: newSession(now),
    topicPreferences: p.topicPreferences };
}

function resolveReference(s: State, key: string, supplied: string): { reference: Reference; source: string } {
  const annotation = s.annotationThreads.find((t) => t.id === key);
  if (annotation && !deletedPiece(s.board, 'annotation', annotation.id))
    return {
      reference: annotationReference(s, annotation),
      source: describeAnnotation(s, annotation),
    };
  const attempt = s.attempts.find((a) => a.id === key);
  if (attempt) {
    const { result } = attempt;
    const response = result.outcome === 'revealed'
      ? { outcome: result.outcome, expected: attempt.card.answer, hook: result.hook.status === 'ready' ? result.hook.text : undefined }
      : result.correct === true
        ? { learnerAnswer: attempt.answer, correct: true, expected: attempt.card.answer,
            accepted: attempt.card.accepted, explanation: attempt.card.explanation }
        : { learnerAnswer: attempt.answer, feedback: result.feedback };
    return {
      reference: { kind: 'attempt', id: key, label: 'Practice', quote: result.outcome === 'revealed' ? attempt.card.answer : attempt.answer },
      source: JSON.stringify({ exercise: attempt.card.hint ? cueContext(attempt.card) : attempt.card.prompt, ...response }),
    };
  }
  const reflection = s.reflections.find((r) => r.id === key);
  if (reflection) {
    const takeaway = reflection.takeaways.find((t) => supplied.includes(t.quote));
    const label = s.threads.find((t) => t.id === reflection.threadId)!.title;
    return {
      reference: {
        kind: 'reflection',
        id: key,
        label,
        quote: takeaway?.quote ?? reflection.overview,
        threadId: reflection.threadId,
      },
      source: JSON.stringify({
        overview: reflection.overview,
        takeaways: reflection.takeaways.map(({ quote, text }) => ({ quote, text })),
        selected: supplied,
      }),
    };
  }
  if (key.includes('/') || documentsFor(s.reading).some((doc) => doc.id === key)) {
    const reading = { ...s.reading, annotations: readingNotes(s.annotationThreads.filter(t => !deletedPiece(s.board, 'annotation', t.id))) };
    const { document, paragraph, annotation } = resolveReadingReference(key, reading);
    const selected = supplied.match(/^Selected text: (.+)$/m)?.[1];
    const quote =
      selected && paragraph?.text.includes(selected) ? selected : annotation?.quote || paragraph?.text || '';
    const original = annotation
      ? describeAnnotation(s, s.annotationThreads.find((t) => t.id === annotation.id)!)
      : readingSource(reading, key);
    return {
      reference: { kind: 'reading', id: key, label: document.title, quote: quote.slice(0, 120) },
      source: selected === quote && !annotation
        ? (quote === paragraph?.text ? document.title : original) + '\nSelected text: ' + quote
        : original,
    };
  }
  throw new JournalConflict('This source is no longer available.');
}

function annotationReference(s: State, thread: AnnotationThread): Reference {
  const { anchor, id } = thread;
  return {
    kind: 'annotation',
    id,
    label: resolveAnchor(s, anchor).title,
    quote: anchor.quote,
    threadId: anchor.surface === 'chat' ? anchor.ownerId : undefined,
  };
}

function attachTakeaways(
  s: State,
  reflectionId: string,
  chatId: string,
  takeaways: TutorReflection['takeaways'],
): Reflection['takeaways'] {
  return takeaways.map((takeaway, index) => {
    const id = reflectionId + '-takeaway-' + index;
    const anchor = anchorForQuote(s, 'chat', chatId, takeaway.messageId, takeaway.quote);
    s.annotationThreads.push({ id, anchor, messages: [{ role: 'assistant', text: takeaway.text }] });
    return { ...takeaway, annotationId: id };
  });
}

async function postAnnotation(
  s: State,
  action: Extract<Action, { type: 'annotationPost' }>,
  backend: Backend,
  outbox: Outbox,
) {
  const { anchor, annotationId, message, askTutor } = action;
  if (Boolean(anchor) === Boolean(annotationId))
    throw new JournalConflict('Choose a selection or an existing annotation.');
  if (anchor && s.annotationThreads.some((t) => t.id === action.id))
    throw new JournalConflict('This annotation already exists.');
  const thread: AnnotationThread | undefined = anchor
    ? { id: action.id, anchor, messages: [] }
    : s.annotationThreads.find((t) => t.id === annotationId);
  if (!thread || deletedPiece(s.board, 'annotation', thread.id)) throw new JournalConflict('This annotation is unavailable.');
  const reference = annotationReference(s, thread);
  const at = new Date().toISOString();
  let tutorSaid: string | undefined;
  if (askTutor) {
    const source = describeAnnotation(s, thread);
    const selectedChat =
      thread.anchor.surface === 'chat' ? s.threads.find((t) => t.id === thread.anchor.ownerId) : undefined;
    const ctx = context(s, 'ask', message, thread.anchor.surface, source, selectedChat);
    if (thread.anchor.surface === 'read') ctx.readingHistory = outbox.readingHistory(thread.anchor.ownerId);
    ctx.lookupPractice = outbox.lookupPractice;
    const response = await consult(backend, 'ask', ctx);
    tutorSaid = response.reply;
    thread.messages.push(
      { id: action.id, role: 'user', text: message, at },
      { role: 'assistant', text: response.reply, at: new Date().toISOString() },
    );
    // Snapshot the discussion as the writer saw it. Saved pieces keep the compact source link.
    const origin = response.action?.kind === 'practice' ? ctx : { ...ctx, source: reference.label + ' · ' + reference.quote };
    await applyAction(s, response, origin, outbox, action.id, reference);
  } else {
    thread.messages.push({ id: action.id, role: 'user', text: message, at });
  }
  if (anchor) s.annotationThreads.push(thread);
  outbox.events.push({
    id: action.id, at, kind: 'annotation', surface: thread.anchor.surface, ref: thread.id,
    text: message, context: { respondingTo: thread.anchor.quote, tutorSaid },
  });
  const activity = askTutor
    ? 'Discussed a selection in '
    : anchor
      ? 'Annotated '
      : 'Added to an annotation in ';
  logActivity(s, activity + reference.label, reference.label, reference);
}

async function reflect(s: State, backend: Backend, source: string, outbox: Outbox) {
  const thread = activeThread(s);
  const previous = s.reflections.findLast((r) => r.threadId === thread.id);
  const stretch = thread.turns.slice(previous?.end ?? 0);
  if (!stretch.some((m) => m.role === 'user')) return;
  const ctx = context(s, 'reflect', 'Reflect on this stretch of the conversation.', 'chat', source);
  ctx.reflectionTurns = stretch.map((m) => ({ id: m.id, role: m.role, text: m.text }));
  const { reflection } = await consult(backend, 'reflect', ctx);
  const reflectionId = randomUUID();
  const entry = {
    ...reflection,
    id: reflectionId,
    threadId: thread.id,
    end: thread.turns.length,
    takeaways: attachTakeaways(s, reflectionId, thread.id, reflection.takeaways),
  };
  s.reflections.push(entry);
  const reference: Reference = {
    kind: 'reflection',
    id: entry.id,
    label: thread.title,
    quote: entry.takeaways[0]?.quote ?? '',
    threadId: thread.id,
  };
  s.tutor.push({
    role: 'assistant',
    kind: 'observation',
    text: entry.overview,
    source: thread.title,
    reference,
  });
  logActivity(s, 'Reflected on ' + thread.title, thread.title, reference);
  // Keep the full review intact. Its private notice can exclude previously checked turns by ID.
  outbox.events.push({
    id: reflectionId,
    at: new Date().toISOString(),
    kind: 'reflect',
    surface: 'chat',
    ref: thread.id,
    text: stretch.filter((m) => m.role === 'user').map((m) => m.text).join('\n'),
    context: {
      topic: thread.title,
      chatIds: stretch.filter(m => m.role === 'user').map(m => m.id),
      tutorSaid: [entry.overview, ...entry.takeaways.map((t) => '“' + t.quote + '”: ' + t.text)].join('\n'),
    },
  });
}
type CaptureResult = { id: string; kind: 'reading'; url: string } | { id: string; kind: 'word' | 'tutor' | 'kept' };
type HomeCapture = Omit<Extract<Action, { type: 'capture' }>, 'type'>;
function isReadingLink({ text, attachmentId, captureKind }: HomeCapture) {
  return (!captureKind || captureKind === 'anything') && !attachmentId && /^https?:\/\/\S+$/i.test(text);
}

async function keepCapture(s: State, a: HomeCapture, outbox: Outbox, now: string) {
  const { id, text, context, attachmentId, focus } = a;
  if (attachmentId) await outbox.readAttachment(attachmentId);
  const longNote = text.length > 72 || text.includes('\n');
  const title = longNote ? Array.from(text.split('\n')[0]!).slice(0, 48).join('') + '…' : text || 'Photo';
  appendSaved(s, {
    id, savedAt: now, kind: 'Note', title, detail: longNote ? text : '',
    source: context || '', attachmentId, focus,
    ...(a.photoPath && { photo: { revisit: a.photoPath === 'later', turns: [], pending: { id, text, focus } } }),
  });
  outbox.events.push({
    id, at: now, kind: 'capture', surface: 'home', ref: id, text,
    context: { context, attachmentId, focus, intent: a.photoPath ?? 'keep' },
  });
}

async function routeCapture(backend: Backend, ctx: TurnContext, a: HomeCapture): Promise<CaptureDecision> {
  if (a.captureKind === 'word') return { kind: 'word', target: a.text, intent: 'save' };
  if (a.captureKind === 'question' || a.captureKind === 'phrase') return { kind: 'tutor' };
  const route = await consult(backend, 'capture', ctx);
  if (a.captureKind === 'photo') return { kind: 'tutor', imageEvidence: route.imageEvidence };
  return route;
}

// Only the answering model gets pixels. Reuse at most one earlier picture,
// from the same inline history as the text, or from an explicitly selected capture.
async function conversationImages(outbox: Outbox, attachmentId: string | undefined, recent: Message[], origin?: Message, referenceId?: string) {
  const image = attachmentId ? await outbox.readAttachment(attachmentId) : undefined;
  const index = recent.findLastIndex(turn => turn.role === 'user' && turn.attachmentId !== undefined
    && (!referenceId || turn.reference?.id === referenceId));
  const earlierId = origin ? origin.attachmentId : recent[index]?.attachmentId;
  if (!earlierId) return { image };
  const label = origin ? 'Original capture' : 'Earlier image from turn ' + (index + 1) + ' of ' + recent.length;
  try {
    return { image, earlierImage: { label, bytes: await outbox.readAttachment(earlierId) } };
  } catch (error) {
    // A database restored without its sidecar must still accept new turns.
    if (error instanceof AttachmentError && error.status === 404) return { image };
    throw error;
  }
}

async function handleHomeCapture(
  s: State, backend: Backend, a: HomeCapture, outbox: Outbox, followUpTo?: Message, onReplyText?: (text: string) => void,
) {
  const original = followUpTo?.captureOriginId
    ? s.tutor.find(turn => turn.role === 'user' && turn.id === followUpTo.captureOriginId)
    : followUpTo;
  if (followUpTo && !original) throw new Error('Missing original capture');
  const source = original?.source ?? a.context ?? '';
  const ctx = a.captureIntent
    ? taskContext('capture', 'home', a.text, source)
    : context(s, 'capture', a.text, 'home', source);
  const attachmentId = original?.attachmentId ?? a.attachmentId;
  if (attachmentId) ctx.image = await outbox.readAttachment(attachmentId);
  ctx.focus = original?.focus ?? a.focus;
  if (a.captureIntent) ctx.captureTask = { intent: a.captureIntent, question: a.question, response: a.response };
  if (followUpTo && original) {
    const question = s.tutor.find(turn => turn.role === 'assistant' && turn.captureQuestionId === followUpTo.id);
    if (!question) throw new Error('Missing capture clarification');
    ctx.captureFollowUp = { text: original.text, question: question.text,
      previousReply: original === followUpTo ? undefined : followUpTo.text };
  }
  const route = await routeCapture(backend, ctx, a);
  const { imageEvidence } = route;
  const attachment = imageEvidence ? { attachmentId, imageEvidence, focus: ctx.focus } : undefined;
  // Keep depicted words in the source. The learner may have written only a question or nothing at all.
  const evidenceSource = imageEvidence
    ? [source, 'Screenshot: ' + imageEvidence.description, imageEvidence.transcription].filter(Boolean).join('\n')
    : source;
  const sourceLabel = a.captureIntent
    ? [a.question ?? intentLabels[a.captureIntent], a.response].filter(Boolean).join(' · ') : undefined;
  const learner: Message = { role: 'user', id: a.id, text: a.text, source: a.captureKind === 'photo' ? evidenceSource : source,
    ...(!original && !a.captureKind && { fromStash: true as const }),
    captureOriginId: original?.id, captureKind: a.captureKind, captureIntent: a.captureIntent, sourceLabel, focus: a.focus,
    ...(a.attachmentId && { attachmentId: a.attachmentId }) };
  if (route.kind === 'clarify') {
    if (!attachment) learner.at = new Date().toISOString();
    s.tutor.push(learner, { role: 'assistant', text: route.question, captureQuestionId: a.id });
    if (attachment) outbox.events.push({
      id: a.id, at: new Date().toISOString(), kind: 'capture', surface: 'home', text: a.text, context: attachment,
    });
    return;
  }
  if (route.kind === 'word') {
    const wordContext = [evidenceSource, original?.text, a.text === route.target ? '' : a.text].filter(Boolean).join('\n');
    addWord(s.wordIntakes, s.saved, { type: 'addWord', id: a.id, text: route.target, context: wordContext }, route.intent, { sensesFor: outbox.sensesFor });
    outbox.events.push({
      id: a.id, at: new Date().toISOString(), kind: 'addWord', surface: 'home', text: route.target,
      context: { context: wordContext, sent: a.text, intent: route.intent, ...attachment },
    });
    const intake = s.wordIntakes.at(-1)!;
    s.tutor.push(learner);
    // Only an explicit save of a word already in the journal finishes at once.
    if (intake.status === 'ready') {
      const reply = await judgeReusedSave(s, intake, a.text, outbox);
      recordWordOutcome(s, intake, reply);
    } else s.tutor.push({ role: 'assistant', text: 'Looking into ' + route.target + '…', lookingInto: intake.id });
    return;
  }
  let response: SituationOutput<'guidedAsk'> | SituationOutput<'ask'>;
  if (ctx.captureTask) response = await consult(backend, 'guidedAsk', { ...ctx, trigger: 'guidedAsk' }, onReplyText);
  else response = await consult(backend, 'ask', { ...ctx, trigger: 'ask', lookupPractice: outbox.lookupPractice, omitRecentTutorTurns: true }, onReplyText);
  s.tutor.push(learner, { role: 'assistant', text: response.reply, source });
  const quoted = a.captureIntent && a.captureIntent !== 'wording';
  const respondingTo = quoted ? [a.text, evidenceSource, sourceLabel].filter(Boolean).join('\n')
    : imageEvidence ? evidenceSource : source.slice(0, 600);
  outbox.events.push({
    id: a.id, at: new Date().toISOString(), kind: 'ask', surface: 'home', text: quoted ? a.response || '' : a.text,
    context: { respondingTo: respondingTo || undefined, captureTask: ctx.captureTask, tutorSaid: response.reply, ...attachment },
  });
  if ('action' in response)
    await applyAction(s, response, { ...ctx, trigger: 'ask', source: evidenceSource }, outbox, a.id);
}

/** Reuse prepared lexical content, then judge the new save on its own evidence. */
async function judgeReusedSave(s: State, intake: WordIntake, sent: string, outbox: Outbox) {
  const items = savedOf(s, intake);
  showSaved(s.board, items.map(item => item.id));
  const explanation = items.map(describeSaved).join('\n\n');
  outbox.judgments.push(await outbox.judge(intake.id, {
    forms: items.map(item => ({ form: item.title, gloss: item.word!.meaning, pinyin: item.word!.pinyin, example: item.word!.example })),
    explicit: true, sent, context: intake.context, replies: [], explanation,
  }));
  const nowAdmitted = outbox.admitted();
  return intakeReply(explanation, items.map(item => item.title).filter(title => nowAdmitted.has(title)));
}
function savedOf(s: State, intake: WordIntake) {
  const items = (intake.savedIds ?? []).map((id) => {
    const item = s.saved.find((item) => item.id === id);
    if (!item) throw new Error('Missing prepared word');
    return item;
  });
  if (!items.length) throw new Error('Word preparation produced no saved items');
  return items;
}

function answerEvent(attempt: Attempt, at: string | null): NewEvent {
  const c = attempt.card;
  if (c.kind === 'read') {
    const recognition = readResponses.get(attempt.answer);
    if (!recognition) throw new Error('Invalid recorded read-check response');
    return { id: attempt.id, at, kind: 'answer', surface: 'practice', ref: c.id, text: attempt.answer,
      context: { kind: c.kind, recognition, ...c.readCheck }, targets: [c.readCheck.form] };
  }
  // Journals predating the event log can still import a saved attempt.
  if (c.kind === 'reminder') return {
    id: attempt.id, at, kind: 'reminder', surface: 'practice', ref: c.id, text: attempt.answer,
    context: { ...c.reminder, headline: c.prompt, ...(c.curation && { forms: c.curation.forms }) },
  };
  return {
    id: attempt.id, at, kind: 'answer', surface: 'practice', ref: c.id, text: attempt.answer,
    context: {
      kind: c.kind, ...cueContext(c), reference: c.answer, explanation: c.explanation,
      ...(c.kind === 'choice' && { choices: c.choices }),
      ...(c.format && { format: c.format }),
      ...(c.everydayQuestion && { everydayQuestion: true }),
      ...(c.kind === 'revision' && { instruction: c.instruction }),
      ...(c.accepted?.length ? { accepted: c.accepted } : {}),
      correct: attempt.result.correct,
      ...(attempt.gradeSource && { gradeSource: attempt.gradeSource }),
      ...(attempt.tutorVerdict && { tutorVerdict: attempt.tutorVerdict }),
      ...(attempt.result.outcome === 'revealed' ? { outcome: 'revealed' } : !attempt.pendingFeedback && { tutorSaid: attempt.result.feedback }),
      ...(attempt.result.landed !== undefined ? { landed: attempt.result.landed } : {}),
      // A card that introduced its target taught it (in older history, an exercise card could).
      taught: (!!c.introduction || !!c.teaching?.length) && !!c.targets?.length,
      purpose: c.purpose ?? null,
      ...(c.stage ? { stage: c.stage } : {}),
      ...(c.followUpTo ? { followUpTo: c.followUpTo } : {}),
      ...(c.retryOf ? { retryOf: c.retryOf } : {}),
      ...(c.wordVariant ? { wordVariant: true } : {}),
      ...(c.sourceAnswerId ? { sourceAnswerId: c.sourceAnswerId } : {}),
      ...(c.externalNoteId && { externalNoteId: c.externalNoteId }),
      ...(c.refreshSource ? { refreshSource: c.refreshSource } : {}),
      ...(c.correction && { correction: c.correction }),
      ...(c.contrastPair && { contrastPair: c.contrastPair }),
      ...(c.savedWordId ? { savedWordId: c.savedWordId, savedSenseId: c.savedSenseId } : {}),
    },
    targets: c.targets ?? [],
  };
}
function choiceJudgment(eventId: string, correct: boolean, targets: string[], at: string, kind: 'choice' | 'recall',
  gradeSource: Attempt['gradeSource'] = 'rule'): JudgmentRecord {
  const body: ChoiceJudgment = { correct, targets };
  return { id: randomUUID(), eventId, at, source: gradeSource + ':' + kind + '-v1', body };
}
// Project exactly the language offered before submission. Neither grader gets UI telemetry.
function gradingCue({ prompt, hint, translation }: QueuedCard, opened?: boolean) {
  return { prompt, ...(hint && { hint }), ...(opened && translation && { translation }) };
}

function feedbackContext(s: State, card: QueuedCard, answer: string, opened?: boolean): TurnContext {
  // A retry can acquire a scheduling target even when its original cue only asked
  // for a meaning. Grade a repeated cue against the same teaching objective.
  const original = card.retryOf && s.attempts.find(a => a.card.id === card.retryOf && a.card.prompt === card.prompt);
  const objective = original ? original.card : card;
  const ctx = taskContext(card.kind === 'open' ? 'answer' : 'miss', 'practice', answer, JSON.stringify({
    kind: card.kind, ...gradingCue(card, opened), expected: card.answer,
    ...(card.format && { format: card.format }),
    ...(card.kind === 'revision' && { instruction: card.instruction }),
    ...(card.kind !== 'open' && { accepted: card.accepted ?? [] }),
    ...(card.kind === 'recall' && {
      targets: objective.targets ?? (objective.expression ? [objective.expression] : []),
    }),
    explanation: card.explanation, source: cardEncounter(card),
  }));
  ctx.callbackAvailable = card.kind !== 'revision' && !!s.practice.session;
  if (ctx.callbackAvailable) {
    // The active card and its earlier retries can also occur in the callback exclusion list.
    ctx.previousPrompts = recentPracticePrompts(s).filter(text => text !== card.translation);
  }
  return ctx;
}

type WrittenCallback = CorrectionCallback & { writing: CardWriting };
type WrittenRecall = RecallCallback & { writing: CardWriting };

async function consultFeedback(backend: Backend, ctx: TurnContext) {
  const { output, writing } = await consultWriter(backend, 'feedback', ctx);
  return { ...output, callback: output.callback && { ...output.callback, writing } };
}

function usableCallback(card: QueuedCard, callback: WrittenRecall | null, inputs: Pick<PracticeInputs, 'target'>, contrast = false) {
  if (callback && callback.form === exerciseForm(card)) {
    const target = inputs.target(callback.form);
    const reading = card.refreshPinyin ?? card.readingSense?.pinyin ?? target?.pinyin;
    if ((contrast || (target?.kind ?? inferredKind(callback.form)) === 'word') && reading && cueParts(callback.recall).some(part => givesReading(part, reading, callback.form)))
      return null;
  }
  return callback;
}

function applyFeedbackText(observations: Message[], attempt: Attempt, response: SituationOutput<'feedback'>) {
  if (attempt.result.outcome === 'revealed') throw new Error('Unexpected feedback on a reveal');
  if (response.landed !== null) attempt.result.landed = response.landed;
  const reply = response.reply.trim() ? response.reply : attempt.gradeSource === 'tutor' && response.valid_alternative?.reason;
  if (!reply) return;
  attempt.result.feedback = attempt.card.kind === 'open' ? reply : attempt.result.feedback + '\n' + reply;
  if (response.observation)
    observations.push({
      role: 'assistant', id: randomUUID(), kind: 'observation', text: response.observation, source: cardEncounter(attempt.card),
      reference: { kind: 'attempt', id: attempt.id, quote: attempt.answer, label: 'Practice' },
    });
}

function feedbackJudgments(attempt: Attempt, response: SituationOutput<'feedback'>, applied: RetryChoice, at: string,
  backend: Backend): JudgmentRecord[] {
  const provenance = { reference: attempt.card.answer, text: attempt.answer, correct: attempt.result.correct,
    model: backend.mode === 'live' ? TUTOR_MODEL : 'demo', prompt: FEEDBACK_PROMPT };
  const judgment = (body: Record<string, unknown>) =>
    ({ id: randomUUID(), eventId: attempt.id, at, source: 'tutor', body: { ...provenance, ...body } });
  const rows = [];
  for (const kind of ['valid_alternative', 'ambiguous_cue'] as const) {
    const evidence = response[kind];
    if (evidence) {
      const { answer, ...interpretation } = evidence;
      rows.push(judgment({ kind, ...interpretation }));
    }
  }
  const retry = response.retry;
  if (retry && !attempt.result.correct) rows.push(judgment({ kind: 'retry', ...retry, ...(applied !== retry.choice && { effectiveChoice: applied }) }));
  return rows;
}

/** Settle an unlisted recall or revision with a single tutor verdict. An old journal may owe feedback on an already graded miss. */
function applyGradedFeedback(s: State, id: string, response: Awaited<ReturnType<typeof consultFeedback>> | undefined,
  backend: Backend, outbox: PracticeOutbox) {
  const p = s.practice;
  const submitted = p.pendingRecall;
  const at = new Date().toISOString();
  let attempt: Attempt;
  let onRetry: boolean;
  let canSchedule: boolean;
  if (submitted?.id === id) {
    const { card, answer } = submitted;
    if (!submitted.priorSessionId && (p.result || p.cards[p.index]?.id !== card.id)) throw new Error('The submitted answer lost its place in practice');
    const [previous] = skippableWork(p, card);
    const correct = !!response?.valid_alternative;
    const verdict = correct ? 'valid_alternative' : response?.ambiguous_cue ? 'ambiguous_cue' : 'miss';
    let feedback = card.answer;
    if (!response)
      feedback = card.explanation.startsWith(card.answer) ? card.explanation : card.answer + ' · ' + card.explanation;
    attempt = { id, card, answer, translationOpened: submitted.translationOpened, result: { correct, feedback }, gradeSource: response ? 'tutor' : 'rule_fallback',
      ...(response && { tutorVerdict: verdict }) };
    if (response) applyFeedbackText(outbox.observations, attempt, response);
    delete p.pendingRecall;
    recordAttempt(s, attempt, submitted.at, outbox, previous, null, submitted.priorSessionId);
    onRetry = !!previous;
    canSchedule = card.kind === 'recall' && !!p.session && !correct;
  } else {
    const committed = s.attempts.find(a => a.id === id);
    if (!committed?.pendingFeedback) return;
    attempt = committed;
    outbox.attemptChanges.edited.push(committed);
    const { sessionId, onRetry: repeated } = committed.pendingFeedback;
    canSchedule = !!sessionId && sessionId === p.session?.id && !submitted && !committed.flagged;
    onRetry = repeated;
    delete committed.pendingFeedback;
    if (response) applyFeedbackText(outbox.observations, attempt, response);
  }
  const showing = p.result && s.attempts.at(-1)?.id === id;
  if (response) {
    const choice = response.retry?.choice;
    let applied: RetryChoice = 'keep';
    if (canSchedule) {
      // On a missed retry, only an explicit contrast may replace its prepared cue.
      const proposed = response.callback;
      const callback = proposed && !('kind' in proposed) && (!onRetry || choice === 'contrast') ? proposed : null;
      applied = applyRetryChoice(s, attempt, choice, callback, at, outbox);
      if ((applied === 'release' || applied === 'focus') && attempt.result.outcome !== 'revealed') attempt.result.retryReleased = true;
    }
    outbox.judgments.push(...feedbackJudgments(attempt, response, applied, at, backend));
  } else if (showing) {
    s.notice = 'Your answer was recorded. Tutor feedback is unavailable for this turn.';
  }
  if (showing) p.result = attempt.result;
  return attempt;
}

type PracticeOutbox = PracticeInputs & Pick<Outbox, 'events' | 'judgments' | 'observations' | 'attemptChanges'>;

function recordAttempt(s: State, attempt: Attempt, at: string, outbox: PracticeOutbox,
  previous?: PracticeWork & SkipItem, callback: WrittenCallback | null = null, priorSessionId?: string) {
  const { card, result } = attempt;
  if (!priorSessionId) s.practice.result = result;
  attempt.practiceVisitId = priorSessionId ?? s.practice.session?.id ?? card.id;
  outbox.attemptChanges.append(attempt);
  const event = answerEvent(attempt, at);
  event.context = { ...event.context, sessionId: priorSessionId ?? s.practice.session?.id };
  if (card.comparisonEvent && !card.retryOf && !priorSessionId)
    event.context.comparisonEvent = card.comparisonEvent;
  outbox.events.push(event);
  if ((card.kind === 'recall' || card.kind === 'choice') && card.targets?.length)
    outbox.judgments.push(choiceJudgment(attempt.id, result.correct === true, card.targets, at, card.kind, attempt.gradeSource));
  // A contrast choice closes this lesson. A miss never opens a word lapse.
  if (priorSessionId || card.kind === 'revision' || card.contrastPair) return;
  if (callback && 'kind' in callback) {
    const p = s.practice;
    if (!p.session || card.kind !== 'open') throw new Error('Only session writing can reserve a revision');
    const [answer, ...accepted] = callback.fixes;
    const followUp: QueuedCard = {
      id: randomUUID(), writing: callback.writing, kind: 'revision', prompt: callback.sentence, instruction: callback.instruction ?? 'Make this sentence sound natural.',
      answer, accepted, choices: [], explanation: callback.point, ...fromEncounter(cardEncounter(card)), followUpTo: card.id, sourceAnswerId: attempt.id,
    };
    p.cards[p.index] = { ...card, attemptId: attempt.id, followUp };
    outbox.events.push({
      id: randomUUID(), at, kind: 'callback', surface: 'practice', ref: attempt.id, text: '', targets: [],
      context: { kind: 'revision', sessionId: p.session.id, cardId: followUp.id, prompt: followUp.prompt, point: callback.point },
    });
    return;
  }
  const needsAnother = result.correct === true && lapseFor(s.practice, previous)?.remaining === 2;
  if (result.correct === false || callback || needsAnother) {
    const lapse = reinforceAttempt(s, attempt, callback, at, outbox, needsAnother, previous);
    if (lapse?.firstMissId === attempt.id) event.context = { ...event.context, wordRetryPolicy: lapse.policy };
  }
}

type PracticeWork = ReturnType<typeof openWork<QueuedCard>>[number];
const reservedCard = (work: PracticeWork) => work.reservation && work.opener[work.reservation];
function workAttemptId(work: PracticeWork) {
  return reservedCard(work)?.sourceAnswerId ?? work.opener.reinforcedFor?.find(item => item.form === work.form)?.attemptId;
}
function hasExpression(work: PracticeWork): work is PracticeWork & { form: string } {
  return work.form !== null;
}
function workForms(work: PracticeWork & { form: string }) {
  const closer = reservedCard(work);
  const shared = work.opener.reinforcedFor?.find(item => item.form === work.form);
  return [...(closer ? expressionForms(closer) : [normalized(work.form)]), ...(shared?.forms ?? [])];
}

/** A historical replay carries provenance. Only a closer in the current session is still owed. */
function skippableWork(p: Practice, card: QueuedCard) {
  const work = openWork({ ...p, index: p.index + Number(!!p.result) });
  return work.filter(hasExpression).flatMap(w => {
    const attemptId = workAttemptId(w);
    if (!attemptId) return [];
    const relevant = p.result
      ? w.opener === card || card.sharedWork?.some(item => item.form === w.form && item.attemptId === attemptId)
      : closesWork(w, card);
    return relevant ? [{ ...w, attemptId }] : [];
  });
}

function removalForms(card: QueuedCard, owed: SkipItem[]) {
  return [...new Set([...removablePracticeForms(card), ...owed.map(item => item.form)])];
}

const matchesLapse = (lapse: WordLapse, form: string | null, sourceAnswerId?: string) =>
  !lapse.released && (lapse.sharedForm ?? lapse.form) === form && lapse.sourceAnswerId === sourceAnswerId;
const lapseFor = (p: Practice, work?: SkipItem) =>
  work && p.wordLapses?.find(lapse => matchesLapse(lapse, work.form, work.attemptId));

function originalWordCard(s: State, lapse: WordLapse) {
  const original = s.attempts.find(a => a.id === lapse.firstMissId)?.card;
  if (!original || (original.kind !== 'choice' && original.kind !== 'recall')) throw new Error('Missing original word exercise');
  return { ...original, kind: original.kind };
}

function variantCount(p: Practice, form: string) {
  return (p.wordLapses ?? []).filter(l => l.form === form).reduce((n, l) => n + l.variants.length, 0);
}

/** Withdraw unattempted cards and their reservations from the working deck. The
 * played prefix stays in place for follow-ups, and a submitted answer can finish grading. */
function discardRetiredPractice(s: State, inputs: Retirement & Pick<PracticeInputs, 'states'>,
  now = new Date(), removed?: Map<string, string>): boolean {
  const p = s.practice;
  const shown = currentCard(p)?.id;
  const firstUnattempted = p.index + Number(!!p.result || !!p.pendingRecall);
  const waitingRetired = s.pending.some(retiredKind) ||
    p.cards.some((c, i) => i >= firstUnattempted && retiredKind(c));
  // Recheck assigned reviews too. A flag on an earlier choice can undo
  // retirement while its recall is waiting. Leave retries alone.
  const comparison = (card: QueuedCard) => card.stage === 'comparison' && !card.retryOf;
  const waitingComparison = p.cards.some((c, i) => i >= firstUnattempted && comparison(c));
  if (removed && !waitingRetired && !waitingComparison) return false;
  const retired = inputs.retiredForms();
  if (!retired.size && !waitingRetired && !waitingComparison) return false;
  function discard(card: QueuedCard) {
    if (comparison(card)) {
      const recall = inputs.states().get(exerciseForm(card))?.comparisonRecall;
      if (!recall || recall.eventId !== card.comparisonEvent || recall.due > learningDay(now, learnerZone(s.settings))) return true;
    }
    if (card.curation && retiredKind(card))
      removed?.set(card.curation.decision, card.kind === 'reminder' ? 'Reminder retired' : 'Open writing paused');
    return retiredCard(card, inputs);
  }
  const pending = s.pending.filter(c => !discard(c));
  let changed = pending.length !== s.pending.length;
  s.pending = pending;

  if (p.wordLapses) {
    // A typed variant can be showing when its original comparison loses a member.
    // Stop rotating that comparison back into an otherwise eligible word's recalls.
    const lapses = p.wordLapses.filter(l => !retired.has(l.form) && !(l.sharedForm && retired.has(l.sharedForm)) &&
      !retiredCard(originalWordCard(s, l), inputs));
    changed ||= lapses.length !== p.wordLapses.length;
    p.wordLapses = lapses;
    for (const lapse of lapses) {
      const variants = lapse.variants.filter(v => !retired.has(v.answer ?? lapse.form) &&
        !inputs.retiredContrastCue(v.answer ?? lapse.form, v.prompt));
      changed ||= variants.length !== lapse.variants.length;
      lapse.variants = variants;
    }
  }

  p.cards = p.cards.map(card => {
    // A completed open card may owe a correction on a different word. Release
    // each reservation by its own target. Never edit the copy kept with an attempt.
    let opener = card;
    for (const slot of reservationSlots) {
      if (card[slot] && retiredCard(card[slot], inputs)) {
        opener = { ...opener };
        delete opener[slot];
      }
    }
    if (card.kind === 'lesson') {
      const withdrawn = card.targets?.filter(form => retired.has(form) && !card.skippedLessonForms?.includes(form)) ?? [];
      if (withdrawn.length) opener = { ...opener, skippedLessonForms: [...(card.skippedLessonForms ?? []), ...withdrawn] };
    }
    changed ||= opener !== card;
    return opener;
  });
  const discarded = discardUnattempted(p, firstUnattempted, discard);
  if (!changed && !discarded) return false;
  if (p.session && firstUnattempted > p.index && !currentCard(p)) {
    // A submitted closer may have lost its reservation during wrap-up.
    p.session.releasedCardId = p.cards[p.index].id;
  } else if (p.session && firstUnattempted === p.index) {
    scheduleReserved(p);
    settleWrap(p);
    if (currentCard(p)?.id !== shown) p.session.shownAt = currentCard(p) ? now.toISOString() : null;
  }
  return true;
}

/** Preserve the teaching gap if withdrawing a card removes a spacer. */
function discardUnattempted(p: Practice, start: number, discard: (card: QueuedCard, owed?: PracticeWork) => boolean) {
  const kept = p.cards.slice(0, start);
  const owed = pendingWork(kept);
  let discarded = false;
  for (const card of p.cards.slice(start)) {
    const work = owed.find(w => closesWork(w, card));
    if (discard(card, work)) {
      discarded = true;
      continue;
    }
    if (discarded && work) {
      const opener = kept.findIndex(c => c.id === work.opener.id);
      if (kept.length - opener - 1 < RECALL_GAP) {
        if (work.reservation) continue;
        // A generated lesson recall also needs its spacers. Keep the prepared
        // cue as a reservation so the scheduler can place it after the new gap.
        if (card.targets?.length === 1) {
          kept[opener] = { ...kept[opener], followUp: card };
          continue;
        }
      }
    }
    kept.push(card);
  }
  if (discarded) p.cards = kept;
  return discarded;
}

function recallOfRetiredChoice(s: State, card: QueuedCard, inputs: PracticeInputs) {
  const target = exerciseForm(card);
  const answer = card.choices.find(option => writtenForm(option) === writtenForm(target));
  if (!answer) throw new Error('A retired choice needs its target among the options');
  const cloze = card.prompt.replace(/[_＿]{2,}/gu, '____');
  if (card.answer === answer && cloze.split('____').length === 2 && !cloze.includes(answer))
    return { ...card, kind: 'recall' as const, prompt: cloze, choices: [] };
  const prior = s.attempts.findLast(a => a.card.kind === 'recall' && !a.flagged && a.card.answer === answer)?.card;
  if (prior) return { ...prior, kind: 'recall' as const };
  // Some historical cards asked for the other member. Keep the owed target
  // as the answer even when its original sentence cued the competing form.
  const other = card.choices.find(option => option !== answer);
  if (!other) throw new Error('A retired choice needs a competing form');
  const gloss = inputs.target(target)?.gloss;
  const prompt = gloss && !gloss.includes(answer) ? gloss : `Which expression did you practise distinguishing from ${other}?`;
  return { ...card, writing: undefined, kind: 'recall' as const, prompt, answer, choices: [], accepted: [],
    explanation: gloss ? answer + ' · ' + gloss : answer };
}

function availableLessonRecalls(p: Practice, inputs: PracticeInputs) {
  const skipped = inputs.skippedForms();
  const progress = inputs.corrections();
  const outOfMaterial = p.session?.stopped && !p.cards.slice(p.index).some(c => !blockedByCorrection(c, progress));
  return progress.waiting.filter(({ card, ready }) => {
    if (exerciseError(card) || inputs.exerciseSkips().ids.has(card.id) || restsToday(card, skipped)) return false;
    if (ready) return true;
    if (p.session?.wrapRequested)
      return p.cards.some((lesson, i) => i < p.index && (lesson.correctionRecall?.id ?? lesson.contrastQuiz?.id) === card.id);
    return !!outOfMaterial;
  }).map(w => w.card);
}

/** Recheck unseen cards at presentation: a notice can finish after they were queued. */
function placeLessonRecall(s: State, inputs: PracticeInputs, finishingWrap: boolean) {
  const p = s.practice;
  const session = p.session;
  if (!session || (session.ended && !finishingWrap)) return;
  const progress = inputs.corrections();
  if (!progress.heldForms.size) return;
  for (const work of openWork(p)) {
    const closer = reservedCard(work);
    if (closer && blockedByCorrection(closer, progress)) detachReservation(p, work, true);
  }
  const available = availableLessonRecalls(p, inputs);
  const due = available.find(c => c.id === p.cards[p.index]?.id) ?? available[0];
  while (p.cards[p.index] && p.cards[p.index].id !== due?.id && blockedByCorrection(p.cards[p.index], progress))
    p.cards.splice(p.index, 1);
  if (due) {
    // Grading the last spacer can make this recall due as the learner wraps up.
    if (finishingWrap) session.ended = false;
    if (p.cards[p.index]?.id !== due.id && !openWork(p).some(w => closesWork(w, p.cards[p.index]))) {
      const parked = p.cards.findIndex((card, i) => i >= p.index && card.id === due.id);
      if (parked !== -1) p.cards.splice(parked, 1);
      p.cards.splice(p.index, 0, due);
    }
  }
  if (!currentCard(p)) session.shownAt = null;
  else session.shownAt ??= new Date().toISOString();
}

/** Select a new presentation without changing a card already in front of the learner. */
function presentPracticeCard(s: State, formerlyShown: string | undefined, inputs: PracticeInputs, finishingWrap = false) {
  const p = s.practice;
  const next = currentCard(p);
  if (p.result || (next && next.id === formerlyShown)) return;
  // A retired comparison can still owe a retry, which switches to recall below.
  if (next && discardUnattempted(p, p.index, (c, work) => !!waitingCardError(c) || !work && inputs.retiredChoice(c))) {
    if (p.session?.stopped === 'exhausted' && sessionRecalls(p, true).length) delete p.session.stopped;
    scheduleReserved(p);
    if (p.session) p.session.shownAt = currentCard(p) ? p.session.shownAt ?? new Date().toISOString() : null;
  }
  placeLessonRecall(s, inputs, finishingWrap);

  const card = currentCard(p);
  if (card?.kind === 'read' && card.readCheck.context) {
    const { form, meaning, pinyin, context, contextStart } = card.readCheck;
    if (sentenceFor(form, meaning, pinyin, [{ text: context, start: contextStart }])?.context !== context)
      p.cards[p.index] = { ...card, ...fromEncounter(), readCheck: { form, meaning, pinyin } };
  }
  if (!card || (card.kind !== 'choice' && card.kind !== 'recall') || !card.retryOf) return;
  const [work] = skippableWork(p, card);
  if (work?.reservation !== 'retry') return;
  const lapse = lapseFor(p, work);
  const original = lapse ? originalWordCard(s, lapse) : { ...card, kind: card.kind };
  const retired = original.kind === 'choice' && inputs.retiredChoice(original);
  if (!lapse && !retired) return;
  const fallback = retired ? recallOfRetiredChoice(s, original, inputs) : original;
  const served = p.cards.slice(0, p.index).map(c => c.prompt);
  const { kind, prompt, hint, translation, answer, choices, explanation, accepted, writing } = lapse ? rotatingExercise(lapse, fallback, served) : fallback;
  if (exerciseError({ kind, prompt, answer, accepted })) return;
  const shown: QueuedCard = { ...card, kind, prompt, hint, translation, answer, choices, explanation, accepted, writing,
    wordVariant: prompt !== fallback.prompt ? true : undefined,
    retryOf: original.retryOf ?? original.id, reinforcedForms: workForms(work) };
  p.cards[p.index] = shown;
  work.opener.retry = shown;
}

/** Reserve a closer or attach to work already owed on this form. */
function reserveReinforcement(p: Practice, opener: QueuedCard, attemptId: string, slot: Reservation,
  closer: QueuedCard, owed: PracticeWork[]) {
  const forms = expressionForms(closer);
  const shared = owed.filter(hasExpression).find(work => workForms(work).some(form => forms.includes(form)));
  if (!shared) {
    opener[slot] = closer;
    return closer;
  }
  const key = { form: shared.form, attemptId: workAttemptId(shared) ?? attemptId };
  (opener.sharedWork ??= []).push(key);
  const prior = shared.opener;
  // A lesson waiting for generation can take an available typed cue as its first recall.
  if (!shared.reservation && closer.kind === 'recall' && !p.cards.slice(p.index).some(c => closesWork(shared, c))) {
    prior.followUp = { ...closer, purpose: 'settle', stage: 'first', targets: [shared.form], followUpTo: prior.id };
    return prior.followUp;
  }
  const others = prior.reinforcedFor?.filter(item => item.form !== shared.form) ?? [];
  prior.reinforcedFor = [...others, { ...key, forms: [...new Set([...workForms(shared), ...forms])] }];
}

function correctionCard(attempt: Attempt, callback: WrittenRecall, part = false): QueuedCard {
  const { card } = attempt;
  const closer: QueuedCard = {
    id: randomUUID(), kind: 'recall', purpose: 'weakness', ...fromEncounter(cardEncounter(card)), targets: [callback.form],
    followUpTo: card.id, sourceAnswerId: attempt.id, answer: callback.form, choices: [], ...callback.recall, writing: callback.writing,
  };
  // A shorter retrieval can itself be the tracked target of a longer blank.
  // Its own attempts must stay separate from retries of the full exercise.
  if (!part && attempt.result.correct === false && matchesForms(card, new Set(expressionForms(closer)))) {
    closer.retryOf = card.retryOf ?? card.id;
    closer.reinforcedForms = expressionForms(card);
  }
  return closer;
}

function callbackEvent(session: Session, attempt: Attempt, callback: WrittenRecall, reserved: QueuedCard, at: string): NewEvent {
  return {
    id: randomUUID(), at, kind: 'callback', surface: 'practice', ref: attempt.id, text: '', targets: [callback.form],
    context: { sessionId: session.id, cardId: reserved.id, prompt: reserved.prompt, reason: callback.reason },
  };
}

/** Leave the attempt untouched. Only the card in this session's deck opens more work. */
function reinforceAttempt(s: State, attempt: Attempt, callback: WrittenRecall | null, at: string, outbox: PracticeOutbox,
  needsAnother: boolean, previous?: PracticeWork & SkipItem) {
  const p = s.practice;
  const card = attempt.card;
  if (!p.session) return;
  const owed = pendingWork(p.cards.slice(0, p.index + 1));
  const opener = { ...card, attemptId: attempt.id };
  const reservedForms = new Set<string>();
  function reserve(slot: 'retry' | 'followUp', closer: QueuedCard) {
    const forms = expressionForms(closer);
    if (retiredCard(closer, outbox) || restsToday(closer, outbox.skippedForms())) return;
    const progress = outbox.corrections();
    if (blockedByCorrection(closer, progress) &&
        !progress.waiting.some(w => w.card.id === card.id && w.card.kind === 'recall' && w.card.targets?.[0] === closer.targets?.[0])) return;
    forms.forEach(form => reservedForms.add(form));
    return reserveReinforcement(p, opener, attempt.id, slot, closer, owed);
  }
  if (callback) {
    const reserved = reserve('followUp', correctionCard(attempt, callback));
    if (reserved) outbox.events.push(callbackEvent(p.session, attempt, callback, reserved, at));
  }
  if ((attempt.result.correct === false || needsAnother) && !matchesForms(card, reservedForms))
    reserve('retry', {
      ...card, id: randomUUID(), ...fromEncounter(cardEncounter(card)), targets: [lapseFor(p, previous)?.sharedForm ?? exerciseForm(card)], retryOf: card.retryOf ?? card.id,
      followUpTo: card.followUpTo ?? card.id, sourceAnswerId: previous?.attemptId ?? attempt.id,
      ...(previous ? { reinforcedForms: workForms(previous) } : {}),
    });
  if (!reservedForms.size) return;
  p.cards[p.index] = opener;
  // A queued opener on the same expression must not start a competing pair.
  putAsideCards(s, reservedForms);
  return updateWordLapse(p, attempt, opener, callback, outbox);
}

/** Track coverage on the work that was actually reserved, including a shared correction. */
function updateWordLapse(p: Practice, attempt: Attempt, opener: QueuedCard, callback: WrittenRecall | null, outbox: PracticeOutbox) {
  const card = attempt.card;
  if ((card.kind !== 'recall' && card.kind !== 'choice') || (card.targets?.length ?? 0) > 1) return;
  const work = skippableWork(p, opener).find(w => matchesForms(card, new Set(workForms(w))));
  if (!work) return;
  let lapse = lapseFor(p, work);
  if (!lapse) {
    const original = card.retryOf ? p.cards.find(c => c.id === card.retryOf) ?? card : card;
    const form = exerciseForm(original);
    if ((original.targets?.length ?? 0) > 1 || (outbox.target(form)?.kind ?? inferredKind(form)) !== 'word') return;
    lapse = { form, ...(work.form !== form && { sharedForm: work.form }), firstMissId: attempt.id, sourceAnswerId: work.attemptId, remaining: 2,
      policy: Math.random() < 0.5 ? 'alternate-original' : 'least-recent', variants: [], pending: [] };
    (p.wordLapses ??= []).push(lapse);
  }
  lapse.remaining = attempt.result.correct ? 1 : 2;
  if (attempt.result.correct || variantCount(p, lapse.form) >= VARIANTS_PER_WORD) return lapse;
  // A same-word correction with its own Mandarin cloze already supplies the alternative.
  const correction = reservedCard(work);
  if (callback && work.reservation === 'followUp' && correction?.prompt === callback.recall.prompt &&
      callback.form === lapse.form && /\p{Script=Han}/u.test(callback.recall.prompt) && callback.recall.prompt.includes('____')) {
    lapse.variants.push({ ...callback.recall, writing: callback.writing });
  } else if (p.session && !p.session.wrapRequested) {
    lapse.pending.push(attempt.id);
  }
  return lapse;
}

// A reservation is session-local. If the learner skips its exercise, keep
// the reason for a fresh recall without carrying yesterday's deck forward.
type DeferredRecall = {
  form: string; followUpTo: string; sourceAnswerId?: string; retryOf?: string;
  encounter?: string; readingSense?: ReadingSense;
};

function exerciseSkipHistory(events: Iterable<RecordedEvent>) {
  const ids = new Set<string>();
  const prompts = new Set<string>();
  const owed = new Map<string, DeferredRecall>();
  for (const event of events) {
    if (event.kind === 'skip' && event.context.skipExercise && event.ref) {
      ids.add(event.ref);
      if (typeof event.context.prompt === 'string' && ['choice', 'recall', 'open', 'refresh'].includes(String(event.context.kind)))
        prompts.add(event.context.prompt);
      for (const work of event.context.owed as DeferredRecall[] ?? []) owed.set(work.form, work);
    }
    if (event.kind === 'admissionWithdrawn') for (const form of event.targets) owed.delete(form);
    if (event.kind === 'answer' && event.context.kind === 'recall') for (const form of event.targets) {
      const work = owed.get(form);
      if (work && (event.context.correct === true || event.context.followUpTo === work.followUpTo)) owed.delete(form);
    }
    if (event.kind === 'flag') for (const [form, work] of owed)
      if (work.sourceAnswerId === event.ref) owed.delete(form);
  }
  return { ids, prompts, owed };
}

function skipExercise(s: State, card: QueuedCard, id: string, at: string, outbox: Outbox) {
  const p = s.practice;
  const session = p.session!;
  const targets = practiceForms(card);
  const forms = new Set(targets.map(normalized));
  if (card.kind === 'recall') for (const form of expressionForms(card)) forms.add(form);
  const owed: DeferredRecall[] = [];
  // A shared closer can add aliases belonging to an earlier reservation.
  // Settle the whole group before the scheduler can place any of them again.
  const remaining = new Set(openWork(p));
  let size;
  do {
    size = forms.size;
    for (const work of remaining) {
      const closer = reservedCard(work);
      const overlaps = hasExpression(work) && (workForms(work).some(form => forms.has(form)) ||
        closer && restsToday(closer, forms));
      if (!closesWork(work, card) && !overlaps) continue;
      remaining.delete(work);
      if (hasExpression(work)) {
        for (const form of workForms(work)) forms.add(form);
        // The vocabulary lifecycle already owns first recalls and scheduled reviews.
        if (work.opener.kind !== 'lesson' && closer && closer.purpose !== 'settle')
          owed.push({ form: work.form, followUpTo: work.opener.id, sourceAnswerId: workAttemptId(work), retryOf: closer.retryOf,
            encounter: cardEncounter(closer) || cardEncounter(work.opener) || undefined, readingSense: closer.readingSense });
      }
      detachReservation(p, work, true);
    }
  } while (forms.size > size);
  outbox.events.push({ id, at, kind: 'skip', surface: 'practice', ref: card.id, text: '', targets,
    context: { skipExercise: true, sessionId: session.id, cardId: card.id, kind: card.kind, prompt: card.prompt,
      forms: [...forms], ...(owed.length && { owed }) } });

  // Keep the skipped card out of the completed prefix. In particular, finishing
  // a lesson or refresh here would silently open its paired recall.
  discardUnattempted(p, p.index, other => {
    if (other.id === card.id) return true;
    if (!restsToday(other, forms)) return false;
    if (!other.followUpTo && !other.retryOf && !other.curation)
      s.pending.push(other);
    return true;
  });
  delete session.undoRemoval;
  delete session.releasedCardId;
  session.lastAt = at;
  scheduleReserved(p);
  settleWrap(p);
  session.shownAt = currentCard(p) ? at : null;
}

function putAsideCards(s: State, forms: Set<string>) {
  const p = s.practice;
  const kept = p.cards.slice(0, p.index + 1);
  const owed = pendingWork(kept);
  for (const card of p.cards.slice(p.index + 1)) {
    const work = owed.find(w => closesWork(w, card));
    // Removing another expression can take away a spacer. The scheduler will
    // place this same reserved card again after the gap or during wrap-up.
    if (work?.reservation && kept.length - kept.indexOf(work.opener) - 1 < RECALL_GAP) continue;
    if (work || !matchesForms(card, forms)) kept.push(card);
    else if (!card.purpose && !card.followUpTo && !catalogue.some(seed => seed.id === card.id))
      s.pending.push(card);
  }
  p.cards = kept;
}

function detachReservation(p: Practice, work: PracticeWork, skipLesson = false) {
  const i = p.cards.findIndex(card => card.id === work.opener.id);
  if (i < 0) throw new Error('Missing opener for reinforcement');
  const opener = { ...p.cards[i] };
  if (work.reservation) delete opener[work.reservation];
  if (opener.kind === 'lesson' && skipLesson && work.form !== null) opener.skippedLessonForms = [...(opener.skippedLessonForms ?? []), work.form];
  p.cards[i] = opener;
}

/** A miss can borrow a lesson, refresh, or correction. Remove the miss's link
 * while keeping the other source's recall, including a cue lent to a lesson. */
function detachSharedWork(p: Practice, opener: QueuedCard, work: PracticeWork, attemptId: string) {
  const sourceId = workAttemptId(work);
  opener.sharedWork = opener.sharedWork?.filter(item => item.form !== work.form || item.attemptId !== sourceId);
  if (sourceId !== attemptId) return;
  work.opener.reinforcedFor = work.opener.reinforcedFor?.filter(item => item.attemptId !== attemptId);
  const closer = reservedCard(work);
  if (closer?.sourceAnswerId === attemptId && work.opener.kind === 'lesson') {
    delete closer.sourceAnswerId;
    const scheduled = p.cards.find(card => card.id === closer.id);
    if (scheduled) delete scheduled.sourceAnswerId;
  }
}

type RetryChoice = RetryJudgment['choice'];

/** Feedback can arrive during the gap. Identify the obligation in the played prefix,
 * including a retry already placed farther ahead. Once its closer is answered, a
 * subsequent miss owns its own decision. */
function applyRetryChoice(s: State, attempt: Attempt, requested: RetryChoice | undefined,
  proposal: (RecallProposal & { writing: CardWriting }) | null, at: string, outbox: PracticeOutbox): RetryChoice {
  const p = s.practice;
  const session = p.session;
  if (!session || session.ended || attempt.flagged || (!proposal && requested !== 'release')) return 'keep';
  const played = p.cards.slice(0, p.index + Number(!!p.result));
  const index = played.findIndex(c => c.id === attempt.card.id);
  if (index < 0) return 'keep';
  const opener = played[index];
  const open = pendingWork(played).filter(hasExpression);
  const work = open.find(w => matchesForms(attempt.card, new Set(workForms(w))) &&
    (w.opener === opener || (played.indexOf(w.opener) < index &&
      opener.sharedWork?.some(item => item.form === w.form && item.attemptId === workAttemptId(w)))));
  const sourceId = work && workAttemptId(work);
  // An answer since this one has joined the same work. Its feedback takes precedence.
  if (work && played.slice(index + 1).some(card => card.sharedWork?.some(item =>
    item.form === work.form && item.attemptId === sourceId))) return 'keep';
  const shown = currentCard(p);
  const prior = work && reservedCard(work);
  const lapse = work && sourceId && lapseFor(p, { form: work.form, attemptId: sourceId });
  const focusing = !!proposal && 'parts' in proposal;
  if (requested === 'focus' && !focusing) return 'keep';
  if (focusing && (work?.reservation !== 'retry' || prior?.id === shown?.id)) return 'keep';

  // Validate the entire proposal against the current deck before releasing anything.
  // A kept retry may already track the shorter expression. Reserving it twice
  // would give two Skip controls the same form and source answer.
  const otherWork = open.filter(w => w !== work || requested !== 'focus');
  const recent = recentPracticePrompts(s);
  const prepared: { callback: WrittenRecall; card: QueuedCard }[] = [];
  const callbacks = !proposal ? [] : focusing
    ? proposal.parts.map(part => ({ ...part, writing: proposal.writing })) : [proposal];
  for (const callback of callbacks) {
    if (!usableCallback(attempt.card, callback, outbox, requested === 'contrast')) continue;
    if (repeatsRecall(callback.form, callback.recall, recent)) continue;
    const card = correctionCard(attempt, callback, focusing);
    if (retiredCard(card, outbox) || blockedByCorrection(card, outbox.corrections()) || restsToday(card, outbox.skippedForms())) continue;
    if (focusing && otherWork.some(w => matchesForms(card, new Set(workForms(w))))) continue;
    prepared.push({ callback, card });
  }
  if (focusing && !prepared.length) return 'keep';
  const { card: correction, callback } = prepared[0] ?? {};
  const sameTarget = !!correction?.retryOf;
  // Older feedback could suggest a same-form callback without a retry decision.
  // An explicit keep preserves the existing retrieval.
  if (requested === 'keep' && sameTarget) return 'keep';
  let choice = requested ?? 'keep';
  if (choice === 'contrast' && (outbox.retiredForms().has(attempt.answer) || !work || !sameTarget ||
      (lapse && variantCount(p, lapse.form) >= VARIANTS_PER_WORD))) return 'keep';

  function withdrawRetry() {
    if (!work) return;
    if (work.reservation === 'retry' && prior) {
      detachReservation(p, work);
      p.cards = p.cards.filter((card, i) => i <= p.index || card.id !== prior.id);
      if (shown?.id === prior.id) session!.releasedCardId = shown.id;
      return;
    }
    detachSharedWork(p, opener, work, attempt.id);
  }

  if (choice === 'release' || choice === 'focus') {
    withdrawRetry();
    if (lapse) {
      lapse.released = true;
      lapse.pending = [];
    }
    if (!work) choice = 'keep';
    if (!correction || sameTarget) return choice;
  }
  if (!correction || !callback) return choice;
  // A completed, skipped or flagged retry cannot be reopened by feedback.
  if (sameTarget && !work) return 'keep';
  if (sameTarget && work) {
    // Its card is already in front of the learner. Only an unseen reservation can be replaced.
    if (work.reservation === 'retry' && prior?.id === shown?.id) return 'keep';
    if (work.reservation === 'retry' || choice === 'contrast') withdrawRetry();
    else return choice; // The ordinary same-form correction already has a shared closer.
  }
  // The plain retry and the corrected cue share the same gap. A contrast gets
  // its own slot even when the plain retry was sharing another source's closer.
  const owner = p.cards[index];
  owner.attemptId = attempt.id;
  if (lapse && sameTarget) {
    if (work?.reservation === 'retry' && sourceId) correction.sourceAnswerId = sourceId;
    lapse.sourceAnswerId = correction.sourceAnswerId!;
    if (callback.form === lapse.form) delete lapse.sharedForm;
    else lapse.sharedForm = callback.form;
    if (choice === 'contrast' || (callback.form === lapse.form && /\p{Script=Han}/u.test(callback.recall.prompt) &&
        callback.recall.prompt.includes('____') && variantCount(p, lapse.form) < VARIANTS_PER_WORD)) {
      lapse.variants.push({ ...callback.recall, writing: callback.writing, answer: callback.form });
      lapse.pending = lapse.pending.filter(id => id !== attempt.id);
      correction.wordVariant = true;
    }
  }
  const others = sameTarget && choice === 'contrast' ? [] : otherWork.filter(w => w !== work || !sameTarget);
  for (const [i, item] of prepared.entries()) {
    const reserved = reserveReinforcement(p, owner, attempt.id, i === 0 ? 'followUp' : 'secondFollowUp', item.card, others);
    if (reserved) outbox.events.push(callbackEvent(session, attempt, item.callback, reserved, at));
  }
  putAsideCards(s, new Set(prepared.flatMap(item => expressionForms(item.card))));
  scheduleReserved(p, p.index + Number(!!shown));
  return choice;
}

/** Spacing and sentence punctuation are not part of a typed recall. */
const normalized = (text: string) => text.normalize('NFKC').replace(/[\s。．.，,！!？?、“”"'「」]/g, '');
function recallForms(card: QueuedCard) {
  return [card.answer, ...(card.accepted ?? [])];
}
function matchedAnswerForm(card: QueuedCard, answer: string) {
  if (card.kind === 'revision') return recallForms(card).find(form => form === answer.trim());
  const typed = normalized(answer);
  return recallForms(card).find(form => normalized(form) === typed);
}

/** Only expose part identifiers before an answer. The browser never needs the
 * expected or accepted forms to decide which card text can be looked up. */
function practiceLookupParts(card: QueuedCard, answered: boolean): string[] | undefined {
  if (card.kind === 'read') return card.readRevealed ? undefined : [];
  if (answered || card.kind === 'lesson' || card.kind === 'reminder' || card.refreshChoice) return;
  if (card.kind === 'refresh') return refreshTargetRanges(card.prompt, card.answer).length ? ['prompt'] : [];
  // A meaning-choice card can give away its English answer through a gloss
  // even when the answer itself never appears in the Chinese cue.
  if (card.kind === 'choice' && !/\p{Script=Han}/u.test(card.answer)) return [];
  const answers = recallForms(card).map(normalized).filter(Boolean);
  const safe = (text: string) => {
    const visible = normalized(text);
    return !answers.some(form => visible.includes(form));
  };
  const parts = safe(card.prompt) ? ['prompt'] : [];
  card.teaching?.forEach((beat, i) => beat.parts.forEach((part, j) => {
    if (safe(part.text)) parts.push(`teaching-${i}-${j}`);
  }));
  return parts;
}

function matchesPaste(doc: ReadingState['imports'][number], pasted: ReturnType<typeof extractArticle>) {
  return doc.title === pasted.title && doc.paragraphs.length === pasted.paragraphs.length &&
    doc.paragraphs.every((p, i) => p.text === pasted.paragraphs[i].text && p.kind === pasted.paragraphs[i].kind) &&
    !legacyImportWarning(doc);
}

function refreshAttempt(id: string, card: QueuedCard, practiceVisitId: string): Attempt {
  // Keep the learner's response with the sentence they saw. The reserved cloze belongs to the session.
  const { followUp, ...opening } = card;
  if (!opening.refreshChoice) throw new Error('Missing refresh choice');
  return { id, practiceVisitId, card: opening, answer: opening.refreshChoice, result: { correct: null, feedback: '' } };
}

function completePracticeCard(s: State, at: string) {
  finishCard(s.practice, new Date(at));
}

async function mutate(
  s: State,
  a: Action,
  backend: Backend,
  reviewImport: ReturnType<typeof createImportReviewer>,
  outbox: Outbox,
  onChatText?: (text: string) => void,
) {
  const now = new Date().toISOString();
  if (s.practice.pendingRecall &&
      ['practice', 'wrapPractice', 'answer', 'reveal', 'next', 'skipExercise', 'skipForToday', 'contrastFeedback', 'withdrawAdmission', 'flagExercise', 'refreshChoice'].includes(a.type))
    throw new JournalConflict('Your submitted answer is waiting for tutor feedback.');
  // Older tabs can still retry a whole-reading save, including one with a receipt.
  if (a.type === 'saveReading') return;
  if (a.type === 'externalLearningMoment') {
    const since = new Date(Date.parse(now) - momentWindowMs).toISOString();
    if (outbox.recentExternalMoments(since, now).some(previous => sameLearningMoment(a, previous))) {
      activityOutcome('Already saved');
      return;
    }
    const detail = ['“' + a.learnerQuote + '”', a.difficulty];
    if (a.tutorFeedback) detail.push('ChatGPT feedback · ' + a.tutorFeedback);
    appendSaved(s, { id: a.id, savedAt: now, kind: 'Note', title: a.title, detail: detail.join('\n\n'), source: 'External tutor · ChatGPT',
      triage: { status: 'pending', requestId: a.id } });
    outbox.events.push({
      id: a.id, at: now, kind: 'externalLearningMoment', surface: 'externalTutor', ref: a.id, text: a.learnerQuote,
      context: { source: 'ChatGPT', forms: a.forms, difficulty: a.difficulty, explicitSave: a.explicitSave, tutorSaid: a.tutorFeedback },
    });
    return;
  }
  if (a.type === 'retryExternalTriage') {
    const note = s.saved.find(item => item.id === a.noteId);
    if (!note?.triage) throw new JournalConflict('This note has no tutor review.');
    if (note.triage.status === 'failed') note.triage = { status: 'pending', requestId: a.id };
    return;
  }
  if (a.type === 'readingPosition') {
    applyReadingPosition(s.reading, a.documentId, a.paragraphId, now, a.setBookmark);
    return;
  }
  s.notice = '';
  switch (a.type) {
    case 'capture':
      if (a.captureIntent === 'keep' || a.photoPath) return keepCapture(s, a, outbox, now);
      if (isReadingLink(a)) return;
      return handleHomeCapture(s, backend, a, outbox, undefined, onChatText);
    case 'photoSeen':
    case 'photoReply':
    case 'retryPhoto':
    case 'photoLink': {
      const item = s.saved.find(row => row.id === a.photoId);
      if (!item?.photo || !item.attachmentId || deletedPiece(s.board, 'saved', item.id))
        throw new JournalConflict('This photo is unavailable.');
      const photo = item.photo;
      if (a.type === 'photoSeen') {
        photo.revisit = false;
        return;
      }
      if (a.type === 'photoReply' || a.type === 'retryPhoto') {
        requestReply(photo, a);
        if (a.type === 'photoReply') outbox.events.push({
          id: a.id, at: now, kind: 'capture', surface: 'home', ref: item.id, text: a.text,
          context: { attachmentId: item.attachmentId, focus: a.focus, after: a.after },
        });
        return;
      }
      const turn = photo.turns.find(t => t.id === a.turnId);
      if (!turn?.word) throw new JournalConflict('This word is unavailable.');
      // Unlinking only changes the illustration. Reattaching it is not another admission.
      turn.linked = a.linked;
      if (!a.linked || turn.wordId) return;
      const { form, ...content } = turn.word;
      const { description, transcription } = turn.imageEvidence;
      const context = ['Photo: ' + description, transcription, turn.reply].filter(Boolean).join('\n');
      // Save this particular usage. Never assume two senses match just because the form does.
      const intake: WordIntake = { id: a.id, requestId: a.id, text: form, context, intent: 'save', history: [], status: 'pending' };
      finishWord(intake, s.saved, { kind: 'ready', saveRequested: true, explanation: turn.reply,
        words: [{ title: form, ...content, sense: 'occurrence', reuseId: null, alternative: null }] }, outbox.sensesFor);
      s.wordIntakes.push(intake);
      turn.wordId = savedOf(s, intake)[0].id;
      outbox.events.push({ id: a.id, at: now, kind: 'addWord', surface: 'home', text: form, ref: item.id,
        context: { context, intent: 'save', photoTurnId: turn.id, attachmentId: item.attachmentId, focus: turn.focus } });
      await judgeReusedSave(s, intake, form, outbox);
      return;
    }
    case 'addWord': {
      // Adding a word by name is an explicit save.
      outbox.events.push({ id: a.id, at: now, kind: 'addWord', surface: 'home', text: a.text, context: { context: a.context, intent: 'save' } });
      addWord(s.wordIntakes, s.saved, a, 'save', { sensesFor: outbox.sensesFor });
      const intake = s.wordIntakes.at(-1)!;
      if (intake.status === 'ready') {
        const reply = await judgeReusedSave(s, intake, a.text, outbox);
        if (intake.switchTo) recordWordOutcome(s, intake, reply);
      }
      return;
    }
    case 'switchWordSense': {
      const item = switchWordSense(s.wordIntakes, s.saved, a, outbox.sensesFor);
      outbox.switchedForm = item.title;
      const message = s.tutor.findLast(m => m.role === 'assistant' && m.wordIntakeId === a.intakeId);
      if (message) message.text = intakeReply(describeSaved(item), outbox.admitted().has(item.title) ? [item.title] : []);
      return;
    }
    case 'clarifyWord':
    case 'retryWord':
      return resumeWord(s.wordIntakes, a);
    case 'newThread': {
      s.threads.push({ id: a.id, title: a.title.trim(), source: a.source, turns: [], quickChatAt: a.quick ? now : undefined });
      if (!a.quick) s.activeThreadId = a.id;
      return;
    }
    case 'selectThread': {
      const selected = selectedThread(s, a);
      if (a.quick) {
        selected.quickChatAt = now;
        delete selected.hiddenFromBar;
      } else s.activeThreadId = selected.id;
      return;
    }
    case 'closeQuickChat': {
      const thread = s.threads.find(t => t.id === a.threadId);
      if (!thread) return; // Another device already closed this empty chat.
      if (!thread.quickChatAt) throw new JournalConflict('This conversation does not belong to the chat bar.');
      // Older clients still require a default thread, even in an empty journal.
      if (thread.turns.length || thread.id === 'first' || s.threads.length === 1) {
        thread.hiddenFromBar = true;
      } else {
        s.threads = s.threads.filter(t => t.id !== thread.id);
        if (s.activeThreadId === thread.id) s.activeThreadId = s.threads[0].id;
      }
      return;
    }
    case 'importReading': {
      const url = articleUrl(a.url);
      // A browser capture can be a selection. URL-only imports must still open the full article.
      const previous = s.reading.imports.findLast(entry => entry.sourceUrl === url.href && entry.importMethod !== 'extension');
      let document = previous;
      if (a.pastedText !== undefined) {
        if (a.acceptPreview) throw new ImportError(400, 'Choose either the fetched preview or pasted article text.');
        if (!a.pastedText.trim()) throw new ImportError(422, 'Paste the article text before importing.');
        const pasted = extractArticle(a.pastedText, 'text/plain', url);
        document = s.reading.imports.findLast(entry =>
          entry.sourceUrl === url.href && matchesPaste(entry, pasted)
        );
        if (!document) {
          document = { ...pasted, importMethod: 'paste', id: previous ? randomUUID() : pasted.id };
          s.reading.imports.push(document);
        }
      } else if (a.acceptPreview || !document || legacyImportWarning(document)) {
        document = await reviewImport(url, a.acceptPreview);
        if (previous && matchesPaste(previous, document)) return { documentId: previous.id };
        // Keep earlier snapshots intact so their notes retain their original anchors.
        if (previous) document = { ...document, id: randomUUID() };
        s.reading.imports.push(document);
      }
      return { documentId: document.id };
    }
    case 'importPdf': {
      const paragraphs = a.paragraphs.map(p => p.trim()).filter(Boolean);
      checkReadingSize(paragraphs);
      if (!paragraphs.some(p => /[\p{L}\p{N}]/u.test(p)))
        throw new ImportError(422, 'No readable text was found in this PDF.');
      const documentId = 'pdf-' + a.fingerprint;
      if (!s.reading.imports.some(doc => doc.id === documentId)) {
        s.reading.imports.push({
          id: documentId, kind: 'PDF', importMethod: 'pdf', title: a.title,
          paragraphs: paragraphs.map((text, i) => ({ id: 'p' + (i + 1), text })),
        });
      }
      return { documentId };
    }
    case 'captureMessage': {
      const place = resolveMessageSelection(s, a.selection);
      const { source, start, end, sentence, author } = place;
      const { quote } = a.selection;
      const existing = s.saved.find(({ id, message }) => message && !deletedPiece(s.board, 'saved', id) &&
        message.source.kind === source.kind && message.source.messageId === source.messageId &&
        (source.kind !== 'chat' || message.source.kind === 'chat' && message.source.threadId === source.threadId) &&
        message.start === start && message.end === end);
      const origin = source.kind === 'chat' ? 'Chat' : 'Tutor';
      if (existing) {
        if (a.note) {
          existing.detail = [existing.detail, a.note].filter(Boolean).join('\n');
          logActivity(s, 'Added a note to ' + quote, origin);
        }
        return;
      }
      s.saved.push({ id: a.id, kind: 'Message', title: quote, detail: a.note ?? '', source: sentence, savedAt: now, message: place });
      outbox.events.push({ id: a.id, at: now, kind: 'capture', surface: source.kind, ref: a.id, text: quote,
        context: { sentence, author } });
      logActivity(s, 'Saved from ' + origin + ' · ' + quote, origin);
      return;
    }
    case 'capturePractice': {
      const { quote, text } = a.selection;
      const { place } = outbox.resolveSelection(a.selection);
      const existing = s.saved.find(({ id, practice, source }) =>
        practice && !deletedPiece(s.board, 'saved', id) && source === text &&
        practice.visitId === place.visitId && practice.cardId === place.cardId &&
        practice.part === place.part && practice.start === place.start && practice.end === place.end);
      if (existing) {
        if (a.note) {
          existing.detail = [existing.detail, a.note].filter(Boolean).join('\n');
          logActivity(s, 'Added a note to ' + quote, 'Practice');
        }
        return;
      }
      s.saved.push({ id: a.id, kind: 'Practice', title: quote, detail: a.note ?? '', source: text, savedAt: now, practice: place });
      outbox.events.push({ id: a.id, at: now, kind: 'capture', surface: 'practice', ref: a.id, text: quote,
        context: { sentence: place.sentence } });
      logActivity(s, 'Saved from practice · ' + quote, 'Practice');
      return;
    }
    case 'captureReading': {
      const { anchor } = a;
      resolveAnchor(s, anchor);
      const existing = s.annotationThreads.find(({ id, anchor: other }) =>
        !deletedPiece(s.board, 'annotation', id) && other.surface === anchor.surface && other.ownerId === anchor.ownerId &&
        other.startId === anchor.startId && other.startOffset === anchor.startOffset &&
        other.endId === anchor.endId && other.endOffset === anchor.endOffset
      );
      if (existing?.capturedAt && !a.note) return;
      const activity = existing?.capturedAt ? 'Added a note to a passage from ' : 'Saved a passage from ';
      const thread: AnnotationThread = existing ?? { id: a.id, anchor, messages: [] };
      const at = new Date().toISOString();
      thread.capturedAt ??= at;
      if (a.note) thread.messages.push({ id: a.id, role: 'user', text: a.note, at });
      if (!existing) s.annotationThreads.push(thread);
      if (!existing?.capturedAt)
        outbox.events.push({ id: a.id, at, kind: 'capture', surface: 'read', ref: thread.id, text: anchor.quote });
      if (a.note)
        outbox.events.push({ id: a.id + '-note', at, kind: 'annotation', surface: 'read', ref: thread.id, text: a.note, context: { respondingTo: anchor.quote } });
      const reference = annotationReference(s, thread);
      logActivity(s, activity + reference.label, reference.label, reference);
      return;
    }
    case 'annotate': {
      const anchor = anchorForQuote(s, 'read', a.documentId, a.paragraphId, a.quote);
      return postAnnotation(
        s,
        { ...a, type: 'annotationPost', anchor, message: a.text, askTutor: false },
        backend,
        outbox,
      );
    }
    case 'annotationPost':
      return postAnnotation(s, a, backend, outbox);
    case 'chat':
    case 'reflect': {
      const targeted = a.type === 'chat' && a.target === 'thread';
      const thread = targeted ? s.threads.find(t => t.id === a.threadId) : activeThread(s);
      if (!thread || s.board.deletedGroups.includes('chat:' + thread.id)) throw new JournalConflict('This chat is unavailable.');
      if (!targeted && a.threadId && a.threadId !== thread.id) throw new JournalConflict('The selected conversation changed.');
      if (a.type === 'chat' && a.expectedLastTurnId !== undefined && a.expectedLastTurnId !== (thread.turns.at(-1)?.id ?? null))
        throw new JournalConflict('This conversation has a new turn. Read it before sending.');
      if (a.type === 'chat' && thread.quickChatAt) {
        if (!thread.turns.length && !thread.source && thread.title === 'New chat') thread.title = quickChatTitle(a.message) || 'Shared image';
        thread.quickChatAt = now;
      }
      const messageSource = thread.quickChatAt ? thread.title : a.source;
      const source = thread.source || messageSource;
      const imported = s.reading.imports.find(entry => entry.id === source);
      const discussion = imported ? readingSource(s.reading, imported.id) : undefined;
      if (a.type === 'reflect') return reflect(s, backend, discussion ?? a.source, outbox);
      const reply = await backend.friend({
        ...context(s, 'ask', a.message, 'chat', discussion ?? source, thread),
        ...await conversationImages(outbox, a.attachmentId, thread.turns.slice(-partnerTurnLimit)),
      }, onChatText);
      outbox.events.push({
        id: a.id, at: now, kind: 'chat', surface: 'chat', ref: thread.id, text: a.message,
        context: { attachmentId: a.attachmentId, topic: thread.title, respondingTo: thread.turns.findLast((m) => m.role === 'assistant')?.text,
          noticeAfter: new Date(Date.now() + CHAT_QUIET_MS).toISOString(), pasted: a.pasted, quick: targeted },
      });
      thread.turns.push(
        { id: a.id, role: 'user', text: a.message, attachmentId: a.attachmentId, source: messageSource },
        { id: randomUUID(), role: 'assistant', text: reply, source: messageSource },
      );
      return;
    }
    case 'tutor': {
      if (a.practiceSelection && a.surface !== 'practice') throw new JournalConflict('Select a word in practice.');
      if (a.messageSelection && (a.surface !== 'tutor' || a.messageSelection.source.kind !== 'tutor'))
        throw new JournalConflict('Select a word in Tutor.');
      if ([a.referenceId, a.captureQuestionId, a.wordReplyTo, a.practiceSelection, a.messageSelection].filter(Boolean).length > 1)
        throw new JournalConflict('Choose one item to reply to.');
      if (a.expectedLastTurnId !== undefined && a.expectedLastTurnId !== (s.tutor.at(-1)?.id ?? null))
        throw new JournalConflict('The Tutor conversation has a new turn. Read it before sending.');
      let origin: Message | undefined;
      let clarification: TurnContext['captureFollowUp'];
      if (a.wordReplyTo) {
        const { intakeId, requestId } = a.wordReplyTo;
        const intake = s.wordIntakes.find(item => item.id === intakeId);
        if (!intake || intake.requestId !== requestId)
          throw new JournalConflict('This word question has changed.');
        if (!a.attachmentId) {
          resumeWord(s.wordIntakes, { type: 'clarifyWord', id: a.id, intakeId, reply: a.message });
          s.tutor.push({ id: a.id, at: now, role: 'user', text: a.message, source: intake.text, sourceLabel: intake.text, wordIntakeId: intakeId, wordRequestId: requestId });
          return;
        }
        // Discuss the picture without treating it as a choice that commits a word.
        if (intake.status !== 'clarify' || !intake.question) throw new JournalConflict('This word no longer needs a reply.');
        clarification = { text: intake.text, question: intake.question };
      }
      if (a.captureQuestionId) {
        const question = s.tutor.find(m => m.role === 'assistant' && m.captureQuestionId === a.captureQuestionId);
        const original = s.tutor.find(m => m.role === 'user' && m.id === a.captureQuestionId);
        if (!question || question.captureResolved || !original)
          throw new JournalConflict('This tutor question is no longer waiting for a reply.');
        if (!a.attachmentId) {
          await handleHomeCapture(s, backend, { id: a.id, text: a.message }, outbox, original);
          question.captureResolved = true;
          return;
        }
        origin = original.captureOriginId ? s.tutor.find(m => m.role === 'user' && m.id === original.captureOriginId) : original;
        if (!origin) throw new Error('Missing original capture');
        clarification = { text: origin.text, question: question.text, previousReply: origin === original ? undefined : original.text };
        question.captureResolved = true;
      }
      let anchor: { source: string; reference?: Reference } | undefined = a.referenceId ? resolveReference(s, a.referenceId, a.source) : undefined;
      if (a.messageSelection) {
        const { author, sentence } = resolveMessageSelection(s, a.messageSelection);
        anchor = { source: 'Selected text: ' + a.messageSelection.quote + '\n' +
          (author === 'learner' ? 'Learner: ' : 'Tutor: ') + sentence };
      }
      if (a.practiceSelection) {
        const { place, card, attemptId } = outbox.resolveSelection(a.practiceSelection);
        const { quote } = a.practiceSelection;
        const source = practiceSubject(quote, place.sentence, card);
        anchor = { source, reference: attemptId ? { kind: 'attempt', id: attemptId, label: 'Practice', quote } : undefined };
      }
      const readingHistory = anchor?.reference?.kind === 'reading'
        ? outbox.readingHistory(anchor.reference.id.split('/')[0]) : undefined;
      const ctx: TurnContext = {
        ...context(s, 'ask', a.message, a.surface, anchor?.source ?? origin?.source ?? a.source),
        readingHistory,
        ...await conversationImages(outbox, a.attachmentId, a.wordReplyTo ? [] : readingHistory ?? s.tutor.slice(-tutorTurnLimit), origin, a.referenceId),
        captureFollowUp: clarification, lookupPractice: outbox.lookupPractice,
      };
      const response = await consult(backend, 'ask', ctx, onChatText);
      outbox.events.push({
        id: a.id, at: now, kind: 'ask', surface: a.surface, ref: a.referenceId ?? anchor?.reference?.id, text: a.message,
        context: { attachmentId: a.attachmentId, respondingTo: ctx.source.slice(0, 600) || undefined, tutorSaid: response.reply },
      });
      s.tutor.push(
        { id: a.id, role: 'user', text: a.message, attachmentId: a.attachmentId, source: ctx.source,
          sourceLabel: a.sourceLabel ?? (clarification ? a.source : undefined), captureOriginId: origin?.id,
          wordIntakeId: a.wordReplyTo?.intakeId, reference: anchor?.reference },
        { role: 'assistant', text: response.reply, source: ctx.source, reference: anchor?.reference },
      );
      if (response.action) {
        outbox.tutorDelivery = { request: a, source: ctx.source, reference: anchor?.reference,
          reply: response.reply, action: response.action };
      }
      return;
    }
    case 'practice':
      return startPractice(s, !!a.continue, outbox);
    case 'wrapPractice': {
      const p = s.practice;
      const session = p.session;
      if (!session || session.id !== a.sessionId || session.ended)
        throw new JournalConflict('This practice session has changed.');
      const shown = currentCard(p);
      session.wrapRequested = true;
      session.lastAt = now;
      // Noticed lessons keep their cues in the event record. Put them in the
      // deck before settleWrap decides whether the session can end.
      for (const recall of availableLessonRecalls(p, outbox)) {
        if (!p.cards.some(c => c.id === recall.id)) p.cards.push(recall);
      }
      if (p.result || shown?.kind === 'refresh' && shown.refreshChoice) {
        completePracticeCard(s, now);
        p.result = null;
      } else if (shown) {
        session.releasedCardId = shown.id;
      } else {
        scheduleReserved(p);
        settleWrap(p);
        session.shownAt = currentCard(p) ? now : null;
      }
      return;
    }
    case 'organizeReadings':
      return organizeReadings(s, a);
    case 'timeZone':
      // Day keys are recomputed from stored instants, so a new zone rewrites no history.
      s.settings.timeZone = a.timeZone;
      return;
    case 'lessOfThisTopic': {
      if (!openWritingEnabled) throw new JournalConflict('Topic preferences are paused.');
      const index = s.attempts.findIndex(attempt => attempt.id === a.attemptId);
      const attempt = s.attempts[index];
      if (attempt?.card.kind !== 'open') throw new JournalConflict('Choose an answered open-writing card.');
      if (attempt.topicPreference) return;
      const ctx = context(s, 'topicPreference', '', 'practice', attempt.card.prompt);
      ctx.previousPrompts = s.attempts.slice(0, index).filter(a => a.card.kind === 'open')
        .slice(-RECENT_OPEN_PROMPTS).map(a => a.card.prompt);
      const description = await consult(backend, 'topicPreference', ctx);
      attempt.topicPreference = { description, at: now };
      outbox.attemptChanges.edited.push(attempt);
      s.practice.topicPreferences = [...(s.practice.topicPreferences ?? []), attempt.topicPreference].slice(-RECENT_TOPIC_PREFERENCES);
      return;
    }
    case 'flagExercise': {
      const attempt = s.attempts.find((x) => x.id === a.attemptId);
      if (!attempt) throw new JournalConflict('This practice answer could not be found.');
      if (attempt.flagged) return;
      attempt.flagged = now;
      outbox.attemptChanges.edited.push(attempt);
      // The flag is the learner's own act on the answer event; priority leaves that answer out.
      outbox.events.push({ id: a.id, at: now, kind: 'flag', surface: 'practice', ref: attempt.id, text: '', targets: attempt.card.targets ?? [] });
      // Withdraw work based on this attempt. A shared refresh or lesson still has its own recall.
      const p = s.practice;
      const source = p.cards.find(card => card.attemptId === attempt.id);
      for (const work of openWork({ ...p, index: p.index + Number(!!p.result) })) {
        const sourceId = workAttemptId(work);
        const closer = reservedCard(work);
        const lapse = p.wordLapses?.find(l => matchesLapse(l, work.form, sourceId));
        if (work.reservation !== 'retry' && source?.sharedWork?.some(item => item.form === work.form && item.attemptId === sourceId)) {
          detachSharedWork(p, source, work, attempt.id);
          if (lapse?.firstMissId === attempt.id) {
            lapse.released = true;
            lapse.pending = [];
          }
          continue;
        }
        if (sourceId === attempt.id && !closer?.sourceAnswerId) {
          work.opener.reinforcedFor = work.opener.reinforcedFor?.filter(item => item.form !== work.form);
          continue;
        }
        if (!closer || (closer.sourceAnswerId !== attempt.id && work.opener.attemptId !== attempt.id &&
            lapse?.firstMissId !== attempt.id)) continue;
        detachReservation(p, work);
        const current = p.cards[p.index];
        p.cards = p.cards.filter((c, i) => i <= p.index || c.id !== closer.id);
        if (current?.id === closer.id && !p.result) completePracticeCard(s, now);
      }
      return;
    }
    case 'undoAdmissionWithdrawal': {
      const session = s.practice.session;
      const undo = availableUndo(session, outbox.learnerWithdrawals);
      if (!session || stale(s.practice, new Date(now), learnerZone(s.settings)) || !undo || undo.withdrawalId !== a.withdrawalId)
        throw new JournalConflict('This removal can no longer be undone here.');
      outbox.events.push({ id: a.id, at: now, kind: 'admissionWithdrawalUndone', surface: 'practice',
        ref: undo.withdrawalId, text: '', targets: [undo.form], context: { sessionId: session.id } });
      delete session.undoRemoval;
      s.notice = 'Undid removal of ' + undo.form + '.';
      return;
    }
    case 'contrastFeedback':
    case 'withdrawAdmission':
    case 'skipExercise':
    case 'skipForToday':
    case 'refreshChoice':
    case 'answer':
    case 'reveal':
    case 'next': {
      const p = s.practice,
        c = p.session ? currentCard(p) : p.cards[p.index];
      if (!c || a.cardId !== c.id) throw new JournalConflict('This exercise changed. Refresh the session.');
      if (a.type === 'next' && a.checkOutcome && (c.kind !== 'refresh' || c.refreshChoice !== 'checked'))
        throw new JournalConflict('Check the meaning before reporting what you remembered.');
      if (a.type === 'skipExercise') {
        if (!p.session || p.result || c.refreshChoice) throw new JournalConflict('This exercise is no longer unanswered.');
        skipExercise(s, c, a.id, now, outbox);
        return;
      }
      if (a.type === 'contrastFeedback') {
        if (!c.contrastPair || p.result || !p.session) throw new JournalConflict('This contrast is no longer waiting.');
        const known = a.response === 'known';
        outbox.events.push({ id: a.id, at: now, kind: known ? 'knownContrast' : 'skip', surface: 'practice',
          ref: c.id, text: '', targets: [], context: { sessionId: p.session.id, contrastPair: c.contrastPair,
            ...(!known && { forms: c.contrastPair }) } });
        // An unfinished lesson never showed its quiz. Don't count that
        // sentence as a previous prompt if the lesson comes back tomorrow.
        if (c.kind === 'lesson') delete c.contrastQuiz;
        if (known) {
          // Free both expressions for unrelated practice, including a request today.
          c.contrastDismissed = true;
          const lesson = p.cards.find(card => card.id === c.followUpTo);
          if (lesson) lesson.contrastDismissed = true;
        } else {
          putAsideCards(s, new Set(expressionForms(c)));
          s.notice = 'Skipped for today.';
        }
        completePracticeCard(s, now);
        return;
      }
      if (a.type === 'withdrawAdmission') {
        const session = p.session;
        if (!session) throw new Error('A practice card needs a session');
        const work = skippableWork(p, c);
        const forms = removalForms(c, p.result ? work : []);
        const form = a.form ?? (forms.length === 1 ? forms[0] : undefined);
        if (!form || !forms.includes(form)) throw new JournalConflict('Choose an expression on the current card.');
        const attemptId = p.result
          ? s.attempts.findLast(attempt => attempt.card.id === c.id)?.id
          : work.find(item => item.form === form)?.attemptId ?? c.sourceAnswerId;
        outbox.events.push({ id: a.id, at: now, kind: 'admissionWithdrawn', surface: 'practice',
          ref: c.id, text: '', targets: [form], context: { sessionId: session.id, cardId: c.id, attemptId: attemptId ?? null } });
        // A submitted card belongs in the played prefix. The retirement pass drops
        // an unanswered card, and releases either card’s outstanding work.
        if (p.result) {
          completePracticeCard(s, now);
          p.result = null;
        }
        session.undoRemoval = { withdrawalId: a.id, form };
        return;
      }
      if (a.type === 'skipForToday') {
        const work = skippableWork(p, c).find(item => item.attemptId === a.attemptId && item.form === a.form);
        if (!work || !p.session) throw new JournalConflict('This expression is no longer waiting for reinforcement.');
        const forms = new Set(workForms(work));
        outbox.events.push({ id: a.id, at: now, kind: 'skip', surface: 'practice', ref: a.attemptId, text: '', targets: [a.form],
          context: { sessionId: p.session.id, cardId: c.id, forms: [...forms] } });
        detachReservation(p, work, true);
        putAsideCards(s, forms);
        if (!p.result) completePracticeCard(s, now);
        s.notice = 'Skipped for today.';
        return;
      }
      if (a.type === 'refreshChoice') {
        if (c.kind !== 'refresh' || c.refreshChoice) throw new JournalConflict('This card is not waiting for a refresh choice.');
        if (!p.session || !c.refresher || !c.followUp) throw new Error('Incomplete refresh card in session');
        c.refreshChoice = a.choice;
        putAsideCards(s, new Set(expressionForms(c)));
        outbox.attemptChanges.append(refreshAttempt(a.id, c, p.session.id));
        outbox.events.push({
          id: a.id, at: now, kind: 'refresh', surface: 'practice', ref: c.id, text: a.choice, targets: c.targets,
          context: {
            choice: a.choice, note: refreshView(c)?.refreshMeaning ?? refreshView(c)?.refresher?.note, sentence: c.prompt, callback: c.refresher.callback, sessionId: p.session.id,
            ...(c.refreshSource ? { refreshSource: c.refreshSource } : {}),
          },
        });
        if (a.choice === 'remembered') completePracticeCard(s, now);
        return;
      }
      if (c.kind === 'refresh') {
        if (a.type !== 'next' || !c.refreshChoice) throw new JournalConflict('Choose how much help you want before continuing.');
        if (c.refreshChoice === 'checked') {
          const attempt = s.attempts.findLast(item => item.card.id === c.id && item.answer === 'checked');
          const checkOutcome = a.checkOutcome ?? 'confirmed';
          if (attempt) {
            attempt.checkOutcome = checkOutcome;
            outbox.attemptChanges.edited.push(attempt);
          } else {
            // Early sessions kept the choice only on the card.
            outbox.attemptChanges.append({ ...refreshAttempt(a.id, c, p.session?.id ?? c.id), checkOutcome });
          }
        }
        completePracticeCard(s, now);
        return;
      }
      if (c.kind === 'lesson') {
        if (a.type !== 'next') throw new JournalConflict('A lesson has nothing to answer.');
        putAsideCards(s, new Set(expressionForms(c)));
        // Only a first vocabulary lesson assigns a graduation policy.
        outbox.events.push({
          id: a.id, at: now, kind: 'lesson', surface: 'practice', ref: c.id, text: '',
          context: {
            purpose: c.purpose ?? null, sessionId: p.session?.id, teaching: c.teaching, firstRecall: c.followUp, sentences: taughtSentences(c.teaching ?? []),
            ...(c.contrastPair ? { contrastPair: c.contrastPair, quiz: c.contrastQuiz } :
              c.correction ? { correction: c.correction, recall: c.correctionRecall } : { graduation: assignPolicy() }),
            ...(c.savedWordId ? { savedWordId: c.savedWordId, savedSenseId: c.savedSenseId } : {}),
            ...(c.externalNoteId && { externalNoteId: c.externalNoteId }),
            ...(c.readingSense ? { readingSense: c.readingSense } : {}),
          },
          targets: c.targets ?? [],
        });
        completePracticeCard(s, now);
        return;
      }
      if (a.type === 'next') {
        if (!p.result) throw new JournalConflict('Answer before continuing.');
        completePracticeCard(s, now);
        p.result = null;
        return;
      }
      if (p.result) throw new JournalConflict('This exercise already has an answer.');
      if (c.kind === 'read') {
        if (a.type === 'reveal') {
          // A past lesson may have saved only a gloss. The local catalog supplies
          // a reading when it can identify one unambiguously.
          c.readCheck.pinyin ??= outbox.catalogReading(c.readCheck.form);
          c.readRevealed = true;
          return;
        }
        if (!c.readRevealed) throw new JournalConflict('Reveal the word before judging it.');
        if (!readResponses.has(a.answer)) throw new JournalConflict('Choose a read-check response.');
        recordAttempt(s, { id: a.id, card: c, answer: a.answer, result: { correct: null, feedback: '' } }, now, outbox);
        return;
      }
      if (c.kind === 'reminder') throw new JournalConflict('This card has been retired.');
      const [previous] = skippableWork(p, c);
      // A missed word callback has its own graded attempt. Its variants cite that
      // miss, while the shared reservation keeps the callback's original Skip link.
      const lapse = lapseFor(p, previous);
      const evidence = c.kind === 'recall' && c.hint && a.translationOpened !== undefined
        ? { translationOpened: a.translationOpened } : {};
      const attemptedCard = previous ? { ...c, sourceAnswerId: lapse?.firstMissId ?? previous.attemptId,
        ...(lapse && c.retryOf && { targets: [lapse.form] }) } : c;
      if (a.type === 'reveal') {
        if (c.kind === 'revision') throw new JournalConflict('Submit a revision before continuing.');
        if (c.kind === 'open') throw new JournalConflict('An open reply has no expected answer to reveal.');
        let hook: RevealHook = { status: 'pending' };
        if (previous) {
          const prior = s.attempts.findLast(attempt => attempt.card.prompt === c.prompt && attempt.result.hook?.status === 'ready');
          hook = prior?.result.hook ?? { status: 'ready', text: c.explanation };
        }
        const attempt: Attempt = { id: a.id, card: attemptedCard, ...evidence, answer: '', result: { outcome: 'revealed', correct: false, feedback: c.answer, hook } };
        recordAttempt(s, attempt, now, outbox, previous);
        return;
      }
      if (c.kind === 'choice' && !c.choices.includes(a.answer))
        throw new JournalConflict('Choose one of the offered expressions.');
      const gradedText = c.kind === 'recall' || c.kind === 'revision';
      const match = gradedText ? matchedAnswerForm(c, a.answer) : undefined;
      if (gradedText && match === undefined) {
        p.pendingRecall = { id: a.id, card: attemptedCard, ...evidence, answer: a.answer, at: now };
        return;
      }
      const correct = c.kind === 'choice' ? a.answer === c.answer : gradedText ? true : null;
      const result: Result = { correct, feedback: correct ? c.answer : c.explanation };
      if (match !== undefined && match !== c.answer) {
        outbox.judgments.push({
          id: randomUUID(), eventId: a.id, at: now, source: 'rule',
          body: { kind: 'valid_alternative', matchedForm: match, reference: c.answer, text: a.answer, correct,
            reason: 'Matched a listed alternative.' },
        });
      }
      const attempt: Attempt = { id: a.id, card: attemptedCard, ...evidence, answer: a.answer, result, ...(gradedText && { gradeSource: 'rule' }) };
      let callback: WrittenCallback | null = null;
      let practiceOutbox: PracticeOutbox = outbox;
      if (correct !== true && !previous && !c.contrastPair) {
        try {
          const response = await consultFeedback(backend, feedbackContext(s, c, a.answer));
          callback = response.callback && !('parts' in response.callback) ? response.callback : null;
          if (callback && 'form' in callback && correct === false)
            callback = usableCallback(c, callback, outbox);
          applyFeedbackText(outbox.observations, attempt, response);
        } catch {
          s.notice = 'Your answer was recorded. Tutor feedback is unavailable for this turn.';
        }
        // An operator review may have withdrawn the proposed callback during feedback.
        practiceOutbox = { ...outbox, ...outbox.currentPracticeInputs() };
      }
      recordAttempt(s, attempt, now, practiceOutbox, previous, callback);
      return;
    }
  }
}

/** The tutor's turn for an intake's outcome. A ready intake's reply is composed by the caller (intakeReply). */
function recordWordOutcome(s: State, intake: WordIntake, reply?: string) {
  let text: string;
  switch (intake.status) {
    case 'clarify':
      if (!intake.question) throw new Error('Missing word question');
      text = intake.question;
      break;
    case 'failed':
      if (!intake.error) throw new Error('Missing word preparation error');
      text = intake.error;
      break;
    case 'ready':
      if (!reply) throw new Error('A ready word needs its reply');
      text = reply;
      break;
    case 'pending':
      throw new Error('Cannot report unfinished word preparation');
  }
  const status = s.tutor.findIndex((m) => m.lookingInto === intake.id);
  if (status >= 0) s.tutor.splice(status, 1);
  s.tutor.push({ role: 'assistant', text, source: intake.text, wordIntakeId: intake.id, wordRequestId: intake.requestId });
}

// Opens a stored body in the current shape; older journal shapes are upgraded in memory.
function upgradeJournalFields(parsed: State & { chat?: Message[] }) {
  parsed.board ??= emptyBoard();
  parsed.wordIntakes ??= [];
  // Before word questions lived in the tutor, unresolved requests appeared above the Home bar.
  for (const intake of parsed.wordIntakes) {
    if ((intake.status === 'clarify' || intake.status === 'failed') &&
        !parsed.tutor.some(m => m.role === 'assistant' && m.wordIntakeId === intake.id && m.wordRequestId === intake.requestId)) {
      recordWordOutcome(parsed, intake);
    }
  }
  parsed.settings ??= {};
  if (!parsed.threads) {
    const turns = (parsed.chat ?? []).map((turn, i) => ({ ...turn, id: 'legacy-turn-' + i }));
    const birds = turns.some((m) => /鸟|bird|Audubon/i.test(m.text));
    parsed.activeThreadId = 'first';
    parsed.threads = [{ id: 'first', title: birds ? 'Birdwatching' : 'Conversation', turns }];
    parsed.reflections = [];
    parsed.activity = [];
    parsed.reading = initialReading();
    parsed.attempts.forEach((a, i) => {
      a.id = 'legacy-attempt-' + i;
    });
    // Old open-answer bubbles duplicated the feedback verbatim. Only link exact matches.
    for (const a of parsed.attempts) {
      if (a.result.correct !== null) continue;
      const message = parsed.tutor.find(
        (m) =>
          !m.reference &&
          m.role === 'assistant' &&
          m.text === a.result.feedback &&
          m.source?.includes(a.card.prompt),
      );
      if (message) {
        message.kind = 'observation';
        message.reference = { kind: 'attempt', id: a.id, quote: a.answer, label: 'Practice' };
        message.text = '';
      }
    }
    delete parsed.chat;
  }
  // Older board observations had only their text, which can repeat across distinct turns.
  parsed.tutor.forEach((message, index) => {
    if (message.kind === 'observation' && message.reference?.kind !== 'reflection') message.id ??= 'legacy-observation-' + index;
    else message.id ??= 'legacy-tutor-' + index;
  });
  if ('documentId' in parsed.reading) delete parsed.reading.documentId;
  parsed.reading.bookmarkedAt ??= {};
  parsed.reading.imports ??= [];
  parsed.reading.finished ??= readingFinishes(parsed.reading);
  if (!parsed.annotationThreads) {
    parsed.annotationThreads = parsed.reading.annotations.map((note) => ({
      id: note.id,
      anchor: anchorForQuote(parsed, 'read', note.documentId, note.paragraphId, note.quote),
      messages: [{ role: 'user', text: note.text }],
    }));
    parsed.reading.annotations = [];
    for (const reflection of parsed.reflections) {
      reflection.takeaways = attachTakeaways(
        parsed,
        reflection.id,
        reflection.threadId,
        reflection.takeaways,
      );
    }
  }
  return parsed;
}

// Replayed cards are copies of history. Only an ungraded submission still needs
// work. Keep its claim and original session for grading, outside the next mix.
function retireReplayDeck(s: State) {
  const { mode, session, pendingRecall, topicPreferences } = s.practice;
  if (mode !== 'Past mistakes') return false;
  if (pendingRecall && !session) throw new Error('Missing session for submitted replay');
  s.practice = { mode: 'Daily mix', cards: [], index: 0, result: null, topicPreferences,
    ...(pendingRecall && session && { pendingRecall: { ...pendingRecall, priorSessionId: session.id } }) };
  return true;
}

function upgrade(body: string): State {
  const parsed = upgradeJournalFields(JSON.parse(body));
  const practice = parsed.practice;
  // Timed sessions kept just one elapsed total. Carry it forward once, on the
  // last known activity day; individual completion times cannot be recovered.
  parsed.practiceTime ??= practice.session?.spent ? [{ at: practice.session.lastAt, seconds: practice.session.spent }] : [];
  // Build vocabulary, removed, taught on its exercise cards. Its deck or session is
  // put away without returning those cards, and its cards left in the queue are dropped.
  parsed.pending = parsed.pending.filter((c) => !c.introduction);
  if ((practice.mode as string) === 'Build vocabulary') parsed.practice = { mode: 'Daily mix', cards: [], index: 0, result: null };
  else if (retireReplayDeck(parsed)) return parsed;
  // Return personal cards from pre-session decks to the regular queue.
  else if (!practice.session && practice.cards.length) {
    const remaining = practice.cards.slice(practice.index + (practice.result ? 1 : 0));
    parsed.pending.unshift(...remaining.filter((c) => !catalogue.some((seed) => seed.id === c.id)));
    parsed.practice = { mode: practice.mode, cards: [], index: 0, result: null };
  }
  return parsed;
}

/**
 * Earlier journal activity as events. Older shapes kept no time for most of it,
 * so those events carry none. Choice attempts get their rule judgment; the
 * model never reads converted history.
 */
function convertHistory(s: State) {
  const out: Pick<Outbox, 'events' | 'judgments'> = { events: [], judgments: [] };
  for (const thread of s.threads)
    thread.turns.forEach((m, i) => {
      if (m.role !== 'user') return;
      const respondingTo = thread.turns.slice(0, i).findLast((t) => t.role === 'assistant')?.text;
      out.events.push({ id: 'history-chat-' + m.id, at: null, kind: 'chat', surface: 'chat', ref: thread.id, text: m.text, context: { topic: thread.title, respondingTo } });
    });
  s.tutor.forEach((m, i) => {
    if (m.role === 'user') out.events.push({ id: 'history-ask-' + i, at: null, kind: 'ask', surface: 'tutor', text: m.text, context: { respondingTo: m.source?.slice(0, 600) } });
  });
  for (const t of s.annotationThreads) {
    if (t.capturedAt)
      out.events.push({ id: 'history-capture-' + t.id, at: t.capturedAt, kind: 'capture', surface: 'read', ref: t.id, text: t.anchor.quote });
    t.messages.forEach((m, i) => {
      if (m.role === 'user')
        out.events.push({ id: 'history-note-' + t.id + '-' + i, at: m.at ?? null, kind: 'annotation', surface: t.anchor.surface, ref: t.id, text: m.text, context: { respondingTo: t.anchor.quote } });
    });
  }
  for (const attempt of s.attempts) {
    out.events.push(answerEvent(attempt, null));
    const kind = attempt.card.kind;
    if ((kind === 'choice' || kind === 'recall') && attempt.card.targets?.length)
      out.judgments.push(choiceJudgment(attempt.id, attempt.result.correct === true, attempt.card.targets, new Date().toISOString(), kind, attempt.gradeSource));
  }
  for (const intake of s.wordIntakes)
    out.events.push({ id: 'history-word-' + intake.id, at: null, kind: 'addWord', surface: 'home', text: intake.text, context: { context: intake.context } });
  return out;
}

/** Saved words are targets the learner chose. */
function syncTargets(db: Store, s: State, pending: JudgmentRecord[] = []) {
  const at = new Date().toISOString();
  const subjects = s.saved.some(item => item.dictionary)
    ? admittedWords([...recordJudgments(db, 'admission'), ...pending], s.wordIntakes, s.saved) : undefined;
  for (const item of s.saved) {
    if (item.kind !== 'Word') continue;
    const subject = subjects?.get(item.title);
    upsertTarget(db, { form: item.title, gloss: item.word?.meaning ?? item.detail, pinyin: item.word?.pinyin ?? null,
      origin: 'saved', at, preferSavedSense: !!item.dictionary && (!subject || subject === item) });
  }
}

/** The zone of the learner's days: the stored one, or the server's (src/practice/day.ts). */
export const zoneOf = (db: Store) => learnerZone({ timeZone: storedZone(db) });

function currentLookupOutcomes(db: Store, reviews = lookupReviews(db), readEvidence?: ReturnType<typeof readingEvidence>) {
  const path = repository.lookupSource(db);
  if ((!path && !readEvidence) || !reviews.length) return [];
  const read = readEvidence ?? readingEvidence(path!);
  return lookupOutcomes(read(), reviews, read.supports);
}

/** Older choice events omitted the options, but the journal kept the card as
 * answered. Recover only that attempt's options, without writing to the record. */
function priorityEvents(db: Store) {
  const byId = new Map(recordEvents(db).map(e => [e.id, e]));
  const missing = new Map([...byId].filter(([, e]) => e.context.kind === 'choice' &&
    e.kind === 'answer' && e.targets.length <= 1 && e.context.choices === undefined && e.at));
  if (missing.size) {
    for (const row of repository.historicalChoices(db)) {
      const event = missing.get(row.id);
      if (event && event.ref === row.cardId && event.context.reference === row.answer && row.choices)
        event.context.choices = row.choices;
    }
  }
  return byId;
}

export function practiceAdmission(db: Store, readEvidence?: ReturnType<typeof readingEvidence>, outcomes?: LookupOutcome[]) {
  const reviews = lookupReviews(db);
  outcomes ??= currentLookupOutcomes(db, reviews, readEvidence);
  const judgmentList = recordJudgments(db, 'admission');
  const legacy = legacySaves(db);
  const intakeGrants = admitted(judgmentList, legacy);
  const learnerWithdrawals = activeWithdrawals(recordEvents(db, 'withdrawals'));
  const allowed = admittedWithLookups(intakeGrants, outcomes, learnerWithdrawals);
  const retired = retiredAdmissionForms(judgmentList, legacy, reviews, allowed, learnerWithdrawals);
  return { allowed, retired, intakeGrants, outcomes, learnerWithdrawals };
}

export function practicePriorities(db: Store, now = new Date(), zone = zoneOf(db), outcomes?: LookupOutcome[]) {
  return prioritiesFrom(db, now, zone, practiceAdmission(db, undefined, outcomes));
}

function prioritiesFrom(db: Store, now: Date, zone: string, admission: ReturnType<typeof practiceAdmission>) {
  const byId = priorityEvents(db);
  const judgmentList = recordJudgments(db);
  const targetList = recordTargets(db);
  if (targetList.some(t => t.origin === 'saved')) {
    const context = practiceContext(db);
    const saved = context.saved ?? [];
    if (saved.some(item => item.dictionary)) {
      const subjects = admittedWords(judgmentList, context.wordIntakes ?? [], saved);
      for (const target of targetList) {
        if (target.origin !== 'saved') continue;
        const subject = subjects.get(target.form) ?? saved.findLast(w => w.kind === 'Word' && w.title === target.form);
        if (!subject?.dictionary || !subject.word) continue;
        target.gloss = subject.word.meaning;
        target.pinyin = subject.word.pinyin;
        if (subject.dictionary.senseId) target.senseId = subject.dictionary.senseId;
      }
    }
  }
  const { allowed, retired, intakeGrants, outcomes } = admission;
  const assessed = admissionFormsByEvent(judgmentList);
  const quiet = new Set(targetList.filter(t => t.origin === 'saved' && !allowed.has(t.form)).map(t => t.form));
  for (const { decision } of outcomes)
    if (!decision.admit && !allowed.has(decision.form)) quiet.add(decision.form);
  const signals = signalsFrom(judgmentList, byId).filter(signal => {
    if (assessed.get(signal.eventId)?.has(signal.form)) return false;
    // Notice also interprets receptive questions as needs. Asking about the
    // meaning of a quiet piece cannot put it back in recall via this route.
    const event = byId.get(signal.eventId)!;
    return !(quiet.has(signal.form) && signal.role === 'needed' &&
      (event.kind === 'ask' || event.kind === 'annotation') &&
      (event.text.includes(signal.form) || String(event.context.respondingTo ?? '').includes(signal.form)));
  });
  const cutoff = Number(meta(db, 'comparison_recall_after') ?? Infinity);
  const { contrasts, recalls } = contrastHistory(signals, zone, byId, cutoff);
  let progress: CorrectionPractice | undefined;
  const corrections = () => progress ??= correctionPractice(targetList, [...byId.values()], signals, retired);
  function states() {
    const ranked = targetStates(targetList, signals, now, zone, allowed, contrasts, retired);
    for (const row of ranked) {
      const form = row.target.form;
      const pending = recalls.get(form);
      if (!row.life && pending) {
        // Use the earliest surviving retirement. Any one graded review covers them all.
        for (const [other, recall] of pending) {
          if (retired.has(other) || knowsPair(corrections().knownContrasts, [form, other])) continue;
          row.comparisonRecall = recall;
          break;
        }
      }
      if (row.purpose === 'teach' && !intakeGrants.has(row.target.form)) {
        const grant = outcomes.find(({ decision }) => decision.admit && decision.form === row.target.form);
        if (grant) {
          const { acceptedSenseId, sentence, pinyin, gloss, contextStart } = grant.encounter;
          row.readingSense = { acceptedSenseId, sentence, pinyin, gloss,
            ...(contextStart !== undefined && { contextStart }),
            ...('source' in grant.encounter && { source: grant.encounter.source }) };
        }
      }
      if (row.readingSense) row.target = { ...row.target, senseId: undefined, pinyin: row.readingSense.pinyin, gloss: row.readingSense.gloss };
    }
    return ranked;
  }
  let skips: ReturnType<typeof exerciseSkipHistory> | undefined;
  const exerciseSkips = () => skips ??= exerciseSkipHistory(byId.values());
  const ranked = () => states().filter(row => row.score > 0).sort((a, b) => b.score - a.score);
  return { states, ranked, exerciseSkips, retired, learnerWithdrawals: admission.learnerWithdrawals, contrasts, corrections };
}

/** The current priority ranking over a journal database, on the learner's days. */
export function priorityOf(db: Store, now = new Date(), zone = zoneOf(db), outcomes?: LookupOutcome[]) {
  return practicePriorities(db, now, zone, outcomes).ranked();
}
/** Forms admitted as targets to teach, derived from the record. */
export function admittedOf(db: Store, pending: JudgmentRecord[] = [], outcomes = currentLookupOutcomes(db),
  pendingEvents: NewEvent[] = []) {
  const withdrawn = activeWithdrawals([...recordEvents(db, 'withdrawals'), ...pendingEvents]);
  return admittedWithLookups(admitted([...recordJudgments(db, 'admission'), ...pending], legacySaves(db)), outcomes, withdrawn);
}

/** Read the original learner evidence, including words hidden from the board. */
export function readAdmissionHistory(db: Store): Pick<State, 'wordIntakes' | 'saved' | 'tutor'> {
  const { wordIntakes, saved, tutor } = upgradeJournalFields(repository.history(db));
  return { wordIntakes, saved, tutor };
}

/** A feedback contrast records the competing answer on the miss, and the new
 * target and cue on its callback. Match the cue even when a word lapse copied
 * it onto another retry. An ordinary recall of the target remains eligible. */
function practiceRetirement(db: Store, retiredForms: Retirement['retiredForms']): Retirement {
  let cues: Set<string> | undefined;
  function retiredContrastCue(answer: string, prompt: string) {
    if (!cues) {
      const retired = retiredForms();
      if (!retired.size) return false;
      const rows = repository.retryCallbacks(db, retired).filter(({ judgment }) =>
        judgment.kind === 'retry' && (judgment.effectiveChoice ?? judgment.choice) === 'contrast');
      cues = new Set(rows.map(row => JSON.stringify([row.form, row.prompt])));
    }
    return cues.has(JSON.stringify([answer, prompt]));
  }
  return { retiredForms, retiredContrastCue };
}

/**
 * Reads a journal file without opening it for work: no background jobs, no
 * writes. For reports over a live journal or a copy.
 */
export function readJournal(path: string) {
  return repository.inspectFile(path, upgrade, upgradeJournalFields, (db, s) => {
    const recorded = hasRecord(db);
    let history: ReturnType<typeof practicePriorities> | undefined;
    const priorities = () => history ??= practicePriorities(db);
    retireReplayDeck(s);
    if (recorded) discardRetiredPractice(s, { ...practiceRetirement(db, () => priorities().retired),
      states: () => new Map(priorities().states().map(row => [row.target.form, row])) });
    const practice = publicPractice(s, s.attempts, () => priorities().learnerWithdrawals);
    discardOldPictures(s);
    return { view: publicState(db, s, engine.mode, practice) };
  });
}

type Scope = 'journal' | 'practice';
type Snapshot = StorageSnapshot & { inputs?: PracticeInputs };
type PracticeView = ReturnType<typeof publicPractice> & { revision: number };
type ActionResult<V> = V & {
  captureResult?: CaptureResult; documentId?: string; selectedThreadId?: string; recallPaused?: true;
};

function practiceReaders(db: Store, path: JournalStorage, practiceReadings?: () => ReadingFor) {
  const readEvidence = readingEvidence(path);
  function practiceInputs(): PracticeInputs {
    // A single card selection can consult priority and admission.
    let skipped: Set<string> | undefined;
    let admissionSnapshot: ReturnType<typeof practiceAdmission> | undefined;
    const admission = () => admissionSnapshot ??= practiceAdmission(db, readEvidence);
    const skippedForms = () => skipped ??= skippedPracticeForms(db, new Date(), zoneOf(db));
    let ranking: ReturnType<typeof practicePriorities> | undefined;
    const priorities = () => ranking ??= prioritiesFrom(db, new Date(), zoneOf(db), admission());
    let states: Map<string, Ranked> | undefined;
    let correctionSnapshot: CorrectionPractice | undefined;
    const corrections = () => correctionSnapshot ??= priorities().corrections();
    return {
      // A lesson on an older observation can carry its own correction and
      // owed recall even without a structured correction on a target row.
      corrections,
      target: form => targetByForm(db, form),
      states: () => states ??= new Map(priorities().states().map(row => [row.target.form, row])),
      skippedForms,
      exerciseSkips: () => priorities().exerciseSkips(),
      retiredChoice: retiredChoices(() => priorities().contrasts, corrections),
      admitted: () => admission().allowed,
      learnerWithdrawals: () => admission().learnerWithdrawals,
      ...practiceRetirement(db, () => admission().retired),
      lookupOutcomes: () => admission().outcomes,
      catalogReading: form => practiceReadings?.()?.(form),
      coolingReadForms: (now, zone) => coolingReadForms(db, now, zone),
      supportsReadCheck: (s, check) => readCheckCandidates(db, readEvidence('read'), new Date(), learnerZone(s.settings), (form, id, taughtAt) => {
        const piece = lessonPiece(s, form, id, taughtAt);
        if (piece) return { meaning: piece.word?.meaning, pinyin: piece.word?.pinyin, senseId: piece.dictionary?.senseId,
          context: encounterOf(s, piece, id => eventById(db, id), 'read') };
      }, new Set(), admission().retired, check).length > 0,
      teachingEncounter: id => teachingEncounter(db, id),
      event: id => eventById(db, id),
      refreshSentences: form => recentRefreshSentences(db, form),
    };
  }

  // Validate the original sources, independent of candidate ordering,
  // newly appended evidence, changing prompt versions and temporary waits.
  function retirement(inputs: PracticeInputs) {
    const flags = repository.flaggedAnswers(db);
    const flaggedTeaching = flaggedIds(db);
    const withdrawals = repository.lastWithdrawals(db);
    return (plan: Selection) => {
      for (const form of plan.forms) {
        if (inputs.retiredForms().has(form) || (withdrawals.get(form) ?? 0) > (plan.cutoff ?? Infinity))
          return 'Withdrawn form or retired admission';
        if (inputs.target(form)?.hosted?.dismissed) return 'Dismissed expression';
        // A held review reserves the same subject the lesson needs. Release
        // older openings so the tutor can introduce the new point instead.
        const pending = inputs.corrections().introductions.get(form);
        if (!requested(plan) && pending && inputs.event(pending.eventId)?.kind === 'chat' &&
            !plan.members.some(m => m.target?.form === form && m.practice?.correction))
          return 'New correction needs a lesson';
      }
      const review = scheduledTarget(plan);
      if (review) {
        const row = inputs.states().get(review.form);
        if (review.stage === 'comparison') {
          const recall = row?.comparisonRecall;
          if (!recall || recall.due !== review.due || !plan.events.includes(recall.eventId) ||
              recall.due > learningDay(new Date(), zoneOf(db))) return 'Comparison recall no longer due';
        } else if (row?.stage !== review.stage || row.life?.due !== review.due)
          return 'Scheduled recall no longer due';
      }
      if (plan.events.some(id => flags.has(id)) || (plan.group.taughtAt !== null && flaggedTeaching.has(plan.group.taughtAt))) return 'Flagged evidence';
      if (!requested(plan) && plan.group.objectives.includes('contrast') &&
          knowsPair(inputs.corrections().knownContrasts, plan.forms)) return 'Learner already knows this contrast';
      for (const member of plan.members) {
        if (member.lookups?.some(lookup => !readEvidence.supports(lookup))) return 'Lookup source flagged or sense changed';
        const target = member.target;
        if (!target) continue;
        const current = inputs.states().get(target.form)?.target;
        if (!current || current.senseId !== target.senseId || current.gloss !== target.gloss || current.pinyin !== target.pinyin) return 'Target sense changed';
        if (target.correction && !isDeepStrictEqual(current.correction, target.correction)) return 'Correction changed';
      }
    };
  }

  return { practiceInputs, retirement };
}

// Evaluate eligibility on a detached deck. Never deal, persist a repair, or wake a worker.
export function inspectSupply(db: Store, path: string, now: Date) {
  const { practiceInputs, retirement } = practiceReaders(db, path);
  const inputs = practiceInputs();
  const { s } = readPracticeStorage(db, practiceContext(db));
  retireReplayDeck(s);
  const p = s.practice;
  const zone = learnerZone(s.settings);
  const rolledOver = rollPracticeDay(p, now, zone);
  const retired = discardRetiredPractice(s, inputs, now);
  const session = stale(p, now, zone) ? undefined : p.session;
  const deck = {
    mode: p.mode, rolledOver, retired, current: !!session && !!currentCard(p) && !p.result && !p.pendingRecall,
    wrappingUp: wrappingUp(p), ended: !!session?.ended, stopped: session?.stopped, failures: session?.failures,
    remaining: session?.ended || !session ? 0 : Math.max(0, p.cards.length - p.index - Number(!!p.result || !!p.pendingRecall)),
    queued: s.pending.length, queueEligible: !!eligibleQueued(s, inputs),
  };
  const pool = { ready: 0, waiting: 0, preparing: 0, retryPending: 0, invalid: 0, holds: {} as Record<string, number> };
  for (const { row, reason, wait } of inspectPool(db, retirement(inputs), planChecks(inputs, s))) {
    if (reason) pool.invalid++;
    else if (!row.card) {
      pool.preparing++;
      if (row.rejection) pool.retryPending++;
    } else if (wait) {
      pool.waiting++;
      pool.holds[wait] = (pool.holds[wait] ?? 0) + 1;
    } else pool.ready++;
  }
  return { day: practiceDay(now, zone), deck, pool };
}

export function initializeJournalStorage(db: Store, timeZone?: string) {
  repository.createJournalTables(db);
  initializePractice(db, () => {
    const s = initial();
    if (timeZone) s.settings = { timeZone };
    return s;
  }, upgrade);
}

export function openJournal(path: JournalStorage, backend: Backend = engine, activity?: ActivityStore, recallLexicon?: () => RecallLexicon,
  practiceReadings?: () => ReadingFor, dictionary?: { catalog: ReaderCatalogStore; growth: ReturnType<typeof startReaderGrowth> }) {
  const catalog = dictionary?.catalog ?? openReaderCatalog(path);
  const historyLookup = catalog.historyLookup;
  const sensesFor = (title: string) => catalog.snapshot().sensesFor(title);
  const { db, previews } = repository.connect(path, activity?.db);
  const reviewImport = createImportReviewer(backend.importReading ?? importArticle,
    backend.mode === 'live' ? judgeImport : undefined, previews);
  const recallShadow = process.env.JOURNAL_TYPED_RECALL_SHADOW === '0' ? undefined
    : backend.recallShadow ?? (backend.mode === 'live' ? runRecallShadow : undefined);
  const { practiceInputs, retirement } = practiceReaders(db, path, practiceReadings);
  initializeJournalStorage(db);
  function read(scope: Scope = 'journal'): StorageSnapshot {
    if (scope === 'practice') return readPracticeStorage(db, practiceContext(db));
    return consistentRead(db, () => {
      const snapshot = readPracticeStorage(db, repository.readBody(db));
      upgradeJournalFields(snapshot.s);
      return snapshot;
    });
  }
  function writeJournal(s: State, revision: number) {
    // New replies need a durable lookup anchor before this revision reaches the browser.
    for (const message of s.tutor) {
      if (message.role === 'assistant') message.id ??= randomUUID();
    }
    repository.writeBody(db, s, revision);
  }
  function record(outbox: Pick<Outbox, 'events' | 'judgments'>) {
    for (const e of outbox.events) {
      appendEvent(db, e);
      // An unplanned expression needs a target row for its later recall to count in priority.
      const recallCallback = e.kind === 'callback' && e.context?.kind !== 'revision';
      if (recallCallback || (e.kind === 'answer' && e.context?.retryOf && /\p{Script=Han}/u.test(e.targets?.[0] ?? ''))) {
        if (!e.at || e.targets?.length !== 1) throw new Error('A reinforced expression needs its time and target');
        upsertTarget(db, { form: e.targets[0], kind: inferredKind(e.targets[0]), origin: 'noticed', at: e.at });
      }
    }
    for (const j of outbox.judgments) addJudgment(db, j);
    if (outbox.events.length) syncTeaching(db);
  }
  createRecordTables(db);
  atomic(db, () => {
    repository.removeLegacyPictures(db);
    const upgrading = repository.predatesCuration(db);
    initializeCuration(db);
    initializeTeaching(db);
    const snapshot = read('practice');
    if (retireReplayDeck(snapshot.s)) writePractice(db, snapshot);
    if (!upgrading) return;
    // The old generator stocked the deck ahead of the learner. Protect the
    // visible card, explicit requests and every closer of a begun sequence.
    const { s } = snapshot;
    const p = s.practice;
    const speculative = (card: QueuedCard) => (!!card.purpose || catalogue.some(seed => seed.id === card.id)) && !card.curation &&
      !firstRecall(card) && !card.retryOf && !card.followUpTo;
    const pending = s.pending.length;
    s.pending = s.pending.filter(card => !speculative(card));
    const removed = discardUnattempted(p,
      p.index + Number(!!currentCard(p) && !p.session?.ended), (card, owed) => !owed && speculative(card));
    if (removed || pending !== s.pending.length) writePractice(db, snapshot);
    if (p.session && !p.session.ended && currentCard(p)) recordServing(db, s, currentCard(p)!, { resumed: true });
  });
  if (!activity) initializeRecallShadows(db);

  // An operator can apply a rejudge between requests, including while a deck
  // is parked. Persist a changed presentation so its card and shownAt stay stable.
  function inspectPractice(scope: Scope) {
    const snapshot = read(scope);
    const inputs = practiceInputs();
    const wasFinished = finished(snapshot.s.practice);
    const shown = currentCard(snapshot.s.practice)?.id;
    const newDay = rollPracticeDay(snapshot.s.practice, new Date(), learnerZone(snapshot.s.settings));
    const changed = discardRetiredPractice(snapshot.s, inputs) || newDay;
    if (changed) presentPracticeCard(snapshot.s, shown, inputs);
    return { snapshot: { ...snapshot, inputs }, changed, wasFinished };
  }
  // Pure polls share a WAL snapshot with their projection. When the deck
  // needs repair, acquire the writer lock and recheck against current inputs.
  function reconciled<T>(scope: Scope, project: (snapshot: ReturnType<typeof inspectPractice>['snapshot']) => T): T {
    const probe = consistentRead(db, () => {
      const { snapshot, changed } = inspectPractice(scope);
      if (!changed) return { value: project(snapshot) };
    });
    if (probe) return probe.value;
    return atomic(db, () => {
      const { snapshot, changed, wasFinished } = inspectPractice(scope);
      if (changed) {
        deal(snapshot.s, snapshot.inputs);
        writePractice(db, snapshot);
        if (!wasFinished) checkSessionEnd(snapshot.s);
        if (!finished(snapshot.s.practice)) void curation.wake('progress');
        if (needsCard(snapshot.s.practice)) practice.wake();
      }
      return project(snapshot);
    });
  }
  function readPractice(scope: Scope = 'practice') {
    return reconciled(scope, snapshot => snapshot);
  }
  function cardView(s: State) {
    const catalog = practiceReadings?.();
    const readings = new Map<string, string | undefined>();
    return practiceCardView(s, (form, targeted) => {
      if (targeted) {
        const target = targetByForm(db,form)?.pinyin;
        if (typeof target === 'string' && target.trim()) return target.trim();
      }
      if (!readings.has(form)) readings.set(form, catalog?.(form));
      return readings.get(form);
    });
  }
  function practiceView({ s, practiceRevision, inputs = practiceInputs() }: Snapshot, attempts: Attempt[]): PracticeView {
    const practice = publicPractice(s, attempts, inputs.learnerWithdrawals,
      cardView(s), () => eligibleQueued(s, inputs) ? 'ready' : curation.availability(hasValidQueued(s, inputs)));
    return { revision: practiceRevision, ...practice };
  }

  function fullView(snapshot: Snapshot) {
    const practice = practiceView(snapshot, snapshot.s.attempts);
    return { ...publicState(db, snapshot.s, backend.mode, practice, historyLookup), practiceRevision: snapshot.practiceRevision,
      revision: snapshot.journalRevision + snapshot.practiceRevision };
  }

  function history(snapshot: Snapshot, query: HistoryQuery, exchanges = exchangeHistory(snapshot.s, messageEvents(db)).historyExchanges) {
    const { s, journalRevision } = snapshot;
    const zone = query.zone ?? learnerZone(s.settings);
    const words = (keys: Set<string>) => historyWords(s, repository.lookupSource(db), historyLookup, keys);
    const page = historyPage({
      board: s.board, saved: s.saved, wordIntakes: s.wordIntakes, attempts: s.attempts,
      reflections: s.reflections, annotationThreads: s.annotationThreads,
      reading: { documents: documentsFor(s.reading), bookmarkedAt: s.reading.bookmarkedAt },
      historyExchanges: exchanges, historyWords: words(new Set()),
    }, { ...query, zone }, words);
    return { ...page, revision: journalRevision };
  }

  function tutorIntake({ id, text, requestId, status, question, suggestions, externalNoteId, error, switchTo }: WordIntake) {
    return { id, text, requestId, status, question, suggestions, externalNoteId, error,
      switchTo: switchTo && { senseId: switchTo.senseId, pinyin: switchTo.pinyin, meaning: switchTo.meaning } };
  }

  // The selection toolbar recognizes the exact occurrence and lets the learner
  // append to an existing note. Practice also compares the displayed card text.
  function savedSelections(items: State['saved']) {
    return items.filter(item => item.message || item.practice).map(({ id, detail, message, practice, source }) => ({
      id, detail,
      message: message && { source: message.source, start: message.start, end: message.end },
      practice: practice && { visitId: practice.visitId, cardId: practice.cardId, part: practice.part,
        start: practice.start, end: practice.end },
      source: practice && source,
    }));
  }

  function photoSession(s: State, id?: string) {
    if (!id) return;
    const item = s.saved.find(save => save.id === id);
    if (!item?.photo || deletedPiece(s.board, 'saved', id)) return null;
    const { turns, ...photo } = item.photo;
    return { id, attachmentId: item.attachmentId,
      photo: { ...photo, turns: turns.map(({ imageEvidence, ...turn }) => turn) } };
  }

  function homeView(snapshot: Snapshot, zone?: string, bookmark = false, photoId?: string, attemptId?: string) {
    const { s, journalRevision, practiceRevision } = snapshot;
    const practice = practiceView(snapshot, bookmark ? [] : recentAttempts(s, attemptId));
    const { historyExchanges, ...rooms } = journalView(db, s, backend.mode, practice);
    return { ...rooms, wordIntakes: s.wordIntakes.map(tutorIntake), savedSelections: savedSelections(s.saved),
      history: history(snapshot, { zone }, historyExchanges),
      ...(photoId && { photoSession: photoSession(s, photoId) }),
      practiceRevision, revision: journalRevision + practiceRevision };
  }

  function getHistory(query: HistoryQuery & {
    photo?: string; note?: string; committed?: string; progress?: string; turns?: string; words?: string; watch?: string; revision?: string;
  }) {
    return consistentRead(db, () => {
      const snapshot = read();
      const { s, journalRevision } = snapshot;
      if (query.photo && query.progress === undefined) return { photoSession: photoSession(s, query.photo) };
      if (query.committed) return { committed: s.saved.some(item => item.id === query.committed) };
      if (query.note) {
        const note = !deletedPiece(s.board, 'saved', query.note) &&
          s.saved.find(item => item.id === query.note && item.kind === 'Note');
        return { note: note ? { title: note.title, source: note.source, detail: note.detail } : null };
      }
      if (query.progress !== undefined) {
        if (query.progress === String(journalRevision)) return null;
        const { historyExchanges, tutorParents, chatParents } = exchangeHistory(s, messageEvents(db));
        // New intakes append. Earlier unresolved requests can be retried or
        // clarified, and their temporary Tutor status can be replaced.
        const watch = new Set(query.watch ? query.watch.split(',').map(Number) : []);
        const wordIntakes = s.wordIntakes.flatMap((item, i) =>
          i >= Number(query.words ?? 0) || watch.has(i) ? [[i, tutorIntake(item)]] : []);
        return { ...history(snapshot, query, historyExchanges),
          photoSession: photoSession(s, query.photo), wordIntakes, tutor: s.tutor.slice(Number(query.turns)),
          tutorParents, chatParents, board: s.board };
      }
      if (query.after && query.revision && query.revision !== String(journalRevision)) {
        // A row can move or disappear between requests. Replace the visible
        // prefix and add a batch at its old boundary in one snapshot.
        return history(snapshot, { ...query, through: query.after, after: undefined, extend: true });
      }
      return history(snapshot, query.after ? { ...query, open: undefined } : query);
    });
  }

  function recentAttempts({ attempts, practice }: State, attemptId?: string) {
    const card = currentCard(practice);
    const current = card && (practice.result || card.refreshChoice) && attempts.findLast(attempt => attempt.card.id === card.id);
    // Keep chronological order even when an action targets an older answer.
    return attempts.filter((attempt, index) =>
      index === attempts.length - 1 || attempt === current || attempt.id === attemptId);
  }

  function recentPracticeView(snapshot: Snapshot, attemptId?: string) {
    const recent = recentAttempts(snapshot.s, attemptId);
    const ids = new Set(recent.map(attempt => attempt.id));
    const observations = snapshot.s.tutor.filter(message => message.kind === 'observation' &&
      message.reference?.kind === 'attempt' && ids.has(message.reference.id));
    return { ...practiceView(snapshot, recent), observations };
  }
  // The first open with a record converts earlier activity. Only events from
  // then on are read by the model.
  if (!meta(db, 'judge_from')) {
    atomic(db, () => {
      const { s } = read();
      record(convertHistory(s));
      syncTargets(db, s);
      setMeta(db, 'judge_from', new Date().toISOString());
    });
  }
  // Only new retirements create work. Keep earlier choices as evidence
  // toward an unfinished pair, including history converted above.
  repository.setInitialEventCursor(db, 'comparison_recall_after');
  // Admission is judged from this version on. Words saved before it were saved under
  // the old rule that every save is studied, until reviewed (src/intake/admission.ts).
  if (!meta(db, 'legacy_admission_ids')) {
    atomic(db, () => {
      if (!meta(db, 'admit_from')) {
        syncTargets(db, read().s);
        setMeta(db, 'admit_from', new Date().toISOString());
      }
      const legacy = legacySaves(db, recordTargets(db));
      setMeta(db, 'legacy_admission_ids', JSON.stringify(legacy.map(t => t.id)));
    });
  }
  syncTeaching(db);
  async function judge(eventId: string, input: AdmissionInput): Promise<JudgmentRecord> {
    const request = withEncounterEvidence(input, recordEvents(db), recordJudgments(db), [eventId], lookupEncounters(path));
    const body = await judgeAdmission(request, backend);
    return { id: randomUUID(), eventId, at: new Date().toISOString(), source: admissionSource(backend.mode), body };
  }
  const receiptPrecedes = (earlier: string, later: string) => repository.receiptPrecedes(db, earlier, later);
  // A deliberate save reverses the learner's withdrawal. Word preparation can
  // finish after another action, so compare the learner actions' receipt order.
  function reopenSavedForms(forms: string[], requestId: string, committed: boolean): NewEvent[] {
    const withdrawn = activeWithdrawals(recordEvents(db, 'withdrawals'));
    return forms.flatMap(form => {
      const ref = withdrawn.get(form);
      if (!ref || (committed && !receiptPrecedes(ref, requestId))) return [];
      return [{ id: randomUUID(), at: new Date().toISOString(), kind: 'admissionWithdrawalUndone' as const,
        surface: 'intake', ref, text: '', targets: [form], context: { requestId } }];
    });
  }
  const judgeFrom = meta(db, 'judge_from')!;
  const modelSource = 'model:' + (process.env.JOURNAL_MODEL || 'gpt-6.2-sol');
  const noticePrefix = backend.mode === 'live' ? modelSource + '/' : 'demo:';
  const noticeSources = noticeSourcesFor(noticePrefix);
  noticeSources.push('rule:covered-chat');
  let tail: Promise<unknown> = Promise.resolve();
  function enqueue<T>(operation: () => T | Promise<T>): Promise<T> {
    const result = tail.then(operation);
    tail = result.catch(() => {});
    return result;
  }

  const background: ActivityStore['background'] = activity?.background ?? ((_kind, _reference, work) => work());
  // Each newly opened position in the prepare-ahead window belongs to the
  // action that made it available. Multiple attempts at that card share its
  // reference, even across a restart or while the learner advances again.
  function practiceSlot(session: Session, index: number) {
    return `${session.id}/${index}`;
  }
  function openSlots(practice: Practice) {
    const slots: string[] = [];
    if (practice.session && needsCard(practice)) {
      const last = wrappingUp(practice) ? practice.cards.length : practice.index + AHEAD;
      for (let index = practice.cards.length; index <= last; index++) {
        slots.push(practiceSlot(practice.session, index));
      }
    }
    return slots;
  }

  let closed = false;
  // Model work runs outside the user action queue. Only its short commit joins
  // the queue, so it sees intervening actions and cannot overwrite a user turn.
  async function explorePhotos() {
    while (!closed) {
      const snapshot = read().s;
      const item = snapshot.saved.find(row => row.photo?.pending && !deletedPiece(snapshot.board, 'saved', row.id));
      if (!item?.photo?.pending) return;
      const { photo, attachmentId, id, source } = item;
      if (!attachmentId) throw new Error('Missing photo attachment');
      const requestId = item.photo.pending.id;
      await background('Explore photo', requestId, async () => {
        let answer: SituationOutput<'photoExplore'> | undefined;
        try {
          const bytes = await fetchAttachment(path, attachmentId);
          answer = await consult(backend, 'photoExplore', photoContext(photo, bytes, source));
        } catch {
          // Keep the original and the unanswered question together for an explicit retry.
        }
        await enqueue(() => {
          if (closed) return;
          atomic(db, () => {
            const { s, journalRevision } = read();
            const current = s.saved.find(row => row.id === id)?.photo;
            if (!current || deletedPiece(s.board, 'saved', id) || !finishPhoto(current, requestId, answer)) {
              activityOutcome('Discarded');
              return;
            }
            writeJournal(s, journalRevision);
            activityOutcome(answer ? 'Applied' : 'Failed');
          });
        });
      });
    }
  }
  async function triageExternalNotes() {
    while (!closed) {
      const note = read().s.saved.find(item => item.triage?.status === 'pending');
      if (note?.triage?.status !== 'pending') return;
      const { requestId } = note.triage;
      const event = eventById(db, note.id);
      if (!event) throw new Error('Missing external tutor event for note ' + note.id);
      const moment = capturedMoment(note.title, event);
      await background('External tutor review', requestId, async () => {
        let decision: SituationOutput<'externalTriage'> | undefined;
        try {
          decision = await consult(backend, 'externalTriage', {
            trigger: 'externalTriage', externalMoment: moment, message: moment.learnerQuote, surface: 'externalTutor',
            source: '', tutorHistory: [], chatHistory: [], saved: [],
          });
        } catch {
          // Capture is already committed. A failed review can be retried from the note.
        }
        await enqueue(() => {
          if (closed) return;
          atomic(db, () => {
            const { s, journalRevision } = read();
            const current = s.saved.find(item => item.id === note.id);
            if (current?.triage?.status === 'pending' && current.triage.requestId === requestId) {
              const at = new Date().toISOString();
              const review = decision;
              current.triage = review ? routeExternalMoment(db, s, event, moment, review, at) : { status: 'failed' as const };
              addJudgment(db, { id: randomUUID(), eventId: event.id, at,
                source: (backend.mode === 'live' ? modelSource : 'demo') + '/' + promptVersions.externalTriage,
                body: review ?? { failed: 'External tutor review failed' } });
              if (current.triage.status === 'done')
                for (const word of current.triage.words) activity?.link('Word intake', word.intakeId);
              writeJournal(s, journalRevision);
              activityOutcome(decision ? 'Applied' : 'Failed');
            } else activityOutcome('Discarded');
          });
        });
        if (decision?.words.length) wakeWords();
      });
    }
  }
  function growWord(item: Item, intake: WordIntake) {
    if (!dictionary || !item.dictionary?.pending || !item.word || item.dictionary.intakeId !== intake.id) return;
    const context = [intake.context, intake.text !== item.title && intake.text].filter(Boolean).join('\n');
    const row = stashDecision(item.id, item.title, item.word, context || undefined, intake.history.map(h => h.reply));
    activity?.link('Dictionary growth', row.id);
    dictionary.growth.stash({
      row,
      finish: receipt => enqueue(() => {
        if (closed) return;
        atomic(db, () => {
          const { s, journalRevision } = read();
          const current = s.saved.find(w => w.id === item.id);
          if (!current?.dictionary?.pending) return;
          delete current.dictionary.pending;
          current.dictionary.senseId = receipt.senseId;
          refreshSavedWords([current], sensesFor);
          writeJournal(s, journalRevision);
          syncTargets(db, s);
          invalidatePractice(db);
        });
        curation.dirty();
      }),
    });
  }

  async function prepareWords() {
    while (!closed) {
      const { s } = read();
      const job = s.wordIntakes.find((item) => item.status === 'pending');
      if (!job) return;
      await background('Word intake', job.requestId, async () => {
        const ctx = taskContext('wordIntake', 'Add word');
        ctx.wordIntake = wordRequest(job, s.saved, sensesFor);
        const repeat = reusableWord(s.saved, job, sensesFor);
        const reuse = repeat?.item;
        let decision: WordDecision | undefined = repeat?.question;
        let failure: string | undefined;
        try {
          if (!reuse && !decision) {
            decision = (await consult(backend, 'wordIntake', ctx)).wordDecision;
          }
        } catch (error) {
          failure =
            error instanceof OfflineWordUnavailable
              ? error.message
              : 'The tutor could not prepare this word. Try again.';
        }
        let explanation: string | undefined;
        let admission: JudgmentRecord | undefined;
        const words = reuse
          ? [{ title: reuse.title, pinyin: reuse.word!.pinyin, meaning: reuse.word!.meaning, example: reuse.word!.example }]
          : decision?.kind === 'ready' && !needsChoice(job, decision) ? decision.words : undefined;
        const explicit = isExplicitSave(job, decision);
        if (words) {
          explanation = reuse ? describeSaved(reuse) : decision!.kind === 'ready' ? decision!.explanation : undefined;
          if (explanation) {
            const sent = eventById(db, job.id)?.context.sent;
            admission = await judge(job.id, {
              explicit,
              forms: words.map((w) => ({ form: w.title, pinyin: w.pinyin, gloss: w.meaning, example: w.example })),
              sent: typeof sent === 'string' ? sent : job.text,
              ...(job.context ? { context: job.context } : {}),
              replies: job.history.map((x) => x.reply),
              explanation,
            });
          }
        }
        await enqueue(() => {
          if (closed) {
            activityOutcome('Discarded');
            return;
          }
          const completed = atomic(db, () => {
            const { s: latest, journalRevision } = read();
            const intake = latest.wordIntakes.find(item => item.id === job.id && item.status === 'pending');
            if (intake?.requestId === job.requestId) {
              if (reuse) {
                const current = latest.saved.find(item => item.id === reuse.id);
                if (current?.dictionary?.senseId !== reuse.dictionary?.senseId) return;
                reuseWord(intake, reuse, repeat.option);
              } else if (decision) {
                try {
                  finishWord(intake, latest.saved, decision, sensesFor);
                } catch {
                  failure = 'The tutor returned an incomplete word. Try again.';
                }
              }
              if (failure) {
                intake.status = 'failed';
                intake.error = failure;
              }
              let reply: string | undefined;
              if (intake.status === 'ready') {
                if (!explanation) throw new Error('A ready word has no explanation');
                const items = savedOf(latest, intake);
                const titles = items.map(item => item.title);
                if (!admission) throw new Error('A ready word has no admission judgment');
                addJudgment(db, admission);
                syncTargets(db, latest);
                invalidatePractice(db);
                if (explicit) {
                  // A retry only prepares the earlier request. The model identifies a
                  // save in the clarification history as a whole, so its first reply
                  // must postdate the withdrawal to establish a new learner decision.
                  const originalSave = intake.externalNoteId ?? intake.id;
                  const saveId = decision?.kind === 'ready' && decision.saveRequested
                    ? intake.firstClarificationId ?? originalSave : originalSave;
                  for (const event of reopenSavedForms(titles, saveId, true)) appendEvent(db, event);
                  // Both actions have committed receipts. A later deletion wins even across a restart.
                  const visibilityRequest = intake.requestId === intake.id ? originalSave : intake.requestId;
                  showSaved(latest.board, items.map(item => item.id), deleted => receiptPrecedes(deleted, visibilityRequest));
                }
                // The practice line names what is admitted now, by this judgment or before.
                const admittedNow = practiceInputs().admitted();
                reply = intakeReply(explanation, titles.filter((title) => admittedNow.has(title)));
              }
              activityOutcome(failure ? 'Failed' : reuse ? 'Reused' : intake.question ? 'Needs clarification' : 'Applied');
              recordWordOutcome(latest, intake, reply);
              writeJournal(latest, journalRevision);
              if (intake.status === 'ready') return { intake, items: savedOf(latest, intake) };
            } else activityOutcome('Discarded');
          });
          if (completed) {
            for (const item of completed.items) growWord(item, completed.intake);
            curation.dirty();
          }
        });
      });
    }
  }
  let noticeTimer: NodeJS.Timeout | undefined;
  let noticeAt: number | undefined;
  function scheduleNotices(at: number) {
    noticeAt = at;
    noticeTimer = setTimeout(notices.wake, Math.max(0, at - Date.now())).unref();
  }

  async function checkChat(events: RecordedEvent[]) {
    const turns = chatTurns(events);
    const last = events.at(-1)!;
    if (!turns.some(turn => turn.learner.some(line => /\p{Script=Han}/u.test(line)))) {
      atomic(db, () => recordChatNotice(db, events, turns, [], 'rule:' + CHAT_NOTICE_SOURCE, new Date().toISOString()));
      return;
    }
    await background('Language notice', last.id, async () => {
      const ctx = taskContext('chatNotice', 'chat');
      ctx.chatNotice = turns;
      let result: SituationOutput<'chatNotice'> | { failed: string };
      try {
        result = await consult(backend, 'chatNotice', ctx);
      } catch (error) {
        result = { failed: String((error as Error)?.message ?? error).slice(0, 200) || 'Chat notice failed' };
      }
      await enqueue(() => {
        if (closed) return activityOutcome('Discarded');
        atomic(db, () => {
          recordChatNotice(db, events, turns, result, noticePrefix + CHAT_NOTICE_SOURCE, new Date().toISOString());
          activityOutcome('failed' in result ? 'Failed' : 'Applied');
        });
      });
    }, { jobLabel: 'Language notice · Chat · ' + last.ref });
  }

  // One worker owns both notice paths and the daily budget. Model calls
  // run off the action queue. Only committing their results takes a turn.
  async function prepareNotices() {
    clearTimeout(noticeTimer);
    noticeAt = undefined;
    while (!closed) {
      if (backend.mode === 'live' && judgedToday(db, zoneOf(db)) >= NOTICE_DAILY_LIMIT) {
        // Parked accounts already wake at learner-local midnight.
        if (typeof path === 'string') scheduleNotices(Date.now() + 60_000);
        return;
      }
      const event = nextUnjudged(db, noticeSources, judgeFrom);
      if (!event) {
        const next = nextChatStretch(db);
        if (!next) return;
        if (next.after > Date.now()) return scheduleNotices(next.after);
        await checkChat(next.events);
        continue;
      }
      const text = reflectionText(db, event);
      if (event.kind === 'reflect' && event.context.chatIds && !/\p{Script=Han}/u.test(text)) {
        atomic(db, () => addJudgment(db, { id: randomUUID(), eventId: event.id, at: new Date().toISOString(),
          source: 'rule:covered-chat', body: {} }));
        continue;
      }
      await background('Language notice', event.id, async () => {
        const forms = recordTargets(db).map((t) => t.form);
        const c = event.context as { respondingTo?: string; tutorSaid?: string; kind?: string; prompt?: string; reference?: string; explanation?: string };
        const request: NoticeRequest = {
          kind: event.kind as NoticeRequest['kind'],
          text,
          respondingTo: c.respondingTo,
          ...(c.tutorSaid && { tutorSaid: c.tutorSaid }),
          exercise: event.kind === 'answer' ? { prompt: c.prompt ?? '', reference: c.reference ?? '', explanation: c.explanation ?? '' } : undefined,
          intended: event.targets,
          knownInText: formsIn(text, forms),
        };
        const ctx = taskContext('notice', event.surface);
        ctx.notice = request;
        let body: SituationOutput<'notice'> | { failed: string };
        try {
          body = await consult(backend, 'notice', ctx);
        } catch (error) {
          body = { failed: String((error as Error)?.message ?? error).slice(0, 200) };
        }
        await enqueue(() => {
          if (closed) {
            activityOutcome('Discarded');
            return;
          }
          atomic(db, () => {
            const at = new Date().toISOString();
            addJudgment(db, { id: randomUUID(), eventId: event.id, at, source: noticeSources[0], body });
            if (!('failed' in body)) recordNoticedTargets(db, { id: event.id, text }, body, at);
            activityOutcome('failed' in body ? 'Failed' : 'Applied');
          });
        });
      });
    }
  }
  // A parked account can wake past both deadlines. Finish due chat
  // notices before freezing the comparison, without holding up serving
  // or waiting for conversations that are still active.
  async function prepareEvidence(passId: string) {
    const chat = nextChatStretch(db);
    if (chat && chat.after <= Date.now()) await notices.wake();
    if (closed) return;
    const source = admissionSource(backend.mode);
    const events = recordEvents(db);
    const judgments = recordJudgments(db);
    const reviews = lookupReviews(db);
    const candidates = lookupCandidates(lookupEncounters(path), reviews, source);
    const plan: LookupReview[] = [];
    for (const encounter of candidates) {
      if (closed) return;
      const body = await activityStep('job', 'Reading admission', async () => {
        const result = await judgeAdmission(lookupRequest(encounter, events, judgments), backend);
        activityOutcome(result.failed ? 'Failed' : 'Judged');
        return result;
      }, { reference: passId });
      plan.push({ encounter, source, at: new Date().toISOString(), body });
    }
    if (!plan.length || closed) return;
    atomic(db, () => {
      // Feedback or an operator review can arrive while the model is working.
      const current = new Map(lookupEncounters(path).map(e => [lookupKey(e), e]));
      const reviewedSince = new Set(lookupReviews(db).slice(reviews.length).map(r => lookupKey(r.encounter)));
      for (const review of plan) {
        const key = lookupKey(review.encounter);
        if (!reviewedSince.has(key) && isDeepStrictEqual(current.get(key), review.encounter)) {
          storeLookupReview(db, review.encounter, source, review.body, review.at);
          invalidatePractice(db);
        }
      }
    });
  }

  // Only the card in front is assigned from the pool.
  function deal(s: State, inputs: PracticeInputs, now = new Date()) {
    const p = s.practice;
    const session = p.session;
    if (!session || session.ended) return;
    const shown = currentCard(p)?.id;
    s.pending = s.pending.filter(card => !waitingCardError(card));
    const bypassed: { decision: string; reason: string }[] = [];
    if (!p.result && !p.pendingRecall) {
      if (!currentCard(p)) {
        scheduleReserved(p);
        placeLessonRecall(s, inputs, false);
      }
      if (!currentCard(p) && !wrappingUp(p) && !session.stopped) {
        const queued = nextQueued(s, inputs);
        const first = owedRecall(s, inputs);
        if (queued && (firstRecall(queued) || !first)) moveQueued(s, queued, now);
        else if (first?.card) p.cards.push(first.card);
        else if (!first) {
          const preferReview = !scheduledOpening(cardsInPracticeDay(p).at(-1));
          const ready = takeReady(db, retirement(inputs), planChecks(inputs, s), bypassed, preferReview);
          if (ready) {
            p.cards.push(ready.card);
            const key = ready.card.purpose === 'material' && writingMaterial(ready.plan)?.source;
            if (key) session.uses[key] = (session.uses[key] ?? 0) + 1;
          } else if (!owedRecall(s, inputs, true)) {
            session.stopped = 'exhausted';
            scheduleReserved(p);
            placeLessonRecall(s, inputs, false);
            if (currentCard(p)) delete session.stopped;
          }
        }
      }
      // Older journals may have explicitly queued exercises. Keep their original IDs and
      // let a reserved recall take the next position once the gap is filled.
      for (let card = nextQueued(s, inputs); card; card = nextQueued(s, inputs)) moveQueued(s, card, now);
    }
    const dealt = currentCard(p);
    if (dealt && dealt.id !== shown && (dealt.retryOf || dealt.kind === 'read')) presentPracticeCard(s, shown, inputs);
    const current = currentCard(p);
    if (!current) {
      if (wrappingUp(p) && !legacySlot(s, inputs)) {
        session.stopped = 'exhausted';
        settleWrap(p);
      }
      return;
    }
    session.shownAt ??= now.toISOString();
    recordServing(db, s, current, {
      day: practiceDay(now, learnerZone(s.settings)), dueAllowed: dueAllowed(cardsInPracticeDay(p)),
      newLessonAllowed: Number(lessonAvailable(p, inputs)), claims: openWork(p).map(w => w.opener.id), bypassed,
    });
  }

  // A skipped or unusable closer leaves its obligation, never its old cue. Reuse the
  // original writers in the same background slot as an unprepared first recall.
  function owedRecall(s: State, inputs: PracticeInputs, sparse = false) {
    const p = s.practice;
    const local = sessionRecalls(p, sparse).find(x => !p.session?.skipped.includes(x.key));
    if (local) return { pick: local };
    if (wrappingUp(p)) return;
    const inPlay = new Set(cardsInPracticeDay(p).flatMap(cardForms));
    const { ids, owed } = inputs.exerciseSkips();
    const available = (key: string, form: string) => !p.session?.skipped.includes(key) &&
      !inputs.skippedForms().has(normalized(form)) && !inPlay.has(form);
    for (const { card, ready } of inputs.corrections().waiting) {
      const needsNewCue = ids.has(card.id) || ((ready || sparse) && exerciseError(card));
      if (!needsNewCue || restsToday(card, inputs.skippedForms()) ||
          p.cards.slice(p.index).some(c => c.followUpTo === card.followUpTo)) continue;
      const key = 'lesson:' + card.followUpTo;
      if (p.session?.skipped.includes(key)) continue;
      const replacement = { followUpTo: card.followUpTo };
      const pick: PracticeSource = card.kind === 'choice'
        ? { key, purpose: 'teach', replacement, contrastLesson: { forms: card.contrastPair, encounter: card.source,
            focus: card.explanation, onlyFirstMet: false } }
        : { key, purpose: 'teach', replacement, correction: card.correction };
      return { pick };
    }
    for (const row of inputs.states().values()) {
      if (row.stage !== 'first') continue;
      const source = describeTarget(row.target);
      if (!available(source, row.target.form)) continue;
      const pick: PracticeSource = { target: row.target, purpose: 'settle', stage: 'first', key: source,
        readingSense: row.readingSense, taughtWith: row.taughtWith };
      const lesson = recordEvents(db).findLast(e => e.kind === 'lesson' && e.targets.includes(row.target.form));
      const switched = lesson?.context.savedSenseId && lesson.context.savedSenseId !== row.target.senseId;
      const card = switched ? undefined : lesson?.context.firstRecall as QueuedCard | undefined;
      if (card && restsToday(card, inputs.skippedForms())) continue;
      return { pick, card: card && !exerciseError(card) && !ids.has(card.id) && !retiredCard(card, inputs) ? card : undefined };
    }
    for (const { form, encounter, readingSense, ...replacement } of owed.values()) {
      const key = 'deferred:' + form;
      if (!available(key, form) || inputs.retiredForms().has(form) || inputs.corrections().heldForms.has(form)) continue;
      const row = inputs.states().get(form);
      if (row?.stage || inputs.target(form)?.hosted?.dismissed) continue;
      const pick: PracticeSource = { key, purpose: 'review', replacement, target: row?.target ?? { form, pinyin: null, gloss: null },
        encounter, readingSense: readingSense ?? row?.readingSense };
      return { pick };
    }
  }
  function legacySlot(s: State, inputs: PracticeInputs) {
    if (!needsCard(s.practice)) return;
    const owed = owedRecall(s, inputs, !currentCard(s.practice));
    return owed?.card ? undefined : owed?.pick;
  }

  async function preparePractice() {
    while (!closed) {
      const { s, inputs } = readPractice();
      const session = s.practice.session;
      if (!session) return;
      const pick = legacySlot(s, inputs);
      if (!pick) {
        if (!currentCard(s.practice) && needsCard(s.practice)) {
          atomic(db, () => {
            const snapshot = readPractice();
            deal(snapshot.s, snapshot.inputs);
            writePractice(db, snapshot);
            checkSessionEnd(snapshot.s);
          });
        }
        return;
      }
      await background('Prepare practice card', practiceSlot(session, s.practice.cards.length), async () => {
        let outcome: Generated;
        try { outcome = await generateCard(s, pick, backend, inputs); }
        catch (failed) { outcome = { failed }; }
        await enqueue(() => {
          if (closed) return;
          atomic(db, () => {
            const snapshot = readPractice();
            const { s: latest, inputs: current } = snapshot;
            if (latest.practice.session?.id !== session.id || legacySlot(latest, current)?.key !== pick.key ||
                retiredSource(pick, current.retiredForms())) return;
            const shown = currentCard(latest.practice)?.id;
            applyGenerated(latest, pick, outcome, new Date(), current);
            presentPracticeCard(latest, shown, current);
            deal(latest, current);
            writePractice(db, snapshot);
            checkSessionEnd(latest);
          });
        });
      });
    }
  }
  function stillOwed(p: Practice, lapse: WordLapse) {
    return !p.session?.ended && openWork({ ...p, index: p.index + Number(!!p.result) })
      .some(work => matchesLapse(lapse, work.form, workAttemptId(work)));
  }

  // Claim one committed miss before calling the tutor. If interrupted, the
  // existing retry still works, and a restart cannot spend twice on that miss.
  async function prepareWordVariants() {
    while (!closed) {
      const job = await enqueue(() => {
        if (closed) return;
        const snapshot = readPractice();
        const { s } = snapshot;
        const p = s.practice;
        // Feedback can provide this very variant, or release the lapse altogether.
        const waiting = new Set(s.attempts.filter(a => a.pendingFeedback).map(a => a.id));
        const lapse = p.wordLapses?.find(l => l.pending.some(id => !waiting.has(id)));
        if (!lapse || !p.session) return;
        const [miss] = lapse.pending.splice(lapse.pending.findIndex(id => !waiting.has(id)), 1);
        writePractice(db, snapshot);
        if (!stillOwed(p, lapse) || s.attempts.find(a => a.id === miss)?.flagged ||
            p.session.wrapRequested || variantCount(p, lapse.form) >= VARIANTS_PER_WORD)
          return { skipped: true } as const;
        const original = originalWordCard(s, lapse);
        const target = targetByForm(db, lapse.form);
        const saved = original.savedWordId ? s.saved.find(item => item.id === original.savedWordId)?.word : undefined;
        const ctx: TurnContext = {
          trigger: 'wordVariant', surface: 'practice', source: '', message: '', tutorHistory: [], chatHistory: [], saved: [],
          wordVariant: { form: lapse.form, original: { ...cueContext(original), explanation: original.explanation },
            gloss: original.readingSense?.gloss ?? original.refreshSource?.gloss ?? saved?.meaning ?? target?.gloss,
            pinyin: original.refreshPinyin ?? original.readingSense?.pinyin ?? saved?.pinyin ?? target?.pinyin,
            previousPrompts: recentPracticePrompts(s) },
        };
        return { ctx, miss, sessionId: p.session.id, firstMissId: lapse.firstMissId };
      });
      if (!job) return;
      if ('skipped' in job) continue;
      await background('Prepare word retry', job.miss, async () => {
        let recall: WordLapse['variants'][number];
        try {
          const { output, writing } = await consultWriter(backend, 'wordVariant', job.ctx);
          recall = { ...output.recall, writing };
        } catch {
          activityOutcome('No variant');
          return;
        }
        await enqueue(() => {
          if (closed) return;
          const snapshot = readPractice();
          const { s } = snapshot;
          const p = s.practice;
          const lapse = p.wordLapses?.find(l => l.firstMissId === job.firstMissId);
          if (p.session?.id !== job.sessionId || !lapse || !stillOwed(p, lapse) || s.attempts.find(a => a.id === job.miss)?.flagged ||
              variantCount(p, lapse.form) >= VARIANTS_PER_WORD || repeatsRecall(lapse.form, recall, recentPracticePrompts(s))) {
            activityOutcome('Discarded');
            return;
          }
          lapse.variants.push(recall);
          writePractice(db, snapshot);
          activityOutcome('Prepared');
        });
      });
    }
  }
  // A receipt reserves the submission. Replays join the same feedback call, and
  // reopening the journal resumes a submission whose grade never committed.
  let shadowJobs = 0;
  const feedbackCalls = new Map<string, Promise<void>>();
  function finishMissFeedback(id: string): Promise<void> {
    const running = feedbackCalls.get(id);
    if (running) return running;
    const task = background('Practice miss feedback', id, () => prepareMissFeedback(id))
      .catch(error => {
        if (!closed) recallLease.release(id);
        feedbackRecovery.wake();
        throw error;
      })
      .finally(() => feedbackCalls.delete(id));
    feedbackCalls.set(id, task);
    return task;
  }

  const recallLease = repository.recallLease(db);
  async function feedbackInput(id: string) {
    while (!closed) {
      const { s } = read('practice');
      const pending = s.practice.pendingRecall;
      if (pending?.id === id) {
        const claim = await enqueue(() => closed ? undefined : recallLease.claim(pending));
        if (!claim || claim === 'timed out') return claim;
        if (claim === 'waiting') {
          await delay(100);
          continue;
        }
        const ctx = feedbackContext(s, pending.card, pending.answer, pending.translationOpened);
        if (pending.card.kind === 'recall') {
          ctx.retryTarget = pending.card.answer;
          if (ctx.callbackAvailable && !skippableWork(s.practice, pending.card).length)
            ctx.partsAvailable = true;
        }
        return ctx;
      }
      const legacy = s.attempts.find(a => a.id === id && a.pendingFeedback);
      if (!legacy?.pendingFeedback) return;
      const ctx = feedbackContext(s, legacy.card, legacy.answer, legacy.translationOpened);
      ctx.retryTarget = legacy.card.answer;
      ctx.callbackAvailable = !!legacy.pendingFeedback.sessionId && s.practice.session?.id === legacy.pendingFeedback.sessionId;
      return ctx;
    }
  }

  async function prepareMissFeedback(id: string) {
    const ctx = await feedbackInput(id);
    if (!ctx) return;
    let response: Awaited<ReturnType<typeof consultFeedback>> | undefined;
    try {
      if (ctx === 'timed out') activityOutcome('Feedback unavailable');
      else response = await consultFeedback(backend, ctx);
    } catch {
      activityOutcome('Feedback unavailable');
    }
    await enqueue(() => {
      if (closed) return;
      const { current, latest, shadowClaimed } = atomic(db, () => {
        let shadowClaimed = false;
        const snapshot = readPractice();
        const { s: latest, inputs } = snapshot;
        const outbox: PracticeOutbox = { ...inputs, events: [], judgments: [], observations: [], attemptChanges: snapshot.changes };
        const current = applyGradedFeedback(latest, id, response, backend, outbox);
        if (current) {
          record(outbox);
          writePractice(db, snapshot);
          appendObservations(outbox.observations);
          if (latest.practice.wordLapses?.some(l => l.pending.includes(id))) activity?.link('Prepare word retry', id);
          if (recallShadow && current.card.kind === 'recall')
            shadowClaimed = observeActivityWrite(() => beginRecallShadow(db, id, recallShadowPolicy.version, !!response)) ?? false;
        }
        return { current, latest, shadowClaimed };
      });
      recallLease.complete(id);
      if (latest.practice.wordLapses?.some(l => l.pending.length)) variants.wake();
      if (needsCard(latest.practice)) practice.wake();
      if (shadowClaimed && recallShadow && current) {
        const { card, answer, translationOpened } = current;
        shadowJobs++;
        setImmediate(async () => {
          try {
            await background(recallShadowJob, id, () =>
              runPracticeRecallShadow(db, recallShadow, id, gradingCue(card, translationOpened), recallForms(card), answer));
          } catch {
            if (db.isOpen) observeActivityWrite(() => interruptRecallShadow(db, id, recallShadowPolicy.version));
            console.warn('Could not record a typed recall shadow result.');
          } finally {
            shadowJobs--;
            if (closed && !activity && !shadowJobs) db.close();
          }
        });
      }
    });
  }

  // The attempt is already recorded. Only the hook waits on the tutor, and
  // it belongs to this attempt even if the same card is replayed meanwhile.
  async function prepareRevealHooks() {
    while (!closed) {
      const { s } = read('practice');
      const attempt = s.attempts.find(a => a.result.hook?.status === 'pending');
      if (!attempt) return;
      await background('Practice reveal hook', attempt.id, async () => {
        const card = attempt.card;
        const targets = card.targets ?? [];
        const ctx = taskContext('reveal', 'practice');
        ctx.reveal = {
          ...cueContext(card), expected: card.answer, explanation: card.explanation,
          targets, encounter: cardEncounter(card),
        };
        let hook: RevealHook;
        try {
          const { reply } = await consult(backend, 'reveal', ctx);
          hook = { status: 'ready', text: reply };
        } catch {
          hook = { status: 'failed' };
        }
        await enqueue(() => {
          if (closed) {
            activityOutcome('Discarded');
            return;
          }
          const snapshot = read('practice');
          const latest = snapshot.s;
          const current = latest.attempts.find(a => a.id === attempt.id);
          if (!current || current.result.hook?.status !== 'pending') {
            activityOutcome('Discarded');
            return;
          }
          current.result.hook = hook;
          if (latest.practice.result && latest.attempts.at(-1)?.id === current.id)
            latest.practice.result = current.result;
          snapshot.changes.edited.push(current);
          writePractice(db, snapshot);
          activityOutcome(hook.status === 'ready' ? 'Applied' : 'Failed');
        });
      });
    }
  }
  // Model work runs outside the user action queue; see prepareWords.
  function worker(task: () => Promise<void>) {
    let running: Promise<void> | undefined;
    let again = false;
    const wake = () => {
      if (closed) return;
      again = true;
      return running ??= new Promise<void>(resolve => setImmediate(resolve)).then(async () => {
        try {
          while (again && !closed) {
            again = false;
            await task();
          }
        } catch {
          // A storage failure leaves the pending request durable. Retry after a
          // short delay without logging learner input or trapping the request loop.
          if (!closed) setTimeout(wake, 1000).unref();
        } finally {
          running = undefined;
        }
      });
    };
    return { wake, busy: () => !!running };
  }

  function reviews(stock: Stock[], deferred: ReadonlySet<string>): ReviewCandidate[] {
    const { s } = read('practice');
    const p = s.practice;
    const now = new Date(), zone = learnerZone(s.settings);
    // Project rollover on this private snapshot even if no client has polled.
    rollPracticeDay(p, now, zone);
    const active = !stale(p, now, zone);
    const cards = active ? cardsInPracticeDay(p) : [];
    const inPlay = active ? formsInDeck(s) : new Set(s.pending.flatMap(expressionForms));
    const inputs = practiceInputs();
    const skipped = inputs.skippedForms();
    const eligible = (form: string) => !inPlay.has(normalized(form)) && !skipped.has(normalized(form)) &&
      !inputs.corrections().heldForms.has(form);
    const waiting = stock.filter(row => scheduled(row.plan, row.card));
    const reserved = new Set(waiting.flatMap(row => row.plan.forms));
    // Look through the next couple of positions when there are spacers.
    // With only reviews available, stop at the current serving allowance.
    const ahead = stock.length > waiting.length ? AHEAD : 0;
    const eligibleStock = waiting.filter(row => row.plan.forms.every(eligible));
    // A comparison prepared yesterday must leave room for newly due vocabulary.
    const comparisons = eligibleStock.filter(row => scheduledTarget(row.plan)?.stage === 'comparison').length;
    const limit = Math.min(AHEAD, dueAllowed(cards, ahead)) - (eligibleStock.length - comparisons);
    if (limit <= 0) return [];
    const today = learningDay(now, zone);
    type Due = { row: Ranked; stage: ReviewCandidate['practice']['stage']; due: string };
    const vocabulary: Due[] = [], recognition: Due[] = [];
    for (const row of inputs.states().values()) {
      const { stage, target: { form }, life, comparisonRecall } = row;
      if (!eligible(form) || reserved.has(form) || deferred.has(form)) continue;
      if (stage === 'scheduled' || stage === 'checkup') {
        if (!life?.due) throw new Error('Missing due date for scheduled recall');
        vocabulary.push({ row, stage, due: life.due });
      } else if (comparisonRecall && comparisonRecall.due <= today)
        recognition.push({ row, stage: 'comparison', due: comparisonRecall.due });
    }
    const order = (a: Due, b: Due) => a.due.localeCompare(b.due) || a.row.target.id - b.row.target.id;
    const selected = vocabulary.sort(order).slice(0, limit);
    const remaining = limit - selected.length - comparisons;
    if (remaining > 0) selected.push(...recognition.sort(order).slice(0, remaining));
    return selected.map(({ row: { target, refresh, taughtWith, readingSense, comparisonRecall }, stage, due }, i) => {
      const { form } = target;
      const material = comparisonRecall ? undefined : refresh && refreshMaterial(s, inputs, form, refresh);
      const grounded = material?.origin && (backend.mode === 'live' ||
        demoRefresh(refreshRequest(inputs, target, material, recentPracticePrompts(s), taughtWith, readingSense)));
      return { id: String(i + 1), key: `schedule:${target.id}:${stage}:${due}`, label: form, forms: [form], target,
        sources: ['target'], events: comparisonRecall ? [comparisonRecall.seq] : [],
        practice: { stage, due, refresh: !!grounded, newLesson: false, correction: false, contrast: false } };
    });
  }

  const curation = curationWorker({
    reviews,
    db, path, zone: () => zoneOf(db), background, link: activity?.link,
    linkBatch: activity?.linkBatch, review: prepareEvidence,
    compare: backend.compare ?? (backend.mode === 'demo' ? demoCuration : undefined),
    sitting: () => {
      const { practice } = read('practice').s;
      return !!practice.session && !finished(practice);
    },
    retirement: () => retirement(practiceInputs()),
    feasibility: () => {
      const { s } = read('practice');
      const inputs = practiceInputs();
      return pick => {
        const source = supportedIntroduction(pick, s, inputs);
        return typeof source === 'string' ? source : undefined;
      };
    },
    prepare: preparation => {
      const { s, inputs } = consistentRead(db, () => {
        const { s } = read();
        const inputs = practiceInputs();
        inputs.states();
        inputs.corrections();
        // A paired first recall also uses the prompts as of lesson preparation.
        void s.attempts;
        return { s, inputs };
      });
      return preparePlan(preparation, s, backend, inputs);
    },
    checks: () => planChecks(practiceInputs(), read('practice').s),
  });
  const photos = worker(explorePhotos);
  const triage = worker(triageExternalNotes);
  const words = worker(prepareWords);
  const notices = worker(prepareNotices);
  const practice = worker(preparePractice);
  const variants = worker(prepareWordVariants);
  const reveals = worker(prepareRevealHooks);
  const feedbackRecovery = worker(async () => {
    while (!closed) {
      const { s } = read('practice');
      const pending = s.practice.pendingRecall ?? s.attempts.find(a => a.pendingFeedback);
      if (!pending) return;
      await finishMissFeedback(pending.id);
    }
  });
  // Each recorded decision gets a chance even when another delivery keeps failing.
  const tutorActions = worker(async () => {
    let failed = false;
    for (const id of repository.undelivered(db)) {
      if (closed) return;
      try {
        await enqueue(() => closed ? undefined : background('Deliver tutor action', id, () =>
          deliverTutorAction(id, () => consistentRead(db, () => recentPracticeView(read('practice'))))));
      } catch {
        failed = true;
      }
    }
    if (failed) throw new Error('Tutor action delivery will retry.');
  });
  const wakeWords = words.wake;

  function finished(p: Practice) {
    return !!p.session && (p.session.ended || (!currentCard(p) && p.session.stopped === 'exhausted'));
  }
  function checkSessionEnd(s: State, skippedExercise = false) {
    const p = s.practice;
    if (!finished(p)) return;
    const exhausted = !p.session?.ended;
    if (exhausted && ((!p.index && !skippedExercise) || hasValidQueued(s, practiceInputs()))) return;
    curation.sessionEnd(exhausted);
  }
  function appendObservations(observations: Message[]) {
    for (const message of observations) repository.appendTutorMessage(db, message);
  }
  async function deliverTutorAction<V extends PracticeView>(id: string, render: () => V) {
    const delivery = repository.pendingDelivery(db, id);
    if (!delivery) return;
    return perform(delivery.request, render, undefined, readPractice('journal'), delivery);
  }
  async function perform<V extends PracticeView>(a: Action, render: () => V,
    onChatText?: (text: string) => void, snapshot = readPractice(practiceActions.has(a.type) ? 'practice' : 'journal'),
    delivery?: TutorDelivery): Promise<ActionResult<V>> {
    let { s } = snapshot;
    const { inputs } = snapshot;
    const practiceAction = practiceActions.has(a.type);
    const photoRequest = (a.type === 'capture' && a.photoPath) || a.type === 'photoReply' || a.type === 'retryPhoto';
    const hash = createHash('sha256').update(JSON.stringify(a)).digest('hex');
    const old = repository.receiptFor(db, a.id);
    const result = (documentId?: string): ActionResult<V> => {
      const state = render();
      if (documentId) return { ...state, documentId };
      // Identify a linked message's owner on the original response and receipt replay
      // without changing another tab's active thread.
      if (a.type === 'selectThread' && a.quick) return { ...state, selectedThreadId: selectedThread(snapshot.s, a).id };
      if (a.type !== 'capture') return state;
      // Immutable intake IDs also identify the capture result on a receipt replay.
      if (a.captureIntent === 'keep' || a.photoPath) return { ...state, captureResult: { id: a.id, kind: 'kept' } };
      const captureResult: CaptureResult = isReadingLink(a)
        ? { id: a.id, kind: 'reading', url: a.text }
        : { id: a.id, kind: s.wordIntakes.some(item => item.id === a.id) ? 'word' : 'tutor' };
      return { ...state, captureResult };
    };
    if (delivery) {
      if (!old || old.fingerprint !== hash) throw new Error('Tutor action delivery has no matching turn receipt.');
    } else if (old) {
      if (old.fingerprint !== hash)
        throw new JournalConflict('This action ID already identifies a different request.');
      if (practiceAction) activity?.followPractice('receipt', a.id);
      activityOutcome('Receipt replay');
      if (a.type === 'importPdf') return result('pdf-' + a.fingerprint);
      if (a.type === 'importReading') {
        const documentId = repository.importedDocument(db, a.id);
        if (documentId) return result(documentId);
        // Earlier receipts only kept a fingerprint. Recover the link when it identifies one snapshot.
        const url = articleUrl(a.url);
        const pasted = a.pastedText !== undefined ? extractArticle(a.pastedText, 'text/plain', url) : undefined;
        const matches = s.reading.imports.filter(doc => doc.sourceUrl === url.href &&
          (pasted ? matchesPaste(doc, pasted) : doc.importMethod !== 'extension'));
        if (matches.length !== 1)
          throw new JournalConflict('This import was saved before the journal kept its reading link. Open it from the Library.');
        repository.rememberImport(db, a.id, matches[0].id);
        return result(matches[0].id);
      }
      return result();
    }
    // Capture the deck handling the request, even if the last card ends it.
    // A start or resume instead owns the deck selected by startPractice.
    const deck = s.practice;
    if (a.type === 'flagExercise' || a.type === 'lessOfThisTopic') {
      // A linked answer can target an attempt from another deck.
      const original = activity && observeActivityWrite(() => ({session:eventById(db,a.attemptId)?.context.sessionId}));
      if (deck.session && original?.session === deck.session.id) activity?.practice(deck.session.id, deck.mode);
      else activity?.followPractice('receipt', a.attemptId);
    } else if (practiceAction && a.type !== 'practice' && deck.session) activity?.practice(deck.session.id, deck.mode);
    const previousZone = a.type === 'timeZone' ? s.settings.timeZone : undefined;
    const priorSlots = new Set(openSlots(s.practice));
    let formerlyShown = currentCard(s.practice)?.id;
    const wasEnded = s.practice.session?.ended;
    const wasFinished = finished(s.practice);
    const outbox: Outbox = {
      sensesFor,
      readingHistory(documentId) {
        const threads = s.annotationThreads.filter(t => !deletedPiece(s.board, 'annotation', t.id));
        const questions = readingQuestions(s.tutor, threads, messageEvents(db))[documentId] ?? [];
        return recentReadingTurns(s, threads, questions);
      },
      resolveSelection(selection) {
        const { visit, cardId, part } = selection;
        const p = s.practice;
        const historical = visit && 'attemptId' in visit;
        const attempt = historical ? s.attempts.find(a => a.id === visit.attemptId)
          : p.result || currentCard(p)?.refreshChoice ? s.attempts.findLast(a => a.card.id === cardId) : undefined;
        const card = historical ? attempt?.card : currentCard(p);
        const answered = historical || !!p.result;
        const eligible = card && practiceLookupParts(card, answered);
        if (!card || card.id !== cardId || (!historical && visit?.sessionId !== p.session?.id) ||
            (eligible && !eligible.includes(part)))
          throw new JournalConflict('This selection is unavailable on this practice card.');
        const visitId = attempt ? attempt.practiceVisitId ?? attempt.id : p.session?.id ?? card.id;
        const place = resolvePracticeText(selection, card, attempt, visitId, cardView(s).answerReading(card, answered));
        return { place, card, attemptId: attempt?.id };
      },
      lookupPractice: () => consistentRead(db, () => {
        const { s } = read('practice');
        // Even the names of queued exercises and requests can identify the
        // solution. Keep the counts available while the learner is answering.
        const askingAboutText = a.type === 'tutor' && (a.practiceSelection || a.messageSelection) ||
          a.type === 'annotationPost' && a.askTutor;
        const redact = askingAboutText && currentCard(s.practice) && !s.practice.result;
        const hidden = 'Details hidden while answering';
        const describe = (card: QueuedCard) => redact ? { title: hidden, prompt: '' } : {
          title: card.curation?.forms.join(' / ') || card.title || cardEncounter(card) || card.prompt, ...cueContext(card),
        };
        const requests = awaitingPreparation(db);
        return {
          pending: [...s.pending, ...waitingExercises(db)].map(describe),
          active: s.practice.cards.slice(s.practice.index + Number(!!s.practice.result)).map(describe),
          requests: redact ? requests.map(() => ({ title: hidden, detail: '' })) : requests,
        };
      }),
      readAttachment: id => fetchAttachment(path, id),
      recentExternalMoments: (since, until) => recentExternalMoments(db, since, until),
      ...inputs, events: [], judgments: [], observations: [], attemptChanges: snapshot.changes, currentPracticeInputs: practiceInputs,
      judge: async (eventId, input) => {
        if (input.explicit) outbox.events.push(...reopenSavedForms(input.forms.map(w => w.form), a.id, !!delivery));
        return judge(eventId, input);
      },
      admitted: () => outbox.judgments.length ? admittedOf(db, outbox.judgments, inputs.lookupOutcomes(), outbox.events) : inputs.admitted(),
    };
    const imported = delivery
      ? await applyAction(s, delivery, context(s, 'ask', delivery.request.message, delivery.request.surface, delivery.source),
          outbox, a.id, delivery.reference, deleted => receiptPrecedes(deleted, a.id))
      : await mutate(s, a, backend, reviewImport, outbox, onChatText);
    if (imported && (a.type === 'importReading' || a.type === 'importPdf')) reopenImport(s.board, imported.documentId);
    // A stash admission can finish after shutdown. Leave its delivery for the next open.
    if (delivery && closed) throw new Error('Journal closed during tutor action delivery.');
    atomic(db, () => {
      let practiceSnapshot: StorageSnapshot = snapshot;
      if (!practiceAction) {
        writeJournal(s, snapshot.journalRevision);
        syncTargets(db, s, outbox.judgments);
        // An unrelated action may have been waiting on the tutor while another
        // connection answered. Reconcile the deck that's actually current.
        practiceSnapshot = read('practice');
        // A chat reply can clear an old notice even if practice also cleared
        // it while the friend was thinking. Preserve a newer notice.
        if (s.notice !== snapshot.stored.notice && practiceSnapshot.s.notice === snapshot.stored.notice)
          practiceSnapshot.s.notice = s.notice;
        s = practiceSnapshot.s;
        formerlyShown = currentCard(s.practice)?.id;
      }
      // Flagging may both change contrast history and cancel the retry in front.
      record(outbox);
      if (outbox.practiceRequest) recordRequest(db, outbox.practiceRequest);
      if (a.type === 'reveal') recordReadReveal(db, s.practice);
      const currentInputs = practiceInputs();
      // Remove only outstanding work. A correction never withdraws admission
      // or changes the schedule, and an already submitted answer can finish.
      if (outbox.switchedForm) {
        const changed = new Set([...currentInputs.retiredForms(), outbox.switchedForm]);
        discardRetiredPractice(s, { ...currentInputs, ...practiceRetirement(db, () => changed) });
      } else discardRetiredPractice(s, currentInputs);
      presentPracticeCard(s, formerlyShown, currentInputs, !wasEnded && s.practice.session?.wrapRequested === true);
      for (const event of outbox.events) {
        if (event.kind === 'admissionWithdrawn' || event.kind === 'flag')
          invalidatePlans(db, event.targets ?? [], event.kind === 'flag' ? event.ref : undefined);
      }
      if (practiceAction || currentCard(s.practice)?.id !== formerlyShown) deal(s, currentInputs);
      const zoneChanged = a.type === 'timeZone' && a.timeZone !== previousZone;
      const admissionChanged = !practiceAction && outbox.judgments.length > 0;
      writePractice(db, practiceSnapshot, zoneChanged || admissionChanged || !!outbox.switchedForm);
      appendObservations(outbox.observations);
      if (delivery) repository.confirmDelivery(db, a.id);
      else repository.recordReceipt(db, a.id, hash, outbox.tutorDelivery);
      if (a.type === 'importReading' && imported)
        repository.rememberImport(db, a.id, imported.documentId, a.acceptPreview);
      if (activity) {
        if (a.type === 'answer' && s.practice.pendingRecall?.id === a.id) {
          activity.link('Practice miss feedback', a.id);
          if (recallShadow && s.practice.pendingRecall.card.kind === 'recall') activity.link(recallShadowJob, a.id);
        }
        if (a.type === 'reveal' && s.practice.result?.hook?.status === 'pending') activity.link('Practice reveal hook', a.id);
        if (s.practice.wordLapses?.some(l => l.pending.includes(a.id))) activity.link('Prepare word retry', a.id);
        if (photoRequest) activity.link('Explore photo', a.id);
        if ((a.type === 'externalLearningMoment' || a.type === 'retryExternalTriage') &&
            s.saved.some(item => item.triage?.status === 'pending' && item.triage.requestId === a.id))
          activity.link('External tutor review', a.id);
        const intake = practiceAction ? undefined : s.wordIntakes.find(item => item.requestId === a.id);
        if (intake?.status === 'pending') activity.link('Word intake', intake.requestId);
        if (intake?.status === 'ready') activityOutcome('Reused');
        for (const event of outbox.events) {
          if ((event.kind === 'chat' || productionKinds.includes(event.kind)) &&
              (event.kind !== 'answer' || event.context?.kind === 'open')) activity.link('Language notice', event.id);
        }
        for (const slot of openSlots(s.practice)) {
          if (!priorSlots.has(slot)) activity.link('Prepare practice card', slot);
        }
      }
    });
    // Only a committed submission counts. Keep the activity write outside
    // the learner transaction so an observer failure cannot roll it back.
    if (a.type === 'practice' && s.practice.session) activity?.practice(s.practice.session.id, s.practice.mode);
    if (a.type === 'answer' && deck.session) activity?.practice(deck.session.id, deck.mode, 'answer');
    if (practiceAction) activity?.link('Practice receipt', a.id);
    if (photoRequest) photos.wake();
    if (a.type === 'externalLearningMoment' || a.type === 'retryExternalTriage') triage.wake();
    if (!practiceAction && s.wordIntakes.some(item => item.status === 'pending')) wakeWords();
    if (outbox.events.length || a.type === 'timeZone') notices.wake();
    if (outbox.switchedForm || outbox.practiceRequest || outbox.events.length || outbox.judgments.length ||
        a.type === 'practice' && formerlyShown && formerlyShown !== currentCard(s.practice)?.id ||
        ['readingPosition','captureReading','capturePractice','captureMessage','lessOfThisTopic','timeZone'].includes(a.type))
      curation.dirty();
    if (outbox.practiceRequest) void curation.wake('request');
    // Check again may claim ready work, but an unchanged stop is not a new session end.
    else if (!wasFinished) checkSessionEnd(s, a.type === 'skipExercise');
    if (a.type === 'timeZone') void curation.wake('zone');
    else if (!finished(s.practice)) {
      if (a.type === 'practice') void curation.wake('start');
      else if (currentCard(s.practice)?.id !== formerlyShown) void curation.wake('progress');
    }
    if (needsCard(s.practice)) practice.wake();
    if (a.type === 'reveal') reveals.wake();
    if (s.practice.wordLapses?.some(l => l.pending.length)) variants.wake();
    return result(imported?.documentId);
  }

  // A transport retry of the same submission still gets the pause. A new
  // submission on that card, including one from another tab, goes to grading.
  type Answer = Extract<Action, { type: 'answer' }>;
  let pausedRecall: { cardId: string; shownAt?: string | null; requestId: string; answer: string } | undefined;
  function needsTypoPause(a: Answer, p: Practice) {
    const card = p.session ? currentCard(p) : p.cards[p.index];
    if (!recallLexicon || card?.kind !== 'recall' || card.id !== a.cardId || p.result || p.pendingRecall ||
        repository.receiptFor(db, a.id)) return false;
    const shownAt = p.session?.shownAt;
    if (a.shownAt && a.shownAt !== shownAt) throw new JournalConflict('This exercise changed. Refresh the session.');
    if (pausedRecall?.cardId === card.id && pausedRecall.shownAt === shownAt) {
      if (a.id !== pausedRecall.requestId) return false;
      if (a.answer !== pausedRecall.answer || a.afterTypoPause) throw new JournalConflict('This action ID already identifies a different request.');
      return true;
    }
    if (a.afterTypoPause) return false;
    const forms = recallForms(card).map(normalized);
    const typed = normalized(a.answer);
    if (forms.includes(typed)) return false;
    const target = card.targets?.find(form => forms.includes(normalized(form))) ?? card.answer;
    const pinyin = targetByForm(db,target)?.pinyin;
    const reading = typeof pinyin === 'string' ? { form: normalized(target), pinyin } : undefined;
    if (!likelyRecallTypo(typed, forms, recallLexicon(), reading)) return false;
    pausedRecall = { cardId: card.id, shownAt, requestId: a.id, answer: a.answer };
    return true;
  }

  function answer<V extends PracticeView>(a: Answer, render: () => V): ActionResult<V> | Promise<ActionResult<V>> {
    const snapshot = readPractice();
    if (needsTypoPause(a, snapshot.s.practice)) return { ...render(), recallPaused: true };
    const grade = () => perform(a, render, undefined, snapshot);
    return activity ? activity.action('Answer practice card', a.id, grade) : grade();
  }
  async function act<V extends PracticeView>(a: Action, render: () => V, onChatText?: (text: string) => void): Promise<ActionResult<V>> {
    if (a.type !== 'answer') return enqueue(async () => {
      const view = await perform(a, render, onChatText);
      if (a.type === 'tutor') {
        // The dialogue and its decision are durable. An effect can finish later
        // without asking the learner to resend or regenerating what was agreed.
        try { return await deliverTutorAction(a.id, render) ?? view; }
        catch { tutorActions.wake(); }
      }
      return view;
    });
    const result = await enqueue(() => answer(a, render));
    if (result.practice.pendingRecall?.id !== a.id && !result.attempts.some(attempt => attempt.id === a.id && attempt.pendingFeedback))
      return result;
    await finishMissFeedback(a.id);
    return closed ? result : render();
  }

  atomic(db, () => {
    const snapshot = read('practice');
    const { s } = snapshot;
    const p = s.practice;
    const current = currentCard(p);
    const shown = current?.id;
    const removed = new Map<string, string>();
    const inputs = practiceInputs();
    const wasRetired = current && retiredKind(current) && !p.result;
    const changed = discardRetiredPractice(s, inputs, new Date(), removed);
    retireUnsupportedPractice(db, removed);
    if (!changed) return;
    if (wasRetired && p.session && !p.session.ended) delete p.session.stopped;
    presentPracticeCard(s, shown, inputs);
    deal(s, inputs);
    writePractice(db, snapshot);
  });

  if (dictionary) {
    const { s, journalRevision } = read();
    // A release change can revise the label without changing the stable ID.
    if (refreshSavedWords(s.saved, sensesFor)) atomic(db, () => {
      writeJournal(s, journalRevision);
      syncTargets(db, s);
      invalidatePractice(db);
    });
    for (const item of s.saved) if (item.dictionary?.pending) {
      const intake = s.wordIntakes.find(i => i.id === item.dictionary?.intakeId);
      if (!intake) throw new Error('Missing intake for pending dictionary word');
      growWord(item, intake);
    }
  }
  if (repository.undelivered(db).length) tutorActions.wake();
  photos.wake();
  triage.wake();
  wakeWords();
  notices.wake();
  practice.wake();
  variants.wake();
  reveals.wake();
  const initialState = read('practice').s;
  if (initialState.practice.pendingRecall || initialState.attempts.some(a => a.pendingFeedback)) feedbackRecovery.wake();
  return {
    curate: () => curation.wake('manual'),
    lookupFlagged: () => curation.recheck(),
    recordPracticeTime(interval: PracticeInterval) {
      atomic(db, () => {
        const { s } = read('practice');
        if (!creditPracticeTime(s, interval, Date.now())) return;
        // Do not invalidate a poll or an answer awaiting its grade.
        repository.savePracticeClock(db, s);
      });
    },
    recordPracticeLookup(cardId: string, visit?: PracticeVisit) {
      // Inspect the saved deck without polling, dealing or rolling the day.
      observeActivityWrite(() => {
        const { practice: p, settings } = read('practice').s;
        if (!p.session || stale(p, new Date(), learnerZone(settings))) return;
        // A replay can reuse the same card ID. Feedback identifies the visit.
        if (visit && 'sessionId' in visit && visit.sessionId !== p.session.id) return;
        const belongs = visit && 'attemptId' in visit
          ? eventById(db,visit.attemptId)?.ref === cardId && eventById(db,visit.attemptId)?.context.sessionId === p.session.id
          : p.cards.some((card, i) => i <= p.index && card.id === cardId);
        if (belongs) activity?.practice(p.session.id, p.mode, 'lookup');
      });
    },
    confirmDisplay: (receipt: Parameters<typeof confirmDisplay>[1]) => confirmDisplay(db, receipt),
    get: () => reconciled('journal', fullView),
    getHome: (zone?: string, attempt = false) => attempt ? consistentRead(db, () => homeView(read(), zone, true)) :
      reconciled('journal', snapshot => homeView(snapshot, zone)),
    getHistory,
    actHome: (a: Action, zone?: string, onChatText?: (text: string) => void) =>
      act(a, () => consistentRead(db, () => homeView(read(), zone, false,
        a.type === 'capture' && a.photoPath ? a.id : 'photoId' in a ? a.photoId : undefined,
        a.type === 'lessOfThisTopic' ? a.attemptId : undefined)), onChatText),
    getThread(id: string) {
      const { s, journalRevision, practiceRevision } = read();
      const thread = s.threads.find(t => t.id === id);
      return thread ? { ...threadSummary(thread), turns: thread.turns, revision: journalRevision + practiceRevision } : null;
    },
    // Opening an attempt from a bookmark needs the journal shell, without reconciling the active deck.
    getForAttempt: () => consistentRead(db, () => {
      const snapshot = read();
      return { ...publicState(db, snapshot.s, backend.mode, practiceView(snapshot, []), historyLookup), practiceRevision: snapshot.practiceRevision,
        revision: snapshot.journalRevision + snapshot.practiceRevision };
    }),
    getAttempt: (id: string) => consistentRead(db, () => {
      const { s, practiceRevision: revision } = read('practice');
      const attempt = s.attempts.find(a => a.id === id);
      if (!attempt) return null;
      return { revision, attempt: cardView(s).publicAttempt(attempt) };
    }),
    // A reload can arrive while a submitted action is still waiting its turn.
    hasReceipt: (id: string) => enqueue(() => Boolean(repository.receiptFor(db, id))),
    getPractice: (knownRevision?: number, attemptId?: string) => reconciled('practice', snapshot =>
      knownRevision === snapshot.practiceRevision ? null : recentPracticeView(snapshot, attemptId)),
    importFromExtension(input: ExtensionImport) {
      return enqueue(() => {
        const { s, journalRevision } = read();
        const { documentId, created } = importRenderedReading(s.reading.imports, input);
        if (created || reopenImport(s.board, documentId)) writeJournal(s, journalRevision);
        return { documentId };
      });
    },
    nextNoticeAt: () => noticeAt,
    /** Whether journal background work is pending or running. */
    busy() {
      const { s } = read();
      return (
        tutorActions.busy() || !!repository.undelivered(db).length ||
        curation.busy() || shadowJobs > 0 || feedbackCalls.size > 0 || feedbackRecovery.busy() || triage.busy() || words.busy() || notices.busy() || practice.busy() || reveals.busy() || variants.busy() ||
        (!!nextUnjudged(db, noticeSources, judgeFrom) && (backend.mode !== 'live' || judgedToday(db, learnerZone(s.settings)) < NOTICE_DAILY_LIMIT)) ||
        photos.busy() || s.saved.some(item => item.photo?.pending && !deletedPiece(s.board, 'saved', item.id)) ||
        s.saved.some(item => item.triage?.status === 'pending') || s.wordIntakes.some((item) => item.status === 'pending')
      );
    },
    messageText(source: MessageSource) {
      return conversationMessage(read().s, source)?.text;
    },
    readingParagraphs(documentId: string) {
      return documentsFor(read().s.reading).find(doc => doc.id === documentId)?.paragraphs;
    },
    act: (a: Action, onChatText?: (text: string) => void) => act(a, () => consistentRead(db, () => fullView(read())), onChatText),
    actPractice: (a: Answer | QuickPracticeAction) =>
      act(a, () => consistentRead(db, () => recentPracticeView(read('practice'), a.type === 'flagExercise' ? a.attemptId : a.id))),
    /** Legacy target diagnostics, independent of the tutor's selections. */
    priority: (now?: Date) => priorityOf(db, now, zoneOf(db), practiceInputs().lookupOutcomes()),
    close() {
      clearTimeout(noticeTimer);
      curation.close();
      recallLease.release();
      closed = true;
      if (!activity && !shadowJobs) db.close();
    },
  };
}
