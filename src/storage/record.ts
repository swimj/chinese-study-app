// The record: an append-only log of what the learner did (events), separate
// interpretations of those events (judgments), and the things the learner is
// training (targets).
import type { Store } from './unit.ts';
import { skipsSince, unjudgedEvents, noticeTimesSince, targetByForm, saveTarget } from './evidence-storage.ts';
export { createRecordTables, hasRecord, appendEvent, addJudgment, eventById, recentExternalMoments,
  recentRefreshSentences, events, judgments, targets, targetByForm, meta, setMeta, unflagged } from './evidence-storage.ts';
import { learningDay, practiceDay } from '../practice/day.ts';

/**
 * Kinds of journal activity. Production kinds carry the learner's own language.
 * callback: feedback on the answer in `ref` reserved a later recall or revision in the same session.
 * lesson: the learner stepped through a lesson card; its context keeps the sentences
 * taught and the graduation policy assigned then. flag: the learner marked the
 * exercise answered in event `ref` as bad, so it counts for nothing.
 */
export type EventKind = 'externalLearningMoment' | 'chat' | 'ask' | 'annotation' | 'answer' | 'addWord' | 'capture' | 'reflect' | 'lesson' | 'refresh' | 'reminder' | 'callback' | 'flag' | 'knownContrast' | 'skip' | 'admissionWithdrawn' | 'admissionWithdrawalUndone';
/**
 * Individual notice jobs. Unreflected chat events are read together after
 * their thread goes quiet (src/tutor/chat-notices.ts).
 */
export const productionKinds: readonly EventKind[] = ['reflect', 'ask', 'annotation', 'answer'];

export type NewEvent = {
  id: string;
  /** ISO time, or null for history converted from journals that kept no time. */
  at: string | null;
  kind: EventKind;
  surface: string;
  /** The piece, thread, card or original answer the event concerns. */
  ref?: string;
  /** The learner’s words, or the exact selection for a capture. */
  text: string;
  /** What the learner was responding to: a prompt, a quoted passage, the partner's last line. */
  context?: Record<string, unknown>;
  /** Target forms the exercise intended, if any. */
  targets?: string[];
};
export type RecordedEvent = Required<Omit<NewEvent, 'ref'>> & { ref: string | null; seq: number };

export type TargetKind = 'word' | 'expression' | 'construction';
export type TargetOrigin = 'saved' | 'imported' | 'noticed' | 'lookup';
export type HostedSummary = {
  mode: string;
  inStash: boolean;
  dismissed: boolean;
  addedAt: string | null;
  lastPractisedAt: string | null;
  dueAt: string | null;
  intervalHours: number | null;
  /** Production recall answers in the hosted app. */
  attempts: number;
  incorrect: number;
  lastIncorrectAt: string | null;
  /** The learner's latest wrong answers, newest first: often a confusable word. */
  recentMistakes: string[];
};
/** Exact wording for a correction or a reach. A gap need not contain wrong Mandarin. */
export type NoticedWording = { flawedForm: string; reach?: never } | { reach: string; flawedForm?: never };
/** One teaching point, shared by the targets it produced. form is the expression to recall. */
export type NoticedCorrection = NoticedWording & {
  eventId: string;
  line: string;
  form: string;
  relatedForms: string[];
  note: string;
};
export type Target = {
  id: number;
  form: string;
  kind: TargetKind;
  gloss: string | null;
  pinyin: string | null;
  origin: TargetOrigin;
  /** Projected from the saved word for practice, never a second target row. */
  senseId?: string;
  createdAt: string;
  hosted: HostedSummary | null;
  correction?: NoticedCorrection;
};

export type JudgmentRecord = { id: string; eventId: string; at: string; source: string; body: unknown };

/** The same UTC instants are interpreted in the learner's current time zone, including across DST. */
export function skippedPracticeForms(db: Store, now: Date, zone: string): Set<string> {
  const today = learningDay(now, zone);
  const wakingDay = practiceDay(now, zone);
  const forms = new Set<string>();
  for (const event of skipsSince(db, new Date(now.getTime() - 2 * 86_400_000).toISOString())) {
    // Unanswered skips last through the practice day. Feedback and legacy skips expire at midnight.
    if (event.at && (event.context.skipExercise ? practiceDay(event.at, zone) === wakingDay : learningDay(event.at, zone) === today)) {
      for (const form of event.targets) forms.add(form);
      if (Array.isArray(event.context.forms)) {
        for (const form of event.context.forms) if (typeof form === 'string') forms.add(form);
      }
    }
  }
  return forms;
}

/**
 * The newest production event since `since` without a judgment from any of `sources`.
 * Converted history predates `since` and is never sent to the model.
 */
export function nextUnjudged(db: Store, sources: [string, ...string[]], since: string): RecordedEvent | undefined {
  for (const event of unjudgedEvents(db, productionKinds, sources, since)) {
    if (event.kind === 'ask' && !event.text && event.context.attachmentId != null && event.context.imageEvidence == null) continue;
    if (event.kind === 'answer' && ['choice', 'recall', 'read', 'revision'].includes(String(event.context.kind))) continue;
    return event;
  }
}

/**
 * Model notice judgments made on the learner's day (in zone), for the daily limit.
 * Admission judgments are not limited.
 */
export function judgedToday(db: Store, zone: string, now = new Date()) {
  const today = learningDay(now, zone);
  // The learner's day began at most 25 hours ago (a DST day is 25 hours long).
  const since = new Date(now.getTime() - 27 * 3_600_000).toISOString();
  return noticeTimesSince(db, since).filter(at => learningDay(at, zone) === today).length;
}

/**
 * Adds a target, or fills in what an existing one with the same form lacks.
 * Identity is the exact form for now; the agent will own merging later.
 */
export function upsertTarget(
  db: Store,
  t: { form: string; kind?: TargetKind; preferSavedSense?: boolean; gloss?: string | null; pinyin?: string | null; origin: TargetOrigin; at: string; hosted?: HostedSummary; correction?: NoticedCorrection },
) {
  const form = t.form.trim();
  if (!form) throw new Error('A target needs a form');
  const old = targetByForm(db, form);
  const prefer = t.origin === 'saved' && (old?.origin === 'lookup' || t.preferSavedSense);
  saveTarget(db, {
    form, kind: old?.kind ?? t.kind ?? 'word',
    gloss: (prefer ? t.gloss ?? old?.gloss : old?.gloss ?? t.gloss) ?? null,
    pinyin: (prefer ? t.pinyin ?? old?.pinyin : old?.pinyin ?? t.pinyin) ?? null,
    origin: t.origin === 'saved' ? t.origin : old?.origin ?? t.origin, createdAt: old?.createdAt ?? t.at,
    hosted: t.hosted ?? old?.hosted ?? null, correction: t.correction ?? old?.correction,
  }, old?.id);
}

/** Forms of known targets that occur in a text, longest first. Single characters are too ambiguous to match. */
export function formsIn(text: string, forms: Iterable<string>) {
  const found: string[] = [];
  for (const form of forms) if (form.length > 1 && text.includes(form)) found.push(form);
  return found.sort((a, b) => b.length - a.length).slice(0, 20);
}
