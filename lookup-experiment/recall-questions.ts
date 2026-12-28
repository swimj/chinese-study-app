import { createHash } from 'node:crypto';
import { z } from 'zod';
import { recallQuestion, type RecallArm } from '../src/practice/recall-decision-question.ts';
import { goldLabel, type RecallCase } from './recall-cases.ts';

export { recallArms, recallQuestion, type RecallArm } from '../src/practice/recall-decision-question.ts';

// Pin the historical experiment even if the journal later changes its policy.
export const recallPolicy = { model: 'liquid/d1-ultra', threshold: 0.90, timeoutMs: 1_200 } as const;
const binaryChoice = z.enum(['yes', 'no']);

export function parseChoice(arm: RecallArm, id: string) {
  if (arm.endsWith('-binary')) return binaryChoice.parse(id) === 'yes' ? 'fits' : 'nonfit';
  return goldLabel.parse(id);
}

export function trialHash(arm: RecallArm, fixture: RecallCase, model: string = recallPolicy.model) {
  return createHash('sha256').update(JSON.stringify([{ ...recallPolicy, model }, arm, recallQuestion(arm, fixture), fixture])).digest('hex');
}
