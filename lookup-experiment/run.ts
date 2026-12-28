import { closeSync, mkdirSync, openSync, readFileSync, writeSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname } from 'node:path';
import { cases } from './cases.ts';
import { loadDictionary, lookupLocal } from '../src/reading/reader-dictionary.ts';
import { type OpenRouterArm, type Arm } from '../src/reading/reader-model.ts';
import { runModel } from './models.ts';
import { recordAttempt, stopAfterError } from './trial.ts';

export async function runLookupCases(arm: string, target: Arm | OpenRouterArm | 'local', destination: string, onlyCase?: string) {
  const selected = cases.filter(item => !onlyCase || item.id === onlyCase);
  if (!selected.length) throw new Error('Unknown case id');
  const dictionaryPath = process.env.LOOKUP_DICTIONARY;
  if (target === 'local' && !dictionaryPath) throw new Error('Set LOOKUP_DICTIONARY to a CC-CEDICT v1 file');
  const dictionary = target === 'local' ? loadDictionary(dictionaryPath!) : undefined;
  const dictionaryHash = dictionary && createHash('sha256').update(readFileSync(dictionaryPath!)).digest('hex');
  mkdirSync(dirname(destination), { recursive: true });
  const file = openSync(destination, 'wx', 0o600);
  try {
    for (const { id, kind, text, start, end, acceptableSpans } of selected) {
      const input = { kind, text, start, end };
      const at = new Date().toISOString();
      const started = performance.now();
      const result = target === 'local'
        ? { ...lookupLocal(dictionary!, input), elapsedMs: performance.now() - started, dictionaryHash }
        : await recordAttempt(() => runModel(target, input));
      const boundary = result.answer ? acceptableSpans.includes(result.answer.span) : null;
      writeSync(file, JSON.stringify({ id, arm, at, input, boundary, ...result }) + '\n');
      console.log(id, result.answer?.span ?? ('error' in result ? result.error : 'deferred'), Math.round(result.elapsedMs) + ' ms');
      if ('error' in result && stopAfterError(result.error)) return false;
    }
    return true;
  } finally { closeSync(file); }
}

if (import.meta.main) {
  const [arm, destination, onlyCase] = process.argv.slice(2);
  if (!destination || (arm !== 'local' && arm !== 'fast' && arm !== 'strong')) {
    throw new Error('Usage: run.ts local|fast|strong NEW_OUTPUT.jsonl [case-id]');
  }
  await runLookupCases(arm, arm, destination, onlyCase);
}
