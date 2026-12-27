import { closeSync, mkdirSync, openSync, writeSync } from 'node:fs';
import { dirname } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { readerDecisionPolicy } from '../src/reading/reader-decision.ts';
import { printSelectorReport } from './decision-metrics.ts';
import { decisionPanelArgs } from './decision-panels.ts';
import { decisionArms, decisionKeyName, isComparisonArm, type DecisionArm, runDecision } from './decision-provider.ts';
import { decisionQuestion, questionTypes } from './decision-questions.ts';
import { exportDecisions } from './export-decisions.ts';

const { fixtures, positionals, presentation } = decisionPanelArgs(process.argv.slice(2), true);
const [arm, destination, count = presentation ? '1' : '5', ...extra] = positionals;
const repeats = Number(count);
if (!arm || !Object.hasOwn(decisionArms, arm) || !destination || !Number.isSafeInteger(repeats) ||
    repeats < (presentation ? 1 : 5) || extra.length) {
  throw new Error(`Usage: decision-run.ts [--panel original|missing-senses] [--window paragraph|sentence|clause] [--format fields|named|inline] ARM NEW_OUTPUT.jsonl [REPEATS]\nArms: ${Object.keys(decisionArms).join(', ')}`);
}
const model = arm as DecisionArm;
if (presentation && !isComparisonArm(model)) {
  throw new Error('The passage experiment supports d1-ultra and luna-decisions');
}
const keyName = decisionKeyName(model);
if (!process.env[keyName]) throw new Error('Missing ' + keyName);
// OpenRouter free routes allow 20 requests/minute. Pace request starts outside
// the measured interval so the trial records reader-visible network latency.
const spacingMs = decisionArms[model].model.endsWith(':free') ? 3050 : 0;
let nextStart = 0;

mkdirSync(dirname(destination), { recursive: true });
const out = openSync(destination, 'wx', 0o600);
try {
  // Cycle through the entire panel before repeating an occurrence. Always test
  // sense, including after unit=no, so each question has an independent denominator.
  for (let repeat = 1; repeat <= repeats; repeat++) {
    for (const fixture of fixtures) {
      for (const question of questionTypes) {
        const input = decisionQuestion(fixture, question, presentation);
        const waitMs = nextStart - performance.now();
        if (waitMs > 0) await delay(waitMs);
        const at = new Date().toISOString();
        nextStart = performance.now() + spacingMs;
        const result = await runDecision(model, input.question, input.options, input.state,
          presentation ? readerDecisionPolicy.timeoutMs : undefined);
        writeSync(out, JSON.stringify({
          caseId: fixture.id, arm, question, repeat, repeats, at,
          ...(presentation && { presentation, threshold: readerDecisionPolicy.threshold, timeoutMs: readerDecisionPolicy.timeoutMs }),
          input, ...result,
        }) + '\n');
        if (result.error) {
          console.error(arm, fixture.id, question, repeat, result.error);
          if (/HTTP (?:400|401|402|403|404|422)\b|Missing native option probabilities/.test(result.error)) {
            throw new Error('Arm unavailable for this protocol. See the recorded attempt.');
          }
          process.exitCode = 1;
        }
      }
    }
    console.log(`${arm}: completed pass ${repeat}/${repeats} (${fixtures.length} paired lookups)`);
  }
} finally {
  closeSync(out);
}

const { rows } = exportDecisions([destination], fixtures);
printSelectorReport(rows, fixtures);
