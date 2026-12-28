import { asPair, knowsPair, type Pair, type ContrastQuiz } from './contrast-lessons.ts';
import type { CorrectionLesson } from '../tutor/situations/correction-lesson.ts';
import type { Signal } from './priority.ts';
import type { NoticedCorrection, RecordedEvent, Target } from '../storage/record.ts';
import { RECALL_GAP } from './session.ts';

/** The filled-in answer belongs to this cue; its target remains the reusable citation. */
export type PreparedCorrectionRecall = CorrectionLesson['recall'] & { id: string };
type NoticedRecall = PreparedCorrectionRecall & {
  kind: 'recall'; purpose: 'weakness'; targets: [string]; choices: []; source: string; sourceIsEncounter: true;
  correction: NoticedCorrection; followUpTo: string;
};

export type CorrectionPractice = {
  introductions: Map<string, NoticedCorrection>;
  heldForms: Set<string>;
  knownContrasts: Pair[];
  waiting: { card: NoticedRecall | ContrastQuiz; ready: boolean }[];
};

export const correctionForms = (correction: NoticedCorrection) => [correction.form, ...correction.relatedForms];

/** Completed lessons keep their prepared cue across sessions. Count completed cards
 * for normal spacing. The session can offer a waiting cue sooner when it closes. */
export function correctionPractice(targets: Target[], events: RecordedEvent[], signals: Signal[],
  retired: ReadonlySet<string> = new Set()): CorrectionPractice {
  const knownContrasts: Pair[] = [];
  const introduced = new Set<string>();
  const answered = new Set<string>();
  const completedLessons = new Set<string>();
  const heldForms = new Set<string>();
  const waiting: CorrectionPractice['waiting'] = [];
  let laterCards = 0;
  for (let i = events.length - 1; i >= 0; i--) {
    const event = events[i];
    if (event.kind === 'knownContrast') {
      const pair = asPair(event.context.contrastPair);
      if (!pair) throw new Error('Missing pair for contrast feedback');
      knownContrasts.push(pair);
    }
    if (event.kind === 'answer' && event.ref && (event.context.correction || event.context.contrastPair)) {
      answered.add(event.ref);
      // A replacement for a skipped cue has its own ID and the original lesson as parent.
      if (typeof event.context.followUpTo === 'string') completedLessons.add(event.context.followUpTo);
    }
    if (event.kind === 'lesson' && event.context.contrastPair) {
      const quiz = event.context.quiz as ContrastQuiz | undefined;
      if (!quiz?.id || !event.ref || quiz.followUpTo !== event.ref) throw new Error('Missing quiz for contrast lesson');
      const forms = quiz.contrastPair;
      if (!completedLessons.has(event.ref) && !answered.has(quiz.id) && !knowsPair(knownContrasts, forms) && !forms.some(f => retired.has(f))) {
        for (const form of forms) heldForms.add(form);
        waiting.push({ ready: laterCards >= RECALL_GAP, card: quiz });
      }
    }
    if (event.kind === 'lesson' && event.context.correction) {
      const correction = event.context.correction as NoticedCorrection;
      const recall = event.context.recall as PreparedCorrectionRecall | undefined;
      if (!recall?.id || !event.ref) throw new Error('Missing recall for a noticed lesson');
      introduced.add(correction.eventId + '/' + correction.form);
      const group = correctionForms(correction);
      if (!group.some(form => retired.has(form)) && !retired.has(recall.answer) && !completedLessons.has(event.ref) && !answered.has(recall.id)) {
        for (const form of group) heldForms.add(form);
        waiting.push({ ready: laterCards >= RECALL_GAP, card: {
          ...recall, kind: 'recall', purpose: 'weakness', targets: [correction.form], choices: [],
          source: correction.line, sourceIsEncounter: true, correction, followUpTo: event.ref,
        } });
      }
    }
    if (event.kind === 'answer' || event.kind === 'lesson' || event.kind === 'refresh' || event.kind === 'reminder') laterCards++;
  }
  const introductions = new Map<string, NoticedCorrection>();
  const slips = new Set(signals.filter(s => s.role === 'needed' || s.role === 'flawed').map(s => s.eventId + '/' + s.form));
  for (const target of targets) {
    const correction = target.correction;
    // A group lesson teaches all of its members. Other members can still rank for individual practice.
    if (correction && !correctionForms(correction).some(form => retired.has(form)) &&
        !introduced.has(correction.eventId + '/' + correction.form) && slips.has(correction.eventId + '/' + correction.form))
      introductions.set(target.form, correction);
  }
  for (const form of introductions.keys()) heldForms.add(form);
  return { introductions, heldForms, knownContrasts, waiting: waiting.reverse() };
}
