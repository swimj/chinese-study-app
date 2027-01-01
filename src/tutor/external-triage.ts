// Routing is committed with the note's review status. The capture event always
// retains what the outside tutor sent, including on a failed or retried review.
import { randomUUID } from 'node:crypto';
import type { Store } from '../storage/unit.ts';
import { learningMomentSchema } from './external-learning-moment.ts';
import { recordNoticedTargets } from '../practice/noticed-targets.ts';
import { appendEvent, type RecordedEvent } from '../storage/record.ts';
import type { ExternalMoment, ExternalTriage } from './situations/external-triage.ts';
import type { Notice } from './situations/notice.ts';
import { addWord, type WordIntake, type SavedWordItem } from '../intake/word-intake.ts';

export type NoteTriage =
  | { status: 'pending'; requestId: string }
  | { status: 'failed' }
  | { status: 'done'; reason: string; words: { form: string; intakeId: string }[]; corrections: string[]; material: boolean };

export function capturedMoment(title: string, event: RecordedEvent): ExternalMoment {
  if (event.kind !== 'externalLearningMoment' || event.context.source !== 'ChatGPT')
    throw new Error('Missing original external tutor capture');
  return learningMomentSchema.parse({
    title, forms: event.context.forms, learnerQuote: event.text, difficulty: event.context.difficulty,
    explicitSave: event.context.explicitSave, tutorFeedback: event.context.tutorSaid,
  });
}

/** Only an attributed production slip supplies a notice signal. Receptive
 * questions have their own admission, even when they accompany a correction. */
export function correctionNotice({ corrections }: ExternalTriage): Notice {
  return {
    intended: [], uses: [],
    needs: corrections.map(({ form, kind, gloss, evidence, note }) => ({ form, kind, gloss, evidence, note })),
    confusions: corrections.map(({ form, flawedForm, evidence }) => ({ form, confusedForm: flawedForm, evidence })),
  };
}

export function routeExternalMoment(
  db: Store, state: { wordIntakes: WordIntake[]; saved: SavedWordItem[] },
  event: RecordedEvent, moment: ExternalMoment, decision: ExternalTriage, at: string,
): Extract<NoteTriage, { status: 'done' }> {
  const intent = moment.explicitSave ? 'save' : 'ask';
  const context = [
    'Learner in ChatGPT · ' + moment.learnerQuote, 'Learning point · ' + moment.difficulty,
    ...(moment.tutorFeedback ? ['ChatGPT feedback · ' + moment.tutorFeedback] : []),
  ].join('\n');
  const words = decision.words.map(form => {
    const intakeId = randomUUID();
    addWord(state.wordIntakes, state.saved, { type: 'addWord', id: intakeId, text: form, context }, intent, { externalNoteId: event.id });
    appendEvent(db, { id: intakeId, at, kind: 'addWord', surface: 'externalTutor', ref: event.id,
      text: form, context: { context, sent: moment.learnerQuote, intent } });
    return { form, intakeId };
  });
  if (decision.corrections.length) recordNoticedTargets(db, event, correctionNotice(decision), at, { teachAttributedSlips: true });
  return { status: 'done', reason: decision.reason, words, corrections: decision.corrections.map(c => c.form), material: decision.material };
}
