import type { DecisionOption } from '../../lookup-experiment/decision-provider.ts';

export const meaningRecallArms = ['meaning-binary', 'meaning-graded'] as const;
export const recallArms = ['blank-binary', 'blank-graded', 'speaker-binary', 'speaker-graded', ...meaningRecallArms] as const;
export type RecallArm = typeof recallArms[number];
export type RecallQuestionInput = { sentence: string; cue: string; translation?: string; accepted: readonly string[]; answer: string };

const binary = [{ id: 'yes', label: 'Fits as written' }, { id: 'no', label: 'Does not fit as written' }] as const;
const graded = [
  { id: 'fits', label: 'Fits the sentence and cue as written' },
  { id: 'typo', label: 'A likely typing or character-selection slip would need correcting to fit' },
  { id: 'cue_mismatch', label: 'Natural in this sentence but expresses something different from the cue' },
  { id: 'miss', label: 'Otherwise fails to complete the sentence naturally for the requested meaning' },
] as const satisfies readonly DecisionOption[];
export const recallGradeIds = graded.map(({ id }) => id);

const context = 'The ** markers enclose the exact characters the learner put in a Mandarin blank. Read the completed sentence and English cue. The accepted forms illustrate the intended meaning. A different expression can do the same job. Judge the characters as written, including their grammar on both sides of the blank.';
const framings = {
  blank: 'Does this answer fit the blank for what the cue asks?',
  speaker: 'Would a fluent Mandarin speaker accept what the learner wrote here as a natural way to say what the cue asks?',
  meaning: 'In this sentence, does the learner’s wording convey the same meaning as an accepted answer for this cue?',
};

// The recorded trial hashes depend on the exact question, options and state.
export function recallQuestion(arm: RecallArm, { sentence, cue, translation, accepted, answer }: RecallQuestionInput) {
  const framing = arm.startsWith('blank-') ? 'blank' : arm.startsWith('speaker-') ? 'speaker' : 'meaning';
  return {
    question: context + '\n' + framings[framing],
    options: arm.endsWith('-binary') ? binary : graded,
    state: { passage: sentence.replace('____', () => '**' + answer + '**'), cue, ...(translation && { translation }), accepted },
  };
}
