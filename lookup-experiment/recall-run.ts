import { closeSync, mkdirSync, openSync, writeSync } from 'node:fs';
import { dirname } from 'node:path';
import { parseArgs } from 'node:util';
import { comparisonArms, decisionArms, decisionKeyName, isComparisonArm, runDecision } from './decision-provider.ts';
import { loadRecallCases } from './recall-cases.ts';
import { recallArms, recallPolicy, recallQuestion, trialHash } from './recall-questions.ts';

const { values } = parseArgs({ options: { arm: { type: 'string' }, model: { type: 'string', default: 'd1-ultra' }, out: { type: 'string' } } });
const arms = recallArms.filter(arm => values.arm === arm || values.arm === 'all');
const model = values.model;
if (!isComparisonArm(model) || !arms.length || !values.out) {
  throw new Error('Usage: recall-run.ts [--model ' + comparisonArms.join('|') + '] --arm ' + [...recallArms, 'all'].join('|') + ' --out NEW_OUTPUT.jsonl');
}
const keyName = decisionKeyName(model);
if (!process.env[keyName]) throw new Error('Missing ' + keyName);
const cases = loadRecallCases();
mkdirSync(dirname(values.out), { recursive: true });
const out = openSync(values.out, 'wx', 0o600);
try {
  for (const [index, fixture] of cases.entries()) {
    // Rotate the first arm for each card to spread clock-time and cold-start effects.
    for (let offset = 0; offset < arms.length; offset++) {
      const arm = arms[(index + offset) % arms.length];
      const { question, options, state } = recallQuestion(arm, fixture);
      const at = new Date().toISOString();
      const result = await runDecision(model, question, options, state, recallPolicy.timeoutMs);
      writeSync(out, JSON.stringify({ arm, caseId: fixture.id, trialHash: trialHash(arm, fixture, decisionArms[model].model), at, ...result }) + '\n');
      if (result.error) {
        console.error(arm, fixture.id, result.error);
        if (/^HTTP (400|401|402|403|404|422)$|Missing native option probabilities/.test(result.error)) {
          throw new Error('Provider rejected this arm. See the recorded attempt.');
        }
        process.exitCode = 1;
      }
    }
  }
  console.log(`Completed ${arms.length} arm(s) × ${cases.length} cases in ${values.out}`);
} finally {
  closeSync(out);
}
