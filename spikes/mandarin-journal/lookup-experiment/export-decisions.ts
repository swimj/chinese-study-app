import { readFileSync, writeFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import { decisionCases } from './decision-cases.ts';
import { decisionPanelArgs } from './decision-panels.ts';
import { candidateText, decisionQuestion, questionTypes, type QuestionType } from './decision-questions.ts';
import { decisionArms } from './decision-provider.ts';

const probability = z.number().min(0).max(1);
const rawRow = z.object({
  caseId: z.string(), arm: z.string(), question: z.enum(questionTypes), repeat: z.number().int().positive(),
  repeats: z.number().int().min(5), input: z.unknown(), model: z.string(), selectedId: z.string().nullable(),
  probabilities: z.record(z.string(), probability).nullable(), confidence: probability.nullable(),
  elapsedMs: z.number().nonnegative(), costUsd: z.number().nonnegative().nullable(), error: z.string().nullable(),
});

export const thresholds = [0.80, 0.90, 0.95, 0.99];

export type ReplayDecision = {
  caseId: string; model: string; question: QuestionType; repeat: number; prediction: string | null;
  gold: string; confidence: number | null; probabilities: Record<string, number> | null;
  latencyMs: number; costUsd: number | null; error?: string;
};

export function exportDecisions(paths: string[], fixtures = decisionCases) {
  const rows: ReplayDecision[] = [];
  const models = new Set<string>();
  const casesById = new Map(fixtures.map(c => [c.id, c]));
  for (const path of paths) {
    const keys = new Set<string>();
    let arm: string | undefined;
    let repeats: number | undefined;
    for (const line of readFileSync(path, 'utf8').split('\n').filter(Boolean)) {
      const r = rawRow.parse(JSON.parse(line));
      arm ??= r.arm;
      repeats ??= r.repeats;
      const fixture = casesById.get(r.caseId);
      const config = decisionArms[r.arm as keyof typeof decisionArms];
      if (!fixture || r.arm !== arm || !config || r.model !== config.model ||
          r.repeats !== repeats || r.repeat > repeats) throw new Error('Unexpected arm or fixture in ' + path);
      const key = [r.repeat, r.caseId, r.question].join('/');
      if (keys.has(key)) throw new Error('Duplicate trial ' + key);
      keys.add(key);

      const input = decisionQuestion(fixture, r.question);
      if (!isDeepStrictEqual(input, r.input)) throw new Error('Question or fixture changed for ' + key);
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
        ...(r.error === null ? {} : { error: 'Request failed' }) });
    }
    if (!arm || !repeats || keys.size !== fixtures.length * questionTypes.length * repeats) {
      throw new Error('Incomplete trial panel in ' + path);
    }
    if (models.has(arm)) throw new Error('Duplicate arm ' + arm);
    models.add(arm);
  }
  const cases = fixtures.map(c => {
    const { text, start, end } = c.occurrence;
    return { id: c.id, context: text, span: text.slice(start, end), start,
      options: c.candidates.map(s => ({ id: s.senseId, label: candidateText(s) })),
      unitGold: c.expectedUnit, senseGold: c.expectedSenseId,
      provenance: `Unit label: new. Sense label: ${c.provenance.senseLabel === 'retained' ? 'retained' : 'new'}. Passage: ${c.provenance.occurrence}${c.provenance.sourceCaseId ? '/' + c.provenance.sourceCaseId : ''}. Candidates: ${c.provenance.candidates}.`,
      rationale: `Unit — ${c.unitRationale} Sense — ${c.senseRationale}` };
  });
  return { cases, rows, thresholds };
}

if (import.meta.main) {
  const { fixtures, positionals: [destination, ...paths] } = decisionPanelArgs(process.argv.slice(2));
  if (!paths.length || !destination.endsWith('.js')) {
    throw new Error('Usage: export-decisions.ts [--panel original|missing-senses] DESTINATION.js ARM.jsonl [ARM.jsonl ...]');
  }
  const { cases, rows } = exportDecisions(paths, fixtures);
  // One case or observation per line keeps a fresh export reviewable in Git.
  const lines = (values: unknown[]) => values.map(v => JSON.stringify(v)).join(',\n');
  writeFileSync(destination, `window.DECISION_EVAL = {\n"thresholds":${JSON.stringify(thresholds)},\n` +
    `"cases":[\n${lines(cases)}\n],\n"rows":[\n${lines(rows)}\n]\n};\n`);
}
