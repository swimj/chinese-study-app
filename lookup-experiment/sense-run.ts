import { closeSync, mkdirSync, openSync, writeSync } from 'node:fs';
import { dirname } from 'node:path';
import { selectReaderSense } from '../src/reading/reader-sense.ts';
import { type OpenRouterArm, type Trace } from '../src/reading/reader-model.ts';
import { runModel } from './models.ts';
import { senseCases } from './sense-cases.ts';
import { recordAttempt, stopAfterError } from './trial.ts';

export async function runSenseCases(arm: string, target: 'selector' | 'context' | OpenRouterArm, destination: string) {
  mkdirSync(dirname(destination), { recursive: true });
  const out = openSync(destination, 'wx', 0o600);
  try {
    for (const { id, occurrence, candidates, expected } of senseCases) {
      const at = new Date().toISOString();
      const result = await recordAttempt(async () => {
        if (target === 'context') return runModel('strong', { ...occurrence, kind: 'selection' });
        let trace: Trace | undefined;
        const selected = await selectReaderSense(occurrence, candidates, {
          arm: target === 'selector' ? undefined : target, onTrace: t => { trace = t; },
        });
        if (!trace) throw new Error('Selector fixture needs at least one candidate');
        const senseId = selected?.senseId ?? null;
        return { ...trace, senseId, correct: senseId === expected, answer: selected && {
          span: occurrence.text.slice(occurrence.start, occurrence.end), pinyin: selected.pinyin, gloss: selected.label,
        } };
      });
      writeSync(out, JSON.stringify({ id, arm, at, occurrence, ...result }) + '\n');
      console.log(id, 'error' in result ? result.error : result.answer?.gloss ?? 'deferred', result.elapsedMs + ' ms');
      if ('error' in result && stopAfterError(result.error)) break;
    }
  } finally { closeSync(out); }
}

if (import.meta.main) {
  const [arm, destination] = process.argv.slice(2);
  if (!destination || (arm !== 'selector' && arm !== 'context')) {
    throw new Error('Usage: sense-run.ts selector|context NEW_OUTPUT.jsonl');
  }
  await runSenseCases(arm, arm, destination);
}
