import type { DatabaseSync } from 'node:sqlite';
import type { ReaderLookupDecision } from './reader-lookup-service.ts';

type Evidence = ReaderLookupDecision['evidence'];
export type LookupTimingEvidence = {
  latency: Evidence['latency'];
  calls: readonly Pick<Evidence['calls'][number], 'stage' | 'elapsedMs'>[];
};

export function lookupSample(decisionId: string, evidence: LookupTimingEvidence) {
  const { route, dictionaryMs, catalogMs } = evidence.latency;
  return { decisionId, route, dictionaryMs, catalogMs,
    decisionMs: evidence.calls.find(call => call.stage === 'decision')?.elapsedMs ?? null,
    contextMs: evidence.calls.find(call => call.stage === 'context')?.elapsedMs ?? null };
}

type StoredLookup = Omit<ReturnType<typeof lookupSample>, 'decisionMs'> & {
  decisionMs?: number | null; selectorMs?: number | null; serverMs: number; clientMs?: number;
};
const stages = ['dictionaryMs', 'catalogMs', 'decisionMs', 'selectorMs', 'contextMs', 'modelMs', 'serverMs', 'clientMs'] as const;
type Timings = ReturnType<typeof lookupBreakdown>['timings'];
type Measurement = { actionId: string; startedAt: string; route: string; timings: Timings };

export function lookupBreakdown(record: string) {
  const { route, dictionaryMs, catalogMs, decisionMs = null, selectorMs = null, contextMs, serverMs, clientMs } = JSON.parse(record) as StoredLookup;
  const modelTimes = [decisionMs, selectorMs, contextMs].filter(ms => ms !== null);
  const modelMs = modelTimes.length ? modelTimes.reduce((sum, ms) => sum + ms, 0) : null;
  return { route, timings: { dictionaryMs, catalogMs, decisionMs, selectorMs, contextMs, modelMs, serverMs, clientMs: clientMs ?? null } };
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

export function lookupLatencyReport<Call>(db: DatabaseSync, since: string, callsFor: (id: string) => Call[]) {
  const samples: Measurement[] = db.prepare(`SELECT id,startedAt,lookupLatency FROM activity_spans
    WHERE kind='action' AND startedAt>=? AND lookupLatency IS NOT NULL ORDER BY startedAt DESC,rowid DESC`).all(since).map(row => ({
      actionId: String(row.id), startedAt: String(row.startedAt), ...lookupBreakdown(String(row.lookupLatency)),
    }));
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
