import { openWritingEnabled } from './open-writing.ts';
// Practice keeps a small deck ready and can finish outstanding work on request.
import { randomUUID } from 'node:crypto';
import { practiceDay } from './day.ts';

/**
 * Why a card was asked for, which steers its form. teach: a lesson card that teaches a
 * new word and asks nothing. settle: a scheduled or first typed recall.
 */
export type TutorPurpose = 'requested' | 'teach' | 'settle' | 'review' | 'weakness' | 'material';
export type Purpose = TutorPurpose | 'remind' | 'read';
/** first: the recall after a word's lesson; scheduled: a settling recall; checkup: the one after graduation.
 * comparison: one typed recall after recognition, independent of vocabulary graduation. */
export type Stage = 'first' | 'scheduled' | 'checkup' | 'comparison';

export type CardKind = 'choice' | 'open' | 'recall';
/**
 * The exercise forms a card may take, by why it was asked for. An expression being
 * settled, reviewed or repaired is tested by typed recall. A choice only shows
 * recognition. Independent discretionary choices need evidence of confusion.
 * A contrast lesson supplies its own choice outside this generator. Settling
 * a word after teaching always requires typed recall. Open production is conversation drawn from material, not the test
 * of one expression.
 */
export function formsFor(purpose: TutorPurpose, contrast = false): CardKind[] {
  if (purpose === 'requested') return openWritingEnabled ? ['recall', 'choice', 'open'] : ['recall', 'choice'];
  if (purpose === 'material') return openWritingEnabled ? ['open'] : [];
  return contrast && purpose !== 'teach' && purpose !== 'settle' ? ['recall', 'choice'] : ['recall'];
}

/** A floor shared by all practice on the learner’s waking day. */
export const DAILY_TARGET_SECONDS = 10 * 60;
/** Past mistakes replays a bounded batch, independently of Daily mix. */
export const MISSED_REVIEW_SECONDS = 10 * 60;
export const MORE_MISSED_SECONDS = 5 * 60;
/** Cards kept ready beyond the one in front of the learner. */
export const AHEAD = 2;
/** Usual number of other cards before a follow-up. Finishing owed work takes precedence. */
export const RECALL_GAP = 2;
/** Consecutive failed generations before the session stops asking. */
export const MAX_FAILURES = 2;

export type Session = {
  id: string;
  /** The most recent removal can be undone until the learner passes the following card. */
  undoRemoval?: { withdrawalId: string; form: string };
  startedAt: string;
  /** The learner asked to finish only the work already opened. */
  wrapRequested?: boolean;
  missedReviewBudget?: number;
  /** Real seconds spent on finished cards, each capped so a walk away does not count. */
  spent: number;
  /** When the card in front of the learner appeared; null while waiting for one. */
  shownAt: string | null;
  /** Keep this presentation playable through wrap-up, even without a matching reservation. */
  releasedCardId?: string;
  lastAt: string;
  /** Completed cards before this index belong to an earlier waking day. */
  dayStartIndex?: number;
  ended?: boolean;
  /** Set when no more cards can be prepared: the model failed, or nothing is left to ask about. */
  stopped?: 'failed' | 'exhausted';
  failures: number;
  /** Why recent card preparations failed, newest last, so a stopped session can be diagnosed. */
  errors?: { at: string; error: string }[];
  attempts: number;
  /** Generations in a row that offered nothing new; a few in a row end the search. */
  empties?: number;
  /** Sources that produced nothing this session. */
  skipped: string[];
  /** Assignments of each writing source in this session. */
  uses: Record<string, number>;
};

// Each slot survives independently in the JSON deck, including older one-callback sessions.
export const reservationSlots = ['followUp', 'secondFollowUp', 'retry'] as const;
export type Reservation = typeof reservationSlots[number];
type CardLike = {
  id?: string; kind: CardKind | 'revision' | 'lesson' | 'reminder' | 'read' | 'refresh'; purpose?: Purpose; stage?: Stage; targets?: string[];
  followUp?: CardLike & { id: string }; followUpTo?: string;
  secondFollowUp?: CardLike & { id: string };
  retry?: CardLike & { id: string };
  /** A noticed lesson keeps its prepared cue in the event record. */
  correctionRecall?: { id: string };
  contrastQuiz?: { id: string };
  correction?: unknown;
  contrastPair?: string[];
  skippedLessonForms?: string[];
};
type Reservable<C> = CardLike & Partial<Record<Reservation, C>>;
type PracticeLike<C extends CardLike> = { mode: string; cards: C[]; index: number; result: unknown; session?: Session };

export function newSession(now: Date): Session {
  const at = now.toISOString();
  return { id: randomUUID(), startedAt: at, spent: 0, shownAt: null, lastAt: at, failures: 0, attempts: 0, skipped: [], uses: {} };
}

/** Expected seconds for a card: a choice is quick, open production slower, a lesson is a read. */
export function cardSeconds(c: CardLike): number {
  if (c.kind === 'read' || c.kind === 'reminder') return 15;
  if (c.kind === 'lesson') return 60;
  if (c.kind === 'choice' || c.kind === 'refresh') return 20;
  return c.kind === 'recall' || c.kind === 'revision' ? 25 : 90;
}

/** Real seconds a finished card took, capped at three times its estimate. */
export function cardTime(c: CardLike, shownAt: string | null, now: Date): number {
  const estimate = cardSeconds(c);
  if (!shownAt) return estimate;
  const seconds = (now.getTime() - Date.parse(shownAt)) / 1000;
  return Math.min(3 * estimate, Math.max(0, seconds));
}

/** Work opened in this prefix of the session, with its closer still outside the prefix. */
type Work<C extends CardLike> = { opener: C; ready: boolean } & (
  | { form: string; reservation?: Reservation }
  | { form: null; reservation: 'followUp' }
);

export function closesWork(work: Work<CardLike>, card: CardLike | undefined): boolean {
  if (!card) return false;
  if (work.reservation) return card.id === work.opener[work.reservation]?.id;
  // Lessons in saved sessions identify their first recall by target.
  return card.kind === 'recall' && card.purpose === 'settle' && !card.followUpTo &&
    (!card.stage || card.stage === 'first') && card.targets?.includes(work.form) === true;
}

export function pendingWork<C extends CardLike>(cards: C[]): Work<C>[] {
  let pending: Work<C>[] = [];
  cards.forEach((opener, i) => {
    pending = pending.filter(work => !closesWork(work, opener));
    const ready = cards.length - 1 - i >= RECALL_GAP;
    if (opener.kind === 'lesson' && !opener.correctionRecall) {
      for (const form of opener.targets ?? []) {
        if (!opener.followUp?.targets?.includes(form) && !opener.skippedLessonForms?.includes(form))
          pending.push({ opener, form, ready });
      }
    }
    for (const reservation of reservationSlots) {
      const closer = opener[reservation];
      if (!closer) continue;
      if (closer.kind === 'revision') {
        if (reservation !== 'followUp' || opener.kind !== 'open' || closer.targets?.length)
          throw new Error('A revision is a sentence follow-up to open writing');
        pending.push({ opener, form: null, ready, reservation });
        continue;
      }
      if (closer.targets?.length !== 1) throw new Error('A reserved follow-up needs one target');
      pending.push({ opener, form: closer.targets[0], ready, reservation });
    }
  });
  return pending;
}

/** Finished openers whose follow-ups the learner has yet to finish. */
export function openWork<C extends CardLike>(p: PracticeLike<C>): Work<C>[] {
  return pendingWork(p.cards.slice(0, p.index));
}

const closesAny = (work: Work<CardLike>[], card: CardLike | undefined) =>
  work.some(item => closesWork(item, card));

/** The learner can finish the card they saw before wrap-up or a late change to its reservation. */
function releasedCard<C extends CardLike>(p: PracticeLike<C>): boolean {
  const id = p.session?.releasedCardId;
  return !!id && !!p.session?.wrapRequested && p.cards[p.index]?.id === id;
}

/** Place a reserved card once the gap is filled, or sooner during wrap-up or when material runs out. */
export function scheduleReserved<C extends Reservable<C>>(p: PracticeLike<C>, earliest = p.index): void {
  const session = p.session;
  if (!session || session.ended || releasedCard(p)) return;
  for (const { opener, ready, reservation } of pendingWork(p.cards)) {
    if (!reservation) continue;
    const closer = opener[reservation];
    if (!closer) throw new Error('Missing reserved practice card');
    const start = p.cards.indexOf(opener);
    if (start >= p.index) continue;
    if (ready || session.wrapRequested || session.stopped || p.mode === 'Past mistakes') {
      // Wrap up parks the spacers. A finite deck uses as much of the gap as it has.
      const spaced = Math.min(start + 1 + RECALL_GAP, p.cards.length);
      const next = session.wrapRequested ? earliest : Math.max(earliest, spaced);
      // Siblings become ready together. Keep the tutor's first choice first.
      const afterFirst = reservation === 'secondFollowUp' && opener.followUp && p.cards[next]?.id === opener.followUp.id;
      p.cards.splice(afterFirst ? next + 1 : next, 0, closer);
    }
  }
}

/** After the current presentation, serve only outstanding obligations. */
export function wrappingUp<C extends CardLike>(p: PracticeLike<C>): boolean {
  const s = p.session;
  return !!s && !s.ended && !!s.wrapRequested;
}

/** A correction or contrast lesson keeps its prepared follow-up on the lesson event. */
const dueLessonRecall = (card?: CardLike) => !!card?.followUpTo &&
  (card.kind === 'recall' && !!card.correction || card.kind === 'choice' && !!card.contrastPair);

/** While wrapping up, other prepared cards stay parked. */
export function currentCard<C extends CardLike>(p: PracticeLike<C>): C | undefined {
  if (p.session?.ended) return undefined;
  const card = p.cards[p.index];
  if (releasedCard(p)) return card;
  return wrappingUp(p) && !dueLessonRecall(card) && !closesAny(openWork(p), card) ? undefined : card;
}

/** Whether the background worker should prepare another card now. */
export function needsCard<C extends CardLike>(p: PracticeLike<C>): boolean {
  const s = p.session;
  if (!s || s.ended || s.stopped || p.mode === 'Past mistakes') return false;
  // During wrap-up only an outstanding lesson recall may need generation.
  if (wrappingUp(p)) {
    const prepared = p.cards.slice(p.index);
    return openWork(p).some(work => !work.reservation && !prepared.some(c => closesWork(work, c)));
  }
  return p.cards.length - (p.index + 1) < AHEAD;
}

/** Advance the deck and return the active time to credit on this card's completion day. */
export function finishCard<C extends Reservable<C>>(p: PracticeLike<C>, now: Date): number {
  const session = p.session;
  if (!session) throw new Error('No practice session for this card');
  const card = p.cards[p.index];
  if (!card) throw new Error('No card to finish');
  const seconds = cardTime(card, session.shownAt, now);
  session.spent += seconds;
  if (p.mode === 'Past mistakes' && session.missedReviewBudget !== undefined && session.spent >= session.missedReviewBudget)
    session.wrapRequested = true;
  session.lastAt = now.toISOString();
  delete session.undoRemoval;
  delete session.releasedCardId;
  p.index++;
  scheduleReserved(p);
  settleWrap(p);
  session.shownAt = currentCard(p) ? now.toISOString() : null;
  return seconds;
}

/** Present the oldest available closer, or finish once the open work is drained. */
export function settleWrap<C extends CardLike>(p: PracticeLike<C>): void {
  const session = p.session;
  if (!session?.wrapRequested || releasedCard(p)) return;
  const open = openWork(p);
  // Oldest obligation first, so another miss goes behind the other expressions.
  const at = open.map(work => p.cards.findIndex((c, i) => i >= p.index && closesWork(work, c)))
    .find(i => i >= p.index) ?? p.cards.findIndex((c, i) => i >= p.index && dueLessonRecall(c));
  if (at > p.index) p.cards.splice(p.index, 0, ...p.cards.splice(at, 1));
  // An unprepared lesson recall can still arrive, or be retried after a failure.
  if (at < 0 && (!open.length || session.stopped === 'exhausted')) session.ended = true;
}

/** Whether finishing the card in front of the learner ends the session. */
export function finishesSession<C extends CardLike>(p: PracticeLike<C>): boolean {
  const card = currentCard(p);
  if (!wrappingUp(p) || !card) return false;
  // These follow-ups enter the deck only after the lesson is recorded.
  if (card.kind === 'lesson' && (card.correctionRecall || card.contrastQuiz)) return false;
  return !p.cards.slice(p.index + 1).some(dueLessonRecall) && !openWork({ ...p, index: p.index + 1 }).length;
}

/** Errors kept per session: enough to see why it stopped. */
const KEPT_ERRORS = 5;
/** Notes why a card preparation failed, trimmed so a long provider message stays readable. */
export function noteFailure(session: Session, error: unknown, now: Date): void {
  const text = error instanceof Error ? error.name + ': ' + error.message : String(error);
  (session.errors ??= []).push({ at: now.toISOString(), error: text.slice(0, 200) });
  session.errors.splice(0, session.errors.length - KEPT_ERRORS);
}

/** Try again after preparation failed: clears the stop and keeps the session's time. */
export function resume(session: Session, now: Date): void {
  if (session.stopped !== 'failed' || session.ended) throw new Error('Only a session paused by failed preparation resumes');
  session.stopped = undefined;
  session.failures = 0;
  session.lastAt = now.toISOString();
}

/** The tutor sets the pace. Keep only one outstanding new lesson at a time. */
export function freshAllowed<C extends CardLike>(p: PracticeLike<C>): number {
  return pendingWork(p.cards.slice(0, p.index)).some(w => w.opener.kind === 'lesson') ||
    p.cards.slice(p.index).some(c => c.kind === 'lesson') ? 0 : 1;
}

export function scheduledOpening(card?: CardLike) {
  return card?.purpose === 'settle' && !card.followUpTo && card.stage !== 'first';
}

/** Scheduled openings share the deck with other work. A backlog never takes more than about half the session. */
export function dueAllowed<C extends CardLike>(cards: C[], ahead = 0): number {
  const scheduled = cards.filter(scheduledOpening).length;
  return Math.max(0, 1 + Math.floor((cards.length + ahead) / 2) - scheduled);
}

/** Keep unfinished work in play when selecting today's targets, even if it opened yesterday. */
export function cardsInPracticeDay<C extends CardLike>(p: PracticeLike<C>): C[] {
  const start = p.session?.dayStartIndex;
  if (!start) return p.cards;
  const outstanding = new Set(openWork(p).map(work => work.opener));
  return p.cards.filter((card, index) => index >= start || outstanding.has(card));
}

/** A learner returning to an active deck can finish the card on screen and get today's due work. */
export function rollPracticeDay<C extends CardLike>(p: PracticeLike<C>, now: Date, zone: string): boolean {
  const s = p.session;
  if (!s || p.mode !== 'Daily mix' || s.ended || (s.stopped === 'exhausted' && p.index >= p.cards.length) ||
      practiceDay(s.lastAt, zone) === practiceDay(now, zone)) return false;
  s.dayStartIndex = p.index;
  s.lastAt = now.toISOString();
  s.skipped = [];
  s.uses = {};
  s.empties = 0;
  if (s.stopped === 'exhausted') delete s.stopped;
  return true;
}

/** A finished day's end screen gives way to a new mix on the next waking day. */
export function stale<C extends CardLike>(p: PracticeLike<C>, now: Date, zone: string): boolean {
  const s = p.session;
  if (!s || (!s.ended && !(s.stopped === 'exhausted' && p.index >= p.cards.length))) return false;
  return practiceDay(s.lastAt, zone) !== practiceDay(now, zone);
}
