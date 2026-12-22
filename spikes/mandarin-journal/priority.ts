// Project lifecycle and teaching evidence from the learning record. The
// original priority scores survive only for the journal:priority report.
// New signals from the learner's journal dominate; the hosted app's SRS state
// is a weaker input. A weakness gets a small, bounded repetition budget and
// then graduates; nothing is maintained on a schedule forever.
//
// What counts toward graduation: a correct typed recall, and natural use in the
// learner's own language outside practice. A correct choice is recognition, not
// recall, so only its contrast earns a correct day. A wrong choice is still a miss.
// Target use in an open-production answer is an optional signal: a flawed use
// raises priority, but a natural use never counts as clean, because the card
// itself steered the learner toward the expression.
//
// A word taught on a lesson card follows its own bounded lifecycle (lifecycle.ts):
// only typed recall counts toward its graduation, due recalls rank high, and a word
// whose first recall has not happened yet is first in line. An exercise the learner
// flagged as bad counts for nothing either way.
//
// A saved word waits to be taught once a relevance judgment admits it (admission.ts).
import { correctionNotice } from './external-triage.ts';
import type { ExternalTriage } from './situations/external-triage.ts';
import type { ReadingSense } from './lookup-encounters.ts';
import { answerContrast, competingForm, contrastsFrom, type ComparisonRecall, type Contrast } from './contrast.ts';
import { addDays, learningDay } from './day.ts';
import { isDue, lifecycle, type Assignment, type Lifecycle, type Outcome } from './lifecycle.ts';
import type { Notice } from './situations/notice.ts';
import type { JudgmentRecord, RecordedEvent, Target } from './record.ts';
import type { Untested } from './untested.ts';

export const POLICY = 'priority-v0';
const DAY = 86_400_000;
/** New signals lose half their weight every two weeks. */
const HALF_LIFE_DAYS = 14;
/** Converted history that kept no time counts as this old. */
const UNKNOWN_AGE_DAYS = 14;
/** Clean uses on distinct learner days, after the latest weakness, that retire it. */
const GRADUATE_AFTER = 2;
/** The hosted SRS contributes at most this much, against about 3 for one fresh need. */
const HOSTED_WEIGHT = 0.3;
/** A taught word waiting for its first recall: ahead of everything else. */
const FIRST_RECALL = 10;
/** A due settling recall or check-up: above a fresh need (about 3), so it competes high. */
const DUE_RECALL = 3.5;
/**
 * correct: a correct typed recall. recognized: a correct choice, which shows
 * recognition only. avoided: an open answer that did without an intended form,
 * which is not a weakness: an open card requires no word.
 */
export type Role = 'needed' | 'flawed' | 'missed' | 'avoided' | 'used' | 'correct' | 'recognized' | 'untested' | 'taught';
// A newly taught word settles like a weakness: it stays pressing until two clean
// days after teaching, the journal's version of the hosted app's Solidify.
const weakness: Partial<Record<Role, number>> = { needed: 3, flawed: 2, missed: 2, taught: 2 };
/** Evidence that a weakness has resolved: recall from memory, or the learner's own natural use outside practice. */
const clean = (s: Signal) => s.role === 'correct' || (s.role === 'used' && !s.practice);
/**
 * practice marks signals from an exercise answer, as opposed to the learner's own use elsewhere.
 * exercise: the bounded form a rule-judged signal came from. A taught signal from a lesson
 * carries the graduation policy assigned then and the sentences it was taught with.
 */
export type Signal = {
  form: string; role: Role; at: string | null; eventId: string; evidence?: string; gloss?: string; practice?: boolean;
  requestEventId?: string; seq?: number; choiceForms?: string[]; confusedForms?: string[];
  exercise?: 'recall' | 'choice'; graduation?: Assignment; sentences?: string[]; readingSense?: ReadingSense;
};

/** Whole-answer grade. The answer event identifies any untested targets. */
export type ChoiceJudgment = { correct: boolean; targets: string[] };

/** Flattens judgments into per-form signals. Each judgment dates from its event. */
export function signalsFrom(judgmentList: JudgmentRecord[], eventsById: Map<string, RecordedEvent>): Signal[] {
  const out: Signal[] = [];
  // An exercise the learner flagged as bad never counts for or against them.
  const flagged = new Set([...eventsById.values()].filter((e) => e.kind === 'flag' && e.ref).map((e) => e.ref!));
  // Judgments can be rerun: only the newest model reading of each event counts.
  const latest = new Map<string, JudgmentRecord>();
  // Only bounded grades and language notices supply signals. An answer may also
  // have several interpretations in the ledger, independent of those grades.
  const grade = /^(?:rule:choice|(?:rule|tutor|rule_fallback):recall)-v\d+$/;
  const notice = /[:/]notice-v\d+$/;
  const externalTriage = /\/external-triage-v[123]$/;
  for (const j of judgmentList) {
    if ((!notice.test(j.source) && !externalTriage.test(j.source)) || (j.body as { failed?: string }).failed) continue;
    const seen = latest.get(j.eventId);
    if (!seen || seen.at <= j.at) latest.set(j.eventId, j);
  }
  for (const j of judgmentList) {
    const bounded = grade.test(j.source);
    if (!bounded && latest.get(j.eventId) !== j) continue;
    const event = eventsById.get(j.eventId);
    if (!event || flagged.has(event.id)) continue;
    const at = event.at;
    const practice = event.kind === 'answer';
    if (practice && event.context.kind === 'read') continue;
    if (bounded) {
      const body = j.body as ChoiceJudgment;
      const exercise = j.source.startsWith('rule:choice') ? 'choice' : 'recall';
      const right: Role = exercise === 'choice' ? 'recognized' : 'correct';
      const untested = event.context.untested as Untested[] | undefined;
      for (const form of body.targets) {
        const unused = untested?.find(item => item.form === form);
        out.push({ form, role: unused ? 'untested' : body.correct ? right : 'missed',
          at, seq: event.seq, eventId: event.id, evidence: event.text, practice, exercise,
          ...(unused?.requestEventId && { requestEventId: unused.requestEventId }),
          ...(body.targets.length === 1 && answerContrast(form, event, exercise, body.correct)) });
      }
      continue;
    }
    const n = externalTriage.test(j.source) ? correctionNotice(j.body as ExternalTriage) : j.body as Notice;
    const push = (form: string, role: Role, evidence?: string, gloss?: string) => {
      const confusedForms = n.confusions?.filter(c => c.form === form).flatMap(c => competingForm(form, c.confusedForm) ?? []);
      out.push({ form, role, at, seq: event.seq, eventId: event.id, evidence, practice,
        ...(confusedForms && { confusedForms }), ...(gloss && { gloss }) });
    };
    for (const use of n.uses) push(use.form, use.quality === 'natural' ? 'used' : 'flawed', event.text);
    for (const need of n.needs) push(need.form, 'needed', need.evidence, need.gloss);
    for (const x of n.intended) push(x.form, x.outcome === 'natural' ? 'used' : x.outcome === 'flawed' ? 'flawed' : 'avoided', event.text);
  }
  for (const event of eventsById.values()) {
    // Before lesson cards, teaching rode on the exercise card that checked it.
    if (event.kind === 'answer' && event.context.kind !== 'read' && event.context.taught && !flagged.has(event.id))
      for (const form of event.targets) out.push({ form, role: 'taught', at: event.at, eventId: event.id, practice: true });
    if (event.kind === 'lesson' && !event.context.correction) {
      const graduation = event.context.graduation as Assignment | undefined;
      const sentences = event.context.sentences as string[] | undefined;
      const readingSense = event.context.readingSense as ReadingSense | undefined;
      for (const form of event.targets) out.push({ form, role: 'taught', at: event.at, seq: event.seq, eventId: event.id, practice: true,
        graduation, sentences, ...(readingSense ? { readingSense } : {}) });
    }
  }
  return out;
}

/**
 * pressing: an open weakness or a word still settling. fresh: chosen and never taught.
 * purpose: what a card on this target is for. A new word is taught; a word taught on a
 * lesson card is settled by recall (stage: its first recall, a scheduled one, or the
 * check-up); a flaw or need in the learner's own Chinese is a weakness; anything else (a
 * miss, a word taught before lesson cards, the hosted app's due words) is a review. All
 * are tested by typed recall (session.ts formsFor).
 * life: the lifecycle of a word taught on a lesson card, under its assigned policy.
 * contrast: the learner has demonstrably confused this target with another form: a
 * miss on it twice, or a slip in their own Chinese followed by a bounded exercise on
 * it. A mapped contrast retires on its own recognition days. Only an open
 * comparison (or the original demonstration with no identifiable pair) allows choice.
 * refresh: the encounter that can ground a sentence-first opening before recall.
 */
export type Ranked = {
  target: Target; score: number; reasons: string[]; signals: number; pressing?: boolean; fresh?: boolean;
  purpose: 'teach' | 'review' | 'weakness' | 'settle'; contrast?: boolean; contrasts?: Contrast[];
  stage?: 'first' | 'scheduled' | 'checkup'; life?: Lifecycle; taughtWith?: string[];
  readingSense?: ReadingSense;
  refresh?: { eventId: string; evidence?: string; gloss?: string };
  refreshWhenDue?: Ranked['refresh'];
  comparisonRecall?: ComparisonRecall;
  lastUntestedSeq?: number;
  requestedDue?: string;
};
const production = new Set<Role>(['needed', 'flawed']);
/** Signals from a rule-judged (bounded) exercise. */
const bounded = new Set<Role>(['correct', 'recognized', 'missed']);

const ageDays = (at: string | null, now: number) => (at ? Math.max(0, (now - Date.parse(at)) / DAY) : UNKNOWN_AGE_DAYS);
const decay = (age: number, halfLife = HALF_LIFE_DAYS) => Math.pow(0.5, age / halfLife);

function hostedScore(t: Target, now: number): { score: number; reason?: string } {
  const h = t.hosted;
  if (!h || !h.dueAt || Date.parse(h.dueAt) > now) return { score: 0 };
  const interval = Math.max(24, h.intervalHours ?? 24) * 3_600_000;
  const due = Math.min(1, 0.5 + (now - Date.parse(h.dueAt)) / interval / 2);
  const missRate = h.incorrect / Math.max(1, h.attempts);
  const lastMiss = h.lastIncorrectAt ? decay((now - Date.parse(h.lastIncorrectAt)) / DAY, 30) : 0;
  const mistakes = Math.min(1, 0.6 * Math.min(1, missRate * 3) + 0.4 * lastMiss);
  const score = HOSTED_WEIGHT * due * (0.25 + 0.75 * mistakes);
  return {
    score,
    reason: 'due in the old app' + (h.incorrect ? ` · ${h.incorrect} of ${h.attempts} recalls missed` : ''),
  };
}

/** Share the same lesson and outcomes between scheduling and the graduation report. */
export function recallHistory(own: Signal[]) {
  const ordered = own.filter(s => s.at && (s.exercise || s.graduation))
    .sort((a, b) => a.at!.localeCompare(b.at!) || (a.seq ?? 0) - (b.seq ?? 0));
  let lesson: Signal | undefined;
  let unused: Signal | undefined;
  let requireForm = false;
  let outcomes: Outcome[] = [];
  for (const s of ordered) {
    if (s.graduation) {
      // Old journals used the first assignment. Only a new lesson following
      // an untested answer can replace it.
      if (!lesson || unused) {
        lesson = s;
        outcomes = [];
        requireForm = false;
        unused = undefined;
      }
    } else if (s.role === 'untested') {
      unused = s;
      requireForm = !!s.requestEventId;
      outcomes.push({ at: s.at!, untested: true, requested: requireForm });
    } else {
      if (s.exercise === 'recall') requireForm = false;
      outcomes.push({ at: s.at!, correct: s.role !== 'missed', typed: s.exercise === 'recall' });
    }
  }
  return { lesson, outcomes, unused, requireForm };
}

/**
 * Project current lifecycle, contrast, teaching and evidence by target.
 * Scores are diagnostic only. Curation gets no sorted or score-filtered list.
 * admitted: forms admitted to be taught, with the reason (admission.ts). A saved word that
 * was only asked about and not admitted is never offered for teaching; with no admissions
 * passed, none is.
 * zone: the learner's IANA time zone. Clean days, today's teaching and practice, and
 * recall due days are the learner's local days in it (day.ts).
 */
export function targetStates(targetList: Target[], signals: Signal[], nowDate: Date, zone: string, admitted: ReadonlyMap<string, string> = new Map(),
  contrasts = contrastsFrom(signals, zone), retired: ReadonlySet<string> = new Set()): Ranked[] {
  const now = nowDate.getTime();
  const day = (at: string | number) => learningDay(at, zone);
  const today = day(now);
  const byForm = new Map<string, Signal[]>();
  for (const s of signals) {
    const list = byForm.get(s.form) ?? [];
    list.push(s);
    byForm.set(s.form, list);
  }
  const ranked: Ranked[] = [];
  for (const t of targetList) {
    if (t.hosted?.dismissed || retired.has(t.form)) continue;
    const own = (byForm.get(t.form) ?? []).slice().sort((a, b) => ageDays(b.at, now) - ageDays(a.at, now));
    const reasons: string[] = [];
    let score = 0;
    let pressing = false;
    let fresh = false;
    let purpose: Ranked['purpose'] = 'review';
    let contrast = false;
    const pairs = contrasts.get(t.form)?.filter(pair => !retired.has(pair.confusedForm));
    let stage: Ranked['stage'];
    let settleScore = 0;
    let refreshSource: Signal | undefined;

    // A word taught on a lesson card follows its assigned policy; its misses and
    // teaching belong to that lifecycle, and only a slip in its use stays a weakness.
    const { lesson, outcomes, unused, requireForm } = recallHistory(own);
    const life = lesson ? lifecycle(lesson.graduation!.policy, lesson.at!, outcomes, zone) : undefined;
    if (life) {
      const due = isDue(life, today);
      if (life.state === 'first' || life.state === 'settling') pressing = true;
      if (due) {
        purpose = 'settle';
        stage = life.state === 'first' ? 'first' : life.state === 'graduated' ? 'checkup' : 'scheduled';
        settleScore = stage === 'first' ? FIRST_RECALL : DUE_RECALL;
      }
      if (life.state === 'settling' && life.clean === 0) refreshSource = lesson;
      reasons.push(
        `policy ${life.policy} · ` +
          (life.state === 'paused' ? 'untested · off schedule'
          : life.state === 'first' ? 'taught, first recall not done yet'
          : life.state === 'settling' ? `settling, ${life.clean} of ${life.needed} clean · ${due ? 'recall due' : 'next recall ' + life.due}`
          : life.state === 'graduated' ? `graduated · ${due ? 'check-up due' : 'check-up ' + life.due}`
          : 'graduated and checked'),
      );
    }
    const weak = own.filter((s) => (life ? production.has(s.role) : weakness[s.role]));
    if (weak.length) {
      const lastWeak = Math.min(...weak.map((s) => ageDays(s.at, now)));
      const cleanDays = new Set(own.filter((s) => clean(s) && ageDays(s.at, now) < lastWeak).map((s) => (s.at ? day(s.at) : '?'))).size;
      if (cleanDays >= GRADUATE_AFTER) reasons.push(`graduated after ${cleanDays} clean days`);
      else {
        const sum = weak.reduce((total, s) => total + weakness[s.role]! * decay(ageDays(s.at, now)), 0);
        score += sum * (1 - 0.35 * cleanDays);
        pressing = true;
        const slips = weak.filter((s) => production.has(s.role));
        if (slips.length && purpose !== 'settle') purpose = 'weakness';
        // An identified pair keeps its original demonstration even if another
        // slip later occurs. Unmapped history uses the original latest-slip gate.
        const slipAges = slips.map(s => ageDays(s.at, now));
        const slipAge = pairs ? Math.max(...slipAges) : Math.min(...slipAges);
        const demonstrated =
          weak.filter((s) => s.role === 'missed').length >= 2 ||
          (slips.length > 0 && own.some((s) => bounded.has(s.role) && ageDays(s.at, now) < slipAge));
        // Once a comparison is identifiable its own history governs choices.
        // Keep the existing refresh policy: retirement returns directly to recall.
        contrast = pairs ? pairs.some(pair => pair.state === 'open' && (demonstrated || pair.reopened)) : demonstrated;
        if (!life && !demonstrated && !contrast && !pairs?.some(pair => pair.state === 'retired')) {
          // Legacy teaching and undated history can raise priority. A refresh needs
          // a recent difficulty the learner has yet to recall or use independently.
          const recentWeakness = weak.findLast(
            (s) => s.role !== 'taught' && s.at !== null && ageDays(s.at, now) <= HALF_LIFE_DAYS,
          );
          if (recentWeakness && !own.some((s) => clean(s) && ageDays(s.at, now) < ageDays(recentWeakness.at, now)))
            refreshSource = recentWeakness;
        }
        const latest = weak[weak.length - 1];
        reasons.push(
          `${latest.role}${latest.evidence ? ` in “${latest.evidence.slice(0, 40)}”` : ''}` +
            (weak.length > 1 ? ` (+${weak.length - 1} earlier)` : '') +
            (cleanDays ? ` · ${cleanDays} clean day since` : ''),
        );
      }
    } else if (!own.some(s => s.role === 'taught' || s.exercise) &&
        (admitted.has(t.form) || (t.hosted?.inStash && t.hosted.mode === 'unstudied'))) {
      // A natural use or paraphrase is evidence for the tutor to weigh. Neither
      // establishes that an admitted first lesson has already happened.
      score += decay(ageDays(t.createdAt, now), 21);
      fresh = true;
      purpose = 'teach';
      reasons.push(admitted.has(t.form)
        ? (t.origin === 'saved' ? 'saved' : 'looked up') + ', not practiced yet · admitted: ' + admitted.get(t.form)
        : 'in the old stash, never taught');
    }

    const hosted = hostedScore(t, now);
    if (hosted.score) {
      score += hosted.score;
      reasons.push(hosted.reason!);
    }
    if (t.origin === 'imported' && own.length) reasons.push('also in the old app');
    // Practice already done today waits; a need noticed today does not.
    if (own.some((s) => s.practice && s.at && day(s.at) === today)) {
      score *= 0.3;
      reasons.push('practiced today');
    }
    // A due recall is not held back by practice today: the first recall belongs to
    // today's teaching, and a scheduled one is due at most once a day.
    score += settleScore;
    const refresh = refreshSource && t.kind !== 'construction'
      ? {
          eventId: refreshSource.eventId,
          ...(refreshSource.evidence ? { evidence: refreshSource.evidence } : {}),
          ...(refreshSource.gloss ? { gloss: refreshSource.gloss } : {}),
        }
      : undefined;
    ranked.push({
        target: t, score, reasons, signals: own.length, pressing, fresh, purpose,
        ...(unused && { lastUntestedSeq: unused.seq }),
        ...(requireForm && unused?.at && { requestedDue: addDays(day(unused.at), 1) }),
        ...(pairs && { contrasts: pairs }),
        ...(contrast && purpose !== 'settle' ? { contrast } : {}),
        ...(stage ? { stage } : {}),
        ...(life ? { life, taughtWith: lesson!.sentences ?? [] } : {}),
        ...(purpose === 'settle' && lesson?.readingSense ? { readingSense: lesson.readingSense } : {}),
        // Retain the source while waiting without offering a refresh early.
        ...(refresh && (life && !stage ? { refreshWhenDue: refresh } : { refresh })),
      });
  }
  return ranked;
}

/** Retained for historical reports and diagnostics only. */
export function rank(...args: Parameters<typeof targetStates>): Ranked[] {
  return targetStates(...args).filter(row => row.score > 0).sort((a, b) => b.score - a.score);
}
