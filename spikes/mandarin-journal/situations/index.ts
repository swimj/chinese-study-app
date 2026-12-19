import type { TurnContext, TutorResult } from '../tutor.ts';
import { capture } from './capture.ts';
import { externalTriage } from './external-triage.ts';
import { ask } from './ask.ts';
import { followUp } from './follow-up.ts';
import { feedback, FEEDBACK_PROMPT } from './feedback.ts';
import { reveal } from './reveal.ts';
import { practiceGen, topicPreference, topicPreferencePrompt } from './practice.ts';
import { reflect } from './reflect.ts';
import { wordIntake } from './word-intake.ts';
import { mediaConsider } from './media.ts';
import { notice, NOTICE_PROMPT } from './notice.ts';
import { wordVariant } from './word-variant.ts';
import { reminder } from './reminder.ts';
import { refresh } from './refresh.ts';
import { correctionLesson } from './correction-lesson.ts';
import { teach } from './teach.ts';
import { admit } from './admit.ts';

import { conversationVoice, voice } from './core.ts';
export { voice, type TutorAction } from './core.ts';
export type { Reflection } from './reflect.ts';

export const situations = { ask, capture, externalTriage, wordIntake, reflect, feedback, followUp, reveal, practiceGen, topicPreference, mediaConsider, notice, teach, correctionLesson, reminder, refresh, wordVariant, admit };
export type SituationName = keyof typeof situations;
export type SituationOutput<K extends SituationName> = ReturnType<(typeof situations)[K]['validate']>;

// Model activity used the bare situation name before its first version bump.
export const promptVersions: Record<SituationName, string> = {
  ask: 'ask-v4',
  capture: 'capture-v2',
  externalTriage: 'external-triage-v2',
  wordIntake: 'wordIntake-v3',
  reflect: 'reflect-v2',
  feedback: FEEDBACK_PROMPT,
  followUp: 'follow-up-v1',
  reveal: 'reveal-v4',
  practiceGen: 'practiceGen-v7',
  topicPreference: topicPreferencePrompt,
  mediaConsider: 'mediaConsider',
  notice: NOTICE_PROMPT,
  teach: 'teach-v4',
  correctionLesson: 'correctionLesson-v6',
  reminder: 'reminder-v1',
  refresh: 'refresh-v5',
  wordVariant: 'wordVariant-v4',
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
    case 'followUp':
      return 'followUp';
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
    case 'reminder':
      return 'reminder';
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
  if (situation.standalone) return situation.instructions;
  const prefix = name === 'ask' || name === 'reflect' ? conversationVoice : voice;
  return prefix + '\n\n' + situation.instructions;
}

const validators: { [K in SituationName]: (result: TutorResult, input: TurnContext) => SituationOutput<K> } = {
  ask: ask.validate,
  capture: capture.validate,
  externalTriage: externalTriage.validate,
  wordIntake: wordIntake.validate,
  reflect: reflect.validate,
  feedback: feedback.validate,
  followUp: followUp.validate,
  reveal: reveal.validate,
  practiceGen: practiceGen.validate,
  topicPreference: topicPreference.validate,
  mediaConsider: mediaConsider.validate,
  notice: notice.validate,
  teach: teach.validate,
  correctionLesson: correctionLesson.validate,
  reminder: reminder.validate,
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
