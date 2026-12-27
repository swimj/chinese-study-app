import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { z } from 'zod';
import { questionTypes } from './decision-questions.ts';
import { recallArms } from './recall-questions.ts';
import { exportDecisions } from './export-decisions.ts';
import { loadRecallTrials, recallCost } from './recall-metrics.ts';

// Frozen, shareable observations. Keep fixture IDs and numerical evidence only.
const observation = z.object({
  arm: z.string(), question: z.enum([...questionTypes, ...recallArms]), caseId: z.string(), gold: z.string(),
  repeat: z.number().int().positive().optional(),
  winner: z.string().nullable(), probability: z.number().min(0).max(1).nullable(),
  ms: z.number().nonnegative(), usd: z.number().nonnegative().nullable(),
});
type Observation = z.infer<typeof observation>;

function loadObservations(kind: string, paths: string[]): Observation[] {
  if (kind === 'lookup') return exportDecisions(paths).rows.map(r => ({
    arm: r.model, question: r.question, caseId: r.caseId, gold: r.gold, winner: r.prediction,
    ...(r.repeat !== 1 && { repeat: r.repeat }),
    probability: r.confidence, ms: r.latencyMs, usd: r.costUsd,
  }));
  if (kind === 'recall') return loadRecallTrials(paths).map(({ evidence: e, fixture, prediction }) => ({
    arm: e.model, question: e.arm, caseId: fixture.id,
    gold: e.arm.endsWith('-binary') && fixture.gold !== 'fits' ? 'nonfit' : fixture.gold,
    winner: prediction, probability: e.confidence, ms: e.elapsedMs,
    usd: recallCost(e),
  }));
  if (kind === 'replay') {
    const seen = new Set<string>();
    return paths.flatMap(path => readFileSync(path, 'utf8').trimEnd().split('\n').map((line, i) => {
      const row = observation.parse(JSON.parse(line));
      if ((row.winner === null) !== (row.probability === null)) throw new Error('Inconsistent winner in ' + path);
      const key = JSON.stringify([row.arm, row.question, row.caseId, row.repeat ?? 1]);
      if (seen.has(key)) throw new Error(`Duplicate trial in ${path}:${i + 1}. Score each date separately.`);
      seen.add(key);
      return row;
    }));
  }
  throw new Error('Expected lookup, recall or replay');
}

function positive(r: Observation) {
  if (r.question === 'unit') return r.winner === 'yes';
  if (r.question === 'sense') return r.winner !== null && r.winner !== 'none';
  return r.winner === 'fits';
}

function report(rows: Observation[]) {
  const groups = new Map<string, Observation[]>();
  for (const r of rows) {
    const key = r.arm + ' | ' + r.question;
    const group = groups.get(key);
    if (group) group.push(r);
    else groups.set(key, [r]);
  }
  console.log('| Model and presentation | Question | Cutoff | Raw correct | Correct/decided | Decided/all | False/accepted | Below | Errors | p50/p90 ms | USD/priced call |');
  console.log('|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|');
  for (const [label, group] of groups) {
    const n = group.length;
    const ms = group.map(r => r.ms).sort((a, b) => a - b);
    const median = (ms[Math.floor((n - 1) / 2)] + ms[Math.floor(n / 2)]) / 2;
    const costs = group.flatMap(r => r.usd === null ? [] : [r.usd]);
    const cost = costs.length ? (costs.reduce((a, b) => a + b, 0) / costs.length).toFixed(8) : '—';
    const errors = group.filter(r => r.winner === null).length;
    for (const cutoff of [0.85, 0.90]) {
      const decided = group.filter(r => r.winner !== null && r.probability !== null && r.probability >= cutoff);
      const accepted = decided.filter(positive);
      const correct = (r: Observation) => r.gold === r.winner;
      console.log('| ' + [label, cutoff.toFixed(2), group.filter(correct).length + '/' + n,
        decided.filter(correct).length + '/' + decided.length, decided.length + '/' + n,
        accepted.filter(r => !correct(r)).length + '/' + accepted.length, n - decided.length - errors, errors,
        median + ' / ' + ms[Math.ceil(0.9 * n) - 1], cost + ' (' + costs.length + '/' + n + ')'].join(' | ') + ' |');
    }
  }
  console.log('\n| Model and presentation | Question | Newly accepted case | Pass | Probability | Winner | Gold | Verdict |');
  console.log('|---|---|---|---:|---:|---|---|---|');
  for (const r of rows.filter(r => positive(r) && r.probability !== null && r.probability >= 0.85 && r.probability < 0.90)) {
    console.log('| ' + [r.arm, r.question, r.caseId, r.repeat ?? 1, r.probability, r.winner, r.gold,
      r.winner === r.gold ? 'Correct' : 'False accept'].join(' | ') + ' |');
  }
}

const { values, positionals: [kind, ...paths] } = parseArgs({ allowPositionals: true,
  options: { shareable: { type: 'boolean' } } });
if (!kind || !paths.length) throw new Error('Usage: cutoff-report.ts [--shareable] lookup|recall|replay FILE [...]');
const rows = loadObservations(kind, paths);
if (rows.some(r => r.winner !== null && r.probability === null)) {
  throw new Error('Cutoff comparisons require selected-option probabilities.');
}
if (values.shareable) process.stdout.write(rows.map(row => JSON.stringify(row)).join('\n') + '\n');
else report(rows);
