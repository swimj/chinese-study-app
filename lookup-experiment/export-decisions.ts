import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import { readerDecisionPolicy } from '../src/reading/reader-decision.ts';
import { decisionCases, missingSenseCases } from './decision-cases.ts';
import { decisionPanelArgs } from './decision-panels.ts';
import { readPresentation } from './decision-presentation-args.ts';
import { candidateText, decisionQuestion, questionTypes, type DecisionPresentation, type QuestionType } from './decision-questions.ts';
import { probe, probeTargets, probeTimeoutMs, timing, type ProbeArm, type Probe, type Timing } from './decision-probes.ts';
import { decisionArms, isComparisonArm } from './decision-provider.ts';

const probability = z.number().min(0).max(1);
const rawRow = z.object({
  caseId: z.string(), arm: z.string(), question: z.enum(questionTypes), repeat: z.number().int().positive(),
  repeats: z.number().int().positive(), input: z.unknown(), model: z.string(), selectedId: z.string().nullable(),
  presentation: z.object({ window: z.string(), format: z.string() }).optional(),
  timeoutMs: z.number().optional(), threshold: probability.optional(),
  probe: probe.optional(), timing: timing.optional(),
  probabilities: z.record(z.string(), probability).nullable(), confidence: probability.nullable(),
  elapsedMs: z.number().nonnegative(), costUsd: z.number().nonnegative().nullable(), error: z.string().nullable(),
});

export const thresholds = [0.80, 0.85, 0.90, 0.95, 0.99];

export type ReplayDecision = {
  caseId: string; model: string; question: QuestionType; repeat: number; prediction: string | null;
  gold: string; confidence: number | null; probabilities: Record<string, number> | null;
  latencyMs: number; costUsd: number | null; error?: string;
  threshold?: number;
  probe?: Probe & Timing;
  sent?: DecisionPresentation & { start: number; end: number };
};

function validateProbe(r: z.infer<typeof rawRow>) {
  const target = probeTargets[r.arm as ProbeArm];
  const p = r.probe, t = r.timing;
  if (!p || !t || !Object.hasOwn(probeTargets, r.arm) || r.model !== target.model || p.route !== target.route ||
      (p.experiment === 'lookup-timing' ? r.arm !== 'd1-ultra' : p.requested !== 'new') ||
      r.question !== 'sense' || r.repeats !== 1 || r.timeoutMs !== probeTimeoutMs ||
      r.threshold !== readerDecisionPolicy.threshold || !isDeepStrictEqual(r.presentation, readerDecisionPolicy.presentation) ||
      (t.connection === 'reused' && (p.requested !== 'reuse' || t.setupMs !== 0)) ||
      (t.connection === 'unknown' && t.setupMs !== null) || (t.setupMs !== null && t.setupMs > r.elapsedMs) ||
      (r.error === null && (t.setupMs === null || r.confidence === null || !r.probabilities))) {
    throw new Error('Unexpected decision probe');
  }
  return { ...p, ...t };
}

export function exportDecisions(paths: string[], fixtures = decisionCases) {
  const rows: ReplayDecision[] = [];
  const models = new Set<string>();
  const casesById = new Map(fixtures.map(c => [c.id, c]));
  let threshold: number | undefined;
  let protocol: Probe['experiment'] | 'paired' | undefined;
  for (const path of paths) {
    const keys = new Set<string>();
    let arm: string | undefined;
    let repeats: number | undefined;
    for (const line of readFileSync(path, 'utf8').split('\n').filter(Boolean)) {
      const r = rawRow.parse(JSON.parse(line));
      const presentation = r.presentation && readPresentation(r.presentation);
      const measured = r.probe || r.timing ? validateProbe(r) : undefined;
      const kind = measured?.experiment ?? 'paired';
      protocol ??= kind;
      if (protocol !== kind || (measured && fixtures !== decisionCases)) throw new Error('Mixed decision protocols');
      const name = measured ? `${r.model} · ${measured.route}`
        : presentation ? `${r.arm} · ${presentation.window}/${presentation.format}` : r.arm;
      arm ??= name;
      repeats ??= r.repeats;
      threshold ??= r.threshold;
      const fixture = casesById.get(r.caseId);
      const config = measured ? probeTargets[r.arm as ProbeArm] : decisionArms[r.arm as keyof typeof decisionArms];
      if (!measured && presentation && (!isComparisonArm(r.arm) || r.timeoutMs !== readerDecisionPolicy.timeoutMs ||
          r.threshold !== threshold || (r.threshold !== 0.90 && r.threshold !== readerDecisionPolicy.threshold))) {
        throw new Error('Unexpected reader decision policy in ' + path);
      }
      if (!fixture || name !== arm || !config || r.model !== config.model || (!presentation && repeats < 5) ||
          r.repeats !== repeats || r.repeat > repeats) throw new Error('Unexpected arm or fixture in ' + path);
      const key = [r.repeat, r.caseId, r.question, measured?.requested].filter(Boolean).join('/');
      if (keys.has(key)) throw new Error('Duplicate trial ' + key);
      keys.add(key);

      const input = decisionQuestion(fixture, r.question, presentation);
      // Archived model comparisons predate the explicit window and format.
      const { effectiveWindow, effectiveFormat, passage, ...legacyInput } = input;
      if (!isDeepStrictEqual(input, r.input) && (presentation || !isDeepStrictEqual(legacyInput, r.input))) {
        throw new Error('Question or fixture changed for ' + key);
      }
      const outcomes = new Map(input.options.map((option, i) => [option.id, input.outcomes[i]]));
      const prediction = r.selectedId === null ? null : outcomes.get(r.selectedId);
      if (prediction === undefined || (r.error !== null) !== (prediction === null)) {
        throw new Error('Invalid decision for ' + key);
      }
      let probabilities: Record<string, number> | null = null;
      if (r.probabilities) {
        if (Object.keys(r.probabilities).length !== outcomes.size ||
            input.options.some(({ id }) => !Object.hasOwn(r.probabilities!, id)) || r.selectedId === null ||
            r.confidence !== r.probabilities[r.selectedId]) throw new Error('Incomplete distribution for ' + key);
        probabilities = Object.fromEntries(input.options.map(({ id }, i) => [input.outcomes[i], r.probabilities![id]]));
      }
      // Allowlist display fields. Request bodies, provider responses and detailed
      // diagnostics belong in the private JSONL, never in the offline page.
      rows.push({ caseId: r.caseId, model: arm, question: r.question, repeat: r.repeat, prediction,
        gold: input.gold, confidence: r.confidence, probabilities, latencyMs: r.elapsedMs, costUsd: r.costUsd,
        ...(measured && { probe: measured }),
        ...(presentation && { threshold: r.threshold, sent: { window: effectiveWindow, format: effectiveFormat,
          start: fixture.occurrence.start - passage.before.length, end: fixture.occurrence.end + passage.after.length } }),
        ...(r.error === null ? {} : { error: 'Request failed' }) });
    }
    const perCase = protocol === 'lookup-candidates' ? 1 : protocol === 'lookup-timing' ? 2 : questionTypes.length;
    if (!arm || !repeats || keys.size !== fixtures.length * perCase * repeats) {
      throw new Error('Incomplete trial panel in ' + path);
    }
    if (models.has(arm)) throw new Error('Duplicate arm ' + arm);
    models.add(arm);
  }
  const cases = fixtures.map(c => {
    const { text, start, end } = c.occurrence;
    return { id: c.id, category: c.category, context: text, span: text.slice(start, end), start,
      options: c.candidates.map(s => ({ id: s.senseId, label: candidateText(s) })),
      unitGold: c.expectedUnit, senseGold: c.expectedSenseId,
      provenance: `Provisional labels. Unit label: new. Sense label: ${c.provenance.senseLabel === 'retained' ? 'retained' : 'new'}. Passage: ${c.provenance.occurrence}${c.provenance.sourceCaseId ? '/' + c.provenance.sourceCaseId : ''}. Candidates: ${c.provenance.candidates}.`,
      rationale: `Unit — ${c.unitRationale} Sense — ${c.senseRationale}` };
  });
  return { cases, rows, thresholds };
}

function exportContextMatrix(directory: string) {
  const arms = ['paragraph', 'sentence', 'clause'].flatMap(window =>
    ['fields', 'named', 'inline'].map(format => ({ window, format })));
  const panels = [{ name: 'original', fixtures: decisionCases }, { name: 'missing-senses', fixtures: missingSenseCases }]
    .map(({ name, fixtures }) => exportDecisions(arms.map(({ window, format }) =>
      join(directory, window + '-' + format, name + '.jsonl')), fixtures));
  const expected = new Set(arms.map(({ window, format }) => 'd1-ultra · ' + window + '/' + format));
  if (panels.some(p => !isDeepStrictEqual(new Set(p.rows.map(r => r.model)), expected))) {
    throw new Error('Expected all nine d1-ultra presentations in each panel');
  }
  const rows = panels.flatMap(p => p.rows);
  if (new Set(rows.map(row => row.threshold)).size !== 1) throw new Error('Mixed cutoffs across presentation panels');
  return { cases: panels.flatMap(p => p.cases), rows };
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  const context = args[0] === '--context-matrix';
  const { fixtures, positionals: [destination, ...paths] } = decisionPanelArgs(context ? args.slice(1) : args);
  if (!paths.length || !destination?.endsWith('.js') || (context && paths.length !== 1)) {
    throw new Error('Usage: export-decisions.ts [--panel original|missing-senses] DESTINATION.js ARM.jsonl [ARM.jsonl ...]\n' +
      '       export-decisions.ts --context-matrix DESTINATION.js MATRIX_DIRECTORY');
  }
  const { cases, rows } = context ? exportContextMatrix(paths[0]) : exportDecisions(paths, fixtures);
  // One case or observation per line keeps a fresh export reviewable in Git.
  const lines = (values: unknown[]) => values.map(v => JSON.stringify(v)).join(',\n');
  writeFileSync(destination, `window.DECISION_EVAL = {\n"thresholds":${JSON.stringify(thresholds)},\n` +
    `"cases":[\n${lines(cases)}\n],\n"rows":[\n${lines(rows)}\n]\n};\n`);
}
