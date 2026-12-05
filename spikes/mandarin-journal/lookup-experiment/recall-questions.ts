import { createHash } from 'node:crypto';
import { z } from 'zod';
import type { DecisionOption } from './decision-provider.ts';
import { goldLabel, type RecallCase } from './recall-cases.ts';

// Pin the historical experiment even if the reader later changes its policy.
export const recallPolicy = { model: 'liquid/d1-ultra', threshold: 0.90, timeoutMs: 1_200 } as const;
export const recallArms = ['blank-binary', 'blank-graded', 'speaker-binary', 'speaker-graded', 'meaning-binary', 'meaning-graded'] as const;
export type RecallArm = typeof recallArms[number];
const binary = [{ id: 'yes', label: 'Fits as written' }, { id: 'no', label: 'Does not fit as written' }];
const binaryChoice = z.enum(['yes', 'no']);
const graded = [
  { id: 'fits', label: 'Fits the sentence and cue as written' },
  { id: 'typo', label: 'A likely typing or character-selection slip would need correcting to fit' },
  { id: 'cue_mismatch', label: 'Natural in this sentence but expresses something different from the cue' },
  { id: 'miss', label: 'Otherwise fails to complete the sentence naturally for the requested meaning' },
] satisfies DecisionOption[];

const context = 'The ** markers enclose the exact characters the learner put in a Mandarin blank. Read the completed sentence and English cue. The accepted forms illustrate the intended meaning. A different expression can do the same job. Judge the characters as written, including their grammar on both sides of the blank.';
const framings = {
  blank: 'Does this answer fit the blank for what the cue asks?',
  speaker: 'Would a fluent Mandarin speaker accept what the learner wrote here as a natural way to say what the cue asks?',
  meaning: 'In this sentence, does the learner’s wording convey the same meaning as an accepted answer for this cue?',
};

export function recallQuestion(arm: RecallArm, fixture: RecallCase) {
  const framing = arm.startsWith('blank-') ? 'blank' : arm.startsWith('speaker-') ? 'speaker' : 'meaning';
  return {
    question: context + '\n' + framings[framing],
    options: arm.endsWith('-binary') ? binary : graded,
    state: {
      passage: fixture.sentence.replace('____', '**' + fixture.answer + '**'),
      cue: fixture.cue, accepted: fixture.accepted,
    },
  };
}

export function parseChoice(arm: RecallArm, id: string) {
  if (arm.endsWith('-binary')) return binaryChoice.parse(id) === 'yes' ? 'fits' : 'nonfit';
  return goldLabel.parse(id);
}

export function trialHash(arm: RecallArm, fixture: RecallCase) {
  return createHash('sha256').update(JSON.stringify([recallPolicy, arm, recallQuestion(arm, fixture), fixture])).digest('hex');
}
