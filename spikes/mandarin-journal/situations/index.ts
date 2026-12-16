import type { TurnContext, TutorResult } from '../tutor.ts';
import { capture } from './capture.ts';
import { externalTriage } from './external-triage.ts';
import { ask } from './ask.ts';
import { feedback, FEEDBACK_PROMPT } from './feedback.ts';
import { reveal } from './reveal.ts';
import { practiceGen, topicPreference, topicPreferencePrompt } from './practice.ts';
import { reflect } from './reflect.ts';
import { wordIntake } from './word-intake.ts';
import { mediaConsider } from './media.ts';
import { notice, NOTICE_PROMPT } from './notice.ts';
import { wordVariant } from './word-variant.ts';
import { reminderRepair } from './reminder.ts';
import { refresh } from './refresh.ts';
import { correctionLesson } from './correction-lesson.ts';
import { teach } from './teach.ts';
import { admit } from './admit.ts';

import { voice } from './core.ts';
export { voice, type TutorAction } from './core.ts';
export type { Reflection } from './reflect.ts';

export const situations = { ask, capture, externalTriage, wordIntake, reflect, feedback, reveal, practiceGen, topicPreference, mediaConsider, notice, teach, correctionLesson, reminderRepair, refresh, wordVariant, admit };
export type SituationName = keyof typeof situations;
export type SituationOutput<K extends SituationName> = ReturnType<(typeof situations)[K]['validate']>;

// Model activity used the bare situation name before its first version bump.
export const promptVersions: Record<SituationName, string> = {
  ask: 'ask-v3',
  capture: 'capture-v2',
  externalTriage: 'external-triage-v2',
  wordIntake: 'wordIntake-v2',
  reflect: 'reflect-v2',
  feedback: FEEDBACK_PROMPT,
  reveal: 'reveal-v2',
  practiceGen: 'practiceGen-v4',
  topicPreference: topicPreferencePrompt,
  mediaConsider: 'mediaConsider',
  notice: NOTICE_PROMPT,
  teach: 'teach-v3',
  correctionLesson: 'correctionLesson-v4',
  reminderRepair: 'reminderRepair-v1',
  refresh: 'refresh-v3',
  wordVariant: 'wordVariant-v3',
  admit: 'admit',
};

export function situationFor(trigger: TurnContext['trigger']): SituationName {
  switch (trigger) {
    case 'externalTriage':
      return 'externalTriage';
    case 'capture':
      return 'capture';
    case 'ask':
      return 'ask';
    case 'miss':
    case 'answer':
      return 'feedback';
    case 'reveal':
      return 'reveal';
    case 'practice':
      return 'practiceGen';
    case 'topicPreference':
      return 'topicPreference';
    case 'reflect':
      return 'reflect';
    case 'wordIntake':
      return 'wordIntake';
    case 'mediaConsider':
      return 'mediaConsider';
    case 'notice':
      return 'notice';
    case 'wordVariant':
      return 'wordVariant';
    case 'reminderRepair':
      return 'reminderRepair';
    case 'refresh':
      return 'refresh';
    case 'correctionLesson':
      return 'correctionLesson';
    case 'teach':
      return 'teach';
    case 'admit':
      return 'admit';
  }
}

export function instructionsFor(name: SituationName): string {
  const situation: { instructions: string; standalone?: boolean } = situations[name];
  return situation.standalone ? situation.instructions : voice + '\n\n' + situation.instructions;
}

const validators: { [K in SituationName]: (result: TutorResult, input: TurnContext) => SituationOutput<K> } = {
  ask: ask.validate,
  capture: capture.validate,
  externalTriage: externalTriage.validate,
  wordIntake: wordIntake.validate,
  reflect: reflect.validate,
  feedback: feedback.validate,
  reveal: reveal.validate,
  practiceGen: practiceGen.validate,
  topicPreference: topicPreference.validate,
  mediaConsider: mediaConsider.validate,
  notice: notice.validate,
  teach: teach.validate,
  correctionLesson: correctionLesson.validate,
  reminderRepair: reminderRepair.validate,
  refresh: refresh.validate,
  wordVariant: wordVariant.validate,
  admit: admit.validate,
};

/** Validates a live or demo tutor result against one situation's contract. */
export function validateTurn<K extends SituationName>(
  name: K,
  result: TutorResult,
  input: TurnContext,
): SituationOutput<K> {
  if (situationFor(input.trigger) !== name) throw new Error('Trigger ' + input.trigger + ' does not belong to ' + name);
  return validators[name](result, input);
}
