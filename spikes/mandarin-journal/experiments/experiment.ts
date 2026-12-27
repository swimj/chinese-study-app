import { createHash } from 'node:crypto';
import { z } from 'zod';
import { readerDecisionPolicy } from '../decision-policy.ts';
import { decisionCases } from '../lookup-experiment/decision-cases.ts';
import { comparisonArms, decisionArms } from '../lookup-experiment/decision-provider.ts';
import { decisionQuestion, questionTypes } from '../lookup-experiment/decision-questions.ts';

export const projectName = 'mandarin-experiments';
export const serviceName = 'one-shot';
export const region = 'asia-southeast1-eqsg3a';
export const limits = { calls: 264, milliseconds: 360_000 };

// As in decision-run.ts, ask both questions even when the unit gate says no.
export const experiments = {
  lookup: { arms: comparisonArms, fixtures: decisionCases, policy: readerDecisionPolicy },
};
export const manifest = z.strictObject({
  experiment: z.enum(['lookup']), revision: z.string().regex(/^[a-f0-9]{40}$/), nonce: z.uuid(),
});
export type Run = z.infer<typeof manifest>;

export function trials(name: Run['experiment']) {
  const { arms, fixtures, policy: { presentation, threshold, timeoutMs } } = experiments[name];
  return arms.flatMap(arm => fixtures.flatMap(fixture => questionTypes.map(question => ({
    caseId: fixture.id, arm, model: decisionArms[arm].model, question, repeat: 1, repeats: 1,
    presentation, threshold, timeoutMs, input: decisionQuestion(fixture, question, presentation),
  }))));
}

// Bind the log stream to the exact upload without publishing Railway identifiers.
export function prefix(run: Run, deployment: string) {
  return 'experiment/' + createHash('sha256').update(run.nonce + '/' + deployment).digest('hex') + ' ';
}

const probability = z.number().min(0).max(1);
export const observation = z.strictObject({
  index: z.int().nonnegative(), at: z.iso.datetime(), elapsedMs: z.int().nonnegative(),
  selectedId: z.string().regex(/^(yes|no|[A-Z])$/).nullable(),
  probabilities: z.record(z.string().regex(/^(yes|no|[A-Z])$/), probability).nullable(),
  confidence: probability.nullable(), providerConfidence: probability.nullable(),
  costUsd: z.number().nonnegative().nullable(),
  error: z.string().regex(/^(Decision timed out|Decision transport failed|Invalid decision|HTTP \d{3})$/).nullable(),
});
