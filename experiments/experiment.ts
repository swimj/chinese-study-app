import { createHash } from 'node:crypto';
import { z } from 'zod';
import { readerDecisionPolicy } from '../src/reading/decision-policy.ts';
import { decisionCases, type DecisionCase } from '../lookup-experiment/decision-cases.ts';
import { comparisonArms, decisionArms } from '../lookup-experiment/decision-provider.ts';
import { probeArms, probeTargets, probeTimeoutMs, timing, type Probe, type ProbeArm } from '../lookup-experiment/decision-probes.ts';
import { decisionQuestion, questionTypes } from '../lookup-experiment/decision-questions.ts';

export const projectName = 'mandarin-experiments';
export const serviceName = 'one-shot';
export const region = 'asia-southeast1-eqsg3a';
// Only print known Railway identifiers. An unexpected field could contain a secret.
export const railwayRegion = z.enum([region, 'europe-west4-drams3a', 'us-east4-eqdc4a', 'us-west2']);
export const limits = { calls: 264, milliseconds: 360_000 };
export const experiments = {
  lookup: { arms: comparisonArms, limits },
  'lookup-timing': { arms: ['d1-ultra'], limits: { calls: 132, milliseconds: 21 * 60_000 } },
  'lookup-candidates': { arms: probeArms, limits: { calls: 462, milliseconds: 48 * 60_000 } },
} as const;
export const manifest = z.strictObject({
  experiment: z.enum(['lookup', 'lookup-timing', 'lookup-candidates']),
  revision: z.string().regex(/^[a-f0-9]{40}$/), nonce: z.uuid(),
});
export type Run = z.infer<typeof manifest>;

export function trials(name: Run['experiment']) {
  const { presentation, threshold, timeoutMs } = readerDecisionPolicy;
  const n = decisionCases.length;
  function sense(arm: ProbeArm, fixture: DecisionCase, experiment: Probe['experiment'], requested: Probe['requested']) {
    const { model, route } = probeTargets[arm];
    return { caseId: fixture.id, arm, model, question: 'sense', repeat: 1, repeats: 1, presentation, threshold,
      timeoutMs: probeTimeoutMs, probe: { experiment, route, requested }, input: decisionQuestion(fixture, 'sense', presentation) };
  }
  if (name === 'lookup-timing') {
    // Both positions see the entire panel without asking the same question twice in a row.
    return decisionCases.flatMap((fixture, i) => [
      sense('d1-ultra', fixture, name, 'new'),
      sense('d1-ultra', decisionCases[(i + Math.floor(n / 2)) % n], name, 'reuse'),
    ]);
  }
  if (name === 'lookup-candidates') {
    // Interleave options over the same time span. Offset the cases to separate identical d1 prompts.
    return decisionCases.flatMap((_, i) => probeArms.map((arm, j) =>
      sense(arm, decisionCases[(i + Math.floor(j * n / probeArms.length)) % n], name, 'new')));
  }
  // As in decision-run.ts, ask both questions even when the unit gate says no.
  return comparisonArms.flatMap(arm => decisionCases.flatMap(fixture => questionTypes.map(question => ({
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
  timing: timing.optional(),
});
