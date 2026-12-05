import { closeSync, mkdirSync, openSync, writeSync } from 'node:fs';
import { dirname } from 'node:path';
import { parseArgs } from 'node:util';
import { runNativeDecision } from './decision-provider.ts';
import { loadRecallCases } from './recall-cases.ts';
import { recallArms, recallPolicy, recallQuestion, trialHash } from './recall-questions.ts';

const { values } = parseArgs({ options: { arm: { type: 'string' }, out: { type: 'string' } } });
const arms = recallArms.filter(arm => values.arm === arm || values.arm === 'all');
if (!arms.length || !values.out) {
  throw new Error('Usage: recall-run.ts --arm ' + [...recallArms, 'all'].join('|') + ' --out NEW_OUTPUT.jsonl');
}
if (!process.env.OPENROUTER_API_KEY) throw new Error('Missing OPENROUTER_API_KEY');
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
      const result = await runNativeDecision(recallPolicy.model, question, options, state, recallPolicy.timeoutMs);
      writeSync(out, JSON.stringify({ arm, caseId: fixture.id, trialHash: trialHash(arm, fixture), at, ...result }) + '\n');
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
