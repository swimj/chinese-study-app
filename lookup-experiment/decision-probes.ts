import { z } from 'zod';
import { decisionArms } from './decision-provider.ts';

// Keep this one-pass, sense-only protocol separate from the paired replay arms.
export const probeTargets = {
  'd1-ultra': { ...decisionArms['d1-ultra'], route: 'alpha' },
  'd1-ultra-v1': { ...decisionArms['d1-ultra'], route: 'v1' },
  'pplx-decider-v1.2': { ...decisionArms['pplx-decider-v1.2'], route: 'v1' },
  jev: { ...decisionArms.jev, route: 'v1' },
  'd1.2': { ...decisionArms['d1.2'], route: 'v1' },
  'clef-flash': { model: 'cloudflare/clef-flash', route: 'cloudflare' },
  'luna-decisions': { ...decisionArms['luna-decisions'], route: 'openai' },
} as const;
export type ProbeArm = keyof typeof probeTargets;
export const probeArms = Object.keys(probeTargets) as ProbeArm[];
export const probeTimeoutMs = 6_000;
export const probe = z.strictObject({
  experiment: z.enum(['lookup-timing', 'lookup-candidates']),
  requested: z.enum(['new', 'reuse']),
  route: z.enum(['alpha', 'v1', 'cloudflare', 'openai']),
});
export const timing = z.strictObject({
  connection: z.enum(['new', 'reused', 'unknown']),
  setupMs: z.int().nonnegative().nullable(),
});
export type Probe = z.infer<typeof probe>;
export type Timing = z.infer<typeof timing>;
