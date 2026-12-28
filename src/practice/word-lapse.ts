// Rotation belongs to one open item in one Daily mix. The session scheduler
// still owns its single reserved retry and the gap before it can be shown.
import type { CardWriting } from './card-writing.ts';
import type { Card } from './practice.ts';
import type { RecallCallback } from '../tutor/situations/feedback.ts';

export type WordLapse = {
  form: string;
  /** A correction may already own the reservation under another accepted spelling. */
  sharedForm?: string;
  sourceAnswerId: string;
  firstMissId: string;
  remaining: 1 | 2;
  /** Retire coverage while keeping the session’s count of prepared variants. */
  released?: true;
  policy: 'alternate-original' | 'least-recent';
  /** Tutor callbacks can target another written form of this word. */
  variants: (RecallCallback['recall'] & { answer?: string; writing?: CardWriting })[];
  pending: string[];
};

export const inferredKind = (form: string) => /^\p{Script=Han}{1,2}$/u.test(form) ? 'word' : 'expression';
export const VARIANTS_PER_WORD = 2;

type Exercise = Pick<Card, 'prompt' | 'hint' | 'translation' | 'choices' | 'answer' | 'accepted' | 'explanation'> & { kind: 'choice' | 'recall'; writing?: CardWriting };

/** Choose at presentation time, when all cards that are ready can participate. */
export function rotatingExercise(lapse: WordLapse, original: Exercise, served: string[]): Exercise {
  const variants: Exercise[] = lapse.variants.map(cue => ({ ...cue, kind: 'recall', choices: [], answer: cue.answer ?? lapse.form }));
  const lastUse = (card: Exercise) => served.lastIndexOf(card.prompt);
  const leastRecent = (cards: Exercise[]) => cards.reduce((first, next) => lastUse(next) < lastUse(first) ? next : first);
  if (!variants.length) return original;
  const lastVariant = Math.max(...variants.map(lastUse));
  if (lastVariant < 0 || lastUse(original) > lastVariant) return leastRecent(variants);
  return lapse.policy === 'alternate-original' ? original : leastRecent([original, ...variants]);
}
