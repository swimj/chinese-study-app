import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { z } from 'zod';
import { categories, loadRecallCases, type RecallCase } from './recall-cases.ts';
import { parseChoice, recallArms, recallPolicy, trialHash } from './recall-questions.ts';
import { decisionArms } from './decision-provider.ts';

const replayRow = z.object({
  // The December 4 shareable replay predates the second provider.
  model: z.enum([recallPolicy.model, decisionArms['luna-decisions'].model]).default(recallPolicy.model),
  costUsd: z.number().nonnegative().nullable().optional(),
  arm: z.enum(recallArms),
  caseId: z.string(),
  trialHash: z.string(),
  servedModel: z.string().regex(/^[a-z0-9._:/@-]+$/i).nullable(),
  selectedId: z.string().nullable(),
  confidence: z.number().min(0).max(1).nullable(),
  elapsedMs: z.number().nonnegative(),
  inputTokens: z.number().int().nonnegative().nullable(),
  error: z.boolean(),
});

const inputRow = replayRow.extend({
  error: z.union([z.boolean(), z.string().min(1).nullable()]),
});

type ReplayRow = z.infer<typeof replayRow>;
type Trial = {
  evidence: ReplayRow;
  fixture: RecallCase;
  prediction: ReturnType<typeof parseChoice> | null;
};

export function loadRecallTrials(paths: string[], fixtures = loadRecallCases()) {
  const fixturesById = new Map(fixtures.map(fixture => [fixture.id, fixture]));
  if (fixturesById.size !== fixtures.length) throw new Error('Duplicate case IDs in recall fixtures');
  if (!fixtures.length) throw new Error('Empty recall fixture panel');
  const panels = new Map<string, Map<string, Trial>>();
  for (const path of paths) {
    let count = 0;
    for (const [index, line] of readFileSync(path, 'utf8').split('\n').entries()) {
      if (!line.trim()) continue;
      count++;
      const location = `${path}:${index + 1}`;
      let input: unknown;
      try { input = JSON.parse(line); }
      catch { throw new Error(`Invalid JSON in ${location}`); }
      const parsed = inputRow.safeParse(input);
      if (!parsed.success) {
        const fields = parsed.error.issues.map(issue => issue.path.join('.') || 'row');
        throw new Error(`Invalid recall evidence (${fields.join(', ')}) in ${location}`);
      }
      const fields = parsed.data;
      const evidence: ReplayRow = { ...fields, error: Boolean(fields.error) };
      const { model, arm, caseId, selectedId, confidence, error } = evidence;
      const fixture = fixturesById.get(caseId);
      if (!fixture) throw new Error(`Unknown recall case in ${location}`);
      const group = model + '/' + arm;
      const label = group + '/' + caseId;
      if (evidence.trialHash !== trialHash(arm, fixture, model)) throw new Error(`Stale trial hash for ${label} in ${location}`);
      if (error ? selectedId !== null || confidence !== null : selectedId === null || confidence === null) {
        throw new Error(`Invalid decision or error fields for ${label} in ${location}`);
      }

      let prediction: Trial['prediction'] = null;
      try {
        if (selectedId !== null) prediction = parseChoice(arm, selectedId);
      } catch {
        throw new Error(`Invalid scale selection for ${label} in ${location}`);
      }
      if (!panels.has(group)) panels.set(group, new Map());
      const panel = panels.get(group)!;
      if (panel.has(caseId)) throw new Error(`Duplicate trial for ${label} in ${location}`);
      panel.set(caseId, { evidence, fixture, prediction });
    }
    if (!count) throw new Error(`Empty recall evidence file ${path}`);
  }
  if (!panels.size) throw new Error('No recall trials');
  for (const [group, panel] of panels) {
    const missing = fixtures.filter(fixture => !panel.has(fixture.id)).map(fixture => fixture.id);
    if (missing.length) throw new Error(`Incomplete recall panel for ${group}; missing ${missing.join(', ')}`);
  }
  return [...panels.values()].flatMap(panel => fixtures.map(fixture => panel.get(fixture.id)!));
}

const inputUsdPerToken = 0.000000042;

export function recallCost(evidence: ReplayRow) {
  // The 2026-12-04 d1 replay has token counts only. Fresh rows explicitly mark unknown costs.
  if (evidence.costUsd !== undefined) return evidence.costUsd;
  return evidence.model === recallPolicy.model && evidence.inputTokens !== null
    ? evidence.inputTokens * inputUsdPerToken : null;
}

function agreesInScale(row: Trial) {
  const gold = row.evidence.arm.endsWith('-binary') && row.fixture.gold !== 'fits' ? 'nonfit' : row.fixture.gold;
  return row.prediction === gold;
}

function abstains(row: Trial, cutoff: number) {
  return row.evidence.confidence === null || row.evidence.confidence < cutoff;
}

export function recallMetrics(rows: Trial[], cutoff: number = recallPolicy.threshold) {
  const costs = rows.map(row => recallCost(row.evidence)).filter(cost => cost !== null);
  const positives = rows.filter(row => row.fixture.gold === 'fits').length;
  const accepts = rows.filter(row => row.prediction === 'fits' && !abstains(row, cutoff));
  const tokens = rows.flatMap(row => row.evidence.inputTokens === null ? [] : [row.evidence.inputTokens]);
  const meanInputTokens = tokens.length ? tokens.reduce((sum, count) => sum + count, 0) / tokens.length : null;
  const latency = rows.map(row => row.evidence.elapsedMs).sort((a, b) => a - b);
  const middle = Math.floor(latency.length / 2);
  const p50 = latency.length === 0 ? undefined
    : latency.length % 2 ? latency[middle] : (latency[middle - 1] + latency[middle]) / 2;
  return {
    total: rows.length, positives, negatives: rows.length - positives,
    binaryAgreement: rows.filter(row => row.prediction !== null &&
      (row.prediction === 'fits') === (row.fixture.gold === 'fits')).length,
    scaleAgreement: rows.filter(agreesInScale).length,
    falseAccepts: accepts.filter(row => row.fixture.gold !== 'fits').length,
    trueAccepts: accepts.filter(row => row.fixture.gold === 'fits').length,
    abstentions: rows.filter(row => abstains(row, cutoff)).length,
    errors: rows.filter(row => row.evidence.error).length,
    p50, p90: latency[Math.ceil(0.9 * latency.length) - 1],
    meanInputTokens,
    usdPerPricedCall: costs.length ? costs.reduce((sum, cost) => sum + cost, 0) / costs.length : null,
    unpriced: rows.length - costs.length,
    missingUsage: rows.length - tokens.length,
  };
}

const fraction = (n: number, d: number) => d ? `${n}/${d}` : '—';

function table(headers: string[], rows: (string | number)[][]) {
  return [headers, headers.map(() => '---'), ...rows].map(row => `| ${row.join(' | ')} |`).join('\n');
}

export function renderRecallMetrics(trials: Trial[], cutoff: number = recallPolicy.threshold) {
  const models = [...new Set(trials.map(trial => trial.evidence.model))];
  return models.map(model => renderModelMetrics(trials.filter(trial => trial.evidence.model === model), model, cutoff)).join('\n');
}

function renderModelMetrics(trials: Trial[], model: ReplayRow['model'], cutoff: number) {
  const arms = recallArms.filter(arm => trials.some(trial => trial.evidence.arm === arm));
  const servedModels = [...new Set(trials.map(trial => trial.evidence.servedModel ?? 'unreported'))];
  const agreementHeaders = ['Raw fit/nonfit', 'Raw exact', 'False accepts', 'True accepts', 'Abstain', 'Errors'];

  function metricsByArm(group: Trial[], extended = false) {
    return arms.map(arm => {
      const m = recallMetrics(group.filter(trial => trial.evidence.arm === arm), cutoff);
      return [
        arm, fraction(m.binaryAgreement, m.total), fraction(m.scaleAgreement, m.total),
        fraction(m.falseAccepts, m.negatives), fraction(m.trueAccepts, m.positives),
        fraction(m.abstentions, m.total), fraction(m.errors, m.total),
        ...(extended ? [
          `${m.p50 ?? '—'} / ${m.p90 ?? '—'}`,
          m.meanInputTokens?.toFixed(1) ?? '—',
          m.usdPerPricedCall?.toFixed(8) ?? '—',
          fraction(m.missingUsage, m.total), fraction(m.unpriced, m.total),
        ] : []),
      ];
    });
  }

  const ruleMisses = trials.filter(trial => trial.fixture.category !== 'listed');
  const listed = trials.filter(trial => trial.fixture.category === 'listed');
  const report: string[] = [
    '## Rule misses',
    `Requested model ${model}. Reported served models ${servedModels.join(', ')}.`,
    `Raw agreement covers every trial, with errors counted as disagreements. A winner at ${cutoff.toFixed(2)} or above counts as a decision. Other winners and errors count as abstentions.`,
    'Latency uses the median and nearest-rank p90 across all attempts. USD per priced call uses OpenRouter charges or OpenAI Decisions input-price estimates. Older d1 replays use reported input tokens at $0.042 per million.',
    table(['Arm', ...agreementHeaders, 'p50 / p90 (ms)', 'Mean input tokens', 'USD/priced call', 'Usage missing', 'Unpriced'],
      metricsByArm(ruleMisses, true)),
  ];
  if (listed.length) report.push('## Listed-answer control', table(['Arm', ...agreementHeaders], metricsByArm(listed)));

  const byCategory = categories.filter(category => ruleMisses.some(trial => trial.fixture.category === category))
    .flatMap(category => metricsByArm(ruleMisses.filter(trial => trial.fixture.category === category))
      .map(row => [category, ...row]));
  if (byCategory.length) report.push('## Rule misses by category', table(['Category', 'Arm', ...agreementHeaders], byCategory));

  const diagnosticRows = trials.filter(row => row.fixture.provisional || !agreesInScale(row) || abstains(row, cutoff))
    .map(row => [
      row.fixture.id, row.fixture.category, row.fixture.gold, row.fixture.provisional ? 'yes' : '—', row.evidence.arm,
      row.prediction ?? 'error', row.evidence.confidence ?? '—', abstains(row, cutoff) ? 'abstain' : row.prediction ?? 'error',
    ]);
  if (diagnosticRows.length) {
    report.push('## Provisional cases, disagreements and abstentions',
      table(['Case', 'Category', 'Gold', 'Provisional', 'Arm', 'Raw label', 'Probability', 'At threshold'], diagnosticRows));
  }
  return report.join('\n\n') + '\n';
}

if (import.meta.main) {
  const { values, positionals: paths } = parseArgs({ allowPositionals: true, options: {
    shareable: { type: 'boolean' }, threshold: { type: 'string' },
  } });
  const { shareable } = values;
  const cutoff = values.threshold === undefined ? recallPolicy.threshold : Number(values.threshold);
  if (!paths.length || !Number.isFinite(cutoff) || cutoff < 0 || cutoff > 1 || values.threshold === '') {
    throw new Error('Usage: recall-metrics.ts [--shareable] [--threshold 0.85] EVIDENCE.jsonl [EVIDENCE.jsonl ...]');
  }
  const trials = loadRecallTrials(paths);
  process.stdout.write(shareable
    ? trials.map(trial => JSON.stringify(trial.evidence)).join('\n') + '\n'
    : renderRecallMetrics(trials, cutoff));
}
