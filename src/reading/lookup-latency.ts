import type { ReaderLookupDecision } from './reader-lookup-service.ts';

type Evidence = ReaderLookupDecision['evidence'];
export type LookupTimingEvidence = {
  latency: Evidence['latency'];
  calls: readonly Pick<Evidence['calls'][number], 'stage' | 'saveMs' | 'elapsedMs'>[];
};

export function lookupSample(decisionId: string, evidence: LookupTimingEvidence) {
  const { route, dictionaryMs, catalogMs } = evidence.latency;
  const decision = evidence.calls.find(call => call.stage === 'decision');
  const context = evidence.calls.find(call => call.stage === 'context');
  return { decisionId, route, dictionaryMs, catalogMs,
    decisionSaveMs: decision?.saveMs ?? null, decisionMs: decision?.elapsedMs ?? null,
    contextSaveMs: context?.saveMs ?? null, contextMs: context?.elapsedMs ?? null };
}

type StoredLookup = Omit<ReturnType<typeof lookupSample>, 'decisionMs' | 'decisionSaveMs' | 'contextSaveMs'> & {
  decisionMs?: number | null; selectorMs?: number | null; decisionSaveMs?: number | null; contextSaveMs?: number | null;
  serverMs: number; clientMs?: number;
};
const stages = ['dictionaryMs', 'catalogMs', 'decisionSaveMs', 'decisionMs', 'selectorMs',
  'contextSaveMs', 'contextMs', 'modelMs', 'serverMs', 'clientMs'] as const;
type Timings = ReturnType<typeof lookupBreakdown>['timings'];
type Measurement = { actionId: string; startedAt: string; route: string; timings: Timings };

export function lookupBreakdown(record: string) {
  const { route, dictionaryMs, catalogMs, decisionSaveMs = null, decisionMs = null, selectorMs = null,
    contextSaveMs = null, contextMs, serverMs, clientMs = null } = JSON.parse(record) as StoredLookup;
  const modelTimes = [decisionMs, selectorMs, contextMs].filter(ms => ms !== null);
  const modelMs = modelTimes.length ? modelTimes.reduce((sum, ms) => sum + ms, 0) : null;
  return { route, timings: { dictionaryMs, catalogMs, decisionSaveMs, decisionMs, selectorMs,
    contextSaveMs, contextMs, modelMs, serverMs, clientMs } };
}

function stageSummary(rows: Measurement[]) {
  return Object.fromEntries(stages.map(stage => {
    const values = rows.map(row => row.timings[stage]).filter(ms => ms !== null).sort((a, b) => a - b);
    const count = values.length;
    const median = count ? (values[Math.floor((count - 1) / 2)] + values[Math.floor(count / 2)]) / 2 : null;
    const p90 = count ? values[Math.ceil(count * 0.9) - 1] : null;
    return [stage, { count, median, p90 }] as const;
  }));
}

export function lookupLatencyReport<Call>(actions: readonly { id: string; startedAt: string; lookupLatency: string | null }[],
  callsFor: (id: string) => Call[]) {
  const samples: Measurement[] = actions.flatMap(row => row.lookupLatency ? [{
    actionId: row.id, startedAt: row.startedAt, ...lookupBreakdown(row.lookupLatency),
  }] : []);
  const groups = new Map<string, Measurement[]>();
  for (const sample of samples) {
    const group = groups.get(sample.route);
    if (group) group.push(sample);
    else groups.set(sample.route, [sample]);
  }
  const routes = Array.from(groups, ([route, rows]) => ({ route, count: rows.length, stages: stageSummary(rows) }))
    .sort((a, b) => b.count - a.count || a.route.localeCompare(b.route));
  const slowest = samples.toSorted((a, b) => b.timings.serverMs - a.timings.serverMs).slice(0, 10)
    .map(sample => ({ ...sample, calls: callsFor(sample.actionId) }));
  return { count: samples.length, stages: stageSummary(samples), routes, slowest };
}
