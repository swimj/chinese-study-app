import { mkdirSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { z } from 'zod';
import { reasoningEfforts } from '../src/reading/reader-model.ts';
import { runLookupCases } from './run.ts';
import { runSenseCases } from './sense-run.ts';

const [model, effortArg, destination] = process.argv.slice(2);
const effort = z.enum(reasoningEfforts).safeParse(effortArg);
if (!model || !effort.success || !destination || process.argv.length !== 5) {
  throw new Error('Usage: run-arm.ts OPENROUTER_MODEL REASONING_EFFORT NEW_ARM_DIRECTORY');
}
const target = { model, effort: effort.data };
const arm = basename(resolve(destination));
mkdirSync(dirname(destination), { recursive: true });
mkdirSync(destination, { mode: 0o700 });
if (await runLookupCases(arm, target, join(destination, 'lookup.jsonl'))) {
  await runSenseCases(arm, target, join(destination, 'selector.jsonl'));
}
