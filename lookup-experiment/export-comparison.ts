import { readFileSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import { cases } from './cases.ts';
import { senseCases } from './sense-cases.ts';

const occurrence = z.object({ text: z.string(), start: z.number().int(), end: z.number().int() });
const answer = z.object({
  span: z.string(), pinyin: z.string(), gloss: z.string(), chunks: z.array(z.string()).optional(),
});
const record = z.object({
  id: z.string(),
  arm: z.string(),
  provider: z.enum(['openai', 'openrouter']),
  model: z.string().min(1),
  request: z.object({
    reasoning: z.object({ effort: z.string().min(1) }),
    input: z.string().optional(),
    messages: z.array(z.object({ role: z.string(), content: z.string() })).optional(),
  }),
  input: occurrence.extend({ kind: z.enum(['tap', 'selection']) }).optional(),
  occurrence: occurrence.optional(),
  senseId: z.string().nullable().optional(),
  answer: answer.nullable(),
  error: z.string().min(1).optional(),
  elapsedMs: z.number().nonnegative(),
  raw: z.unknown(),
});
const providerUsage = z.object({ usage: z.object({ cost: z.number().nonnegative() }) });
const promptFields = z.record(z.string(), z.unknown());

type Row = z.infer<typeof record>;
type Fixture = typeof cases[number] | typeof senseCases[number];
type Identity = { arm: string; provider: Row['provider']; model: string; effort: string };
type Card = Identity & { ms: number; answer: Row['answer']; failed?: true; costUsd?: number };
type Comparison = { lookup: Record<string, Card[]>; selector: Record<string, Card[]> };

function readRows(path: string) {
  const rows = new Map<string, Row>();
  const lines = readFileSync(path, 'utf8').split('\n');
  for (const [index, line] of lines.entries()) {
    if (!line.trim()) continue;
    let row: Row;
    try {
      row = record.parse(JSON.parse(line));
    } catch {
      throw new Error(`Invalid trial row in ${path} at line ${index + 1}`);
    }
    if (rows.has(row.id)) throw new Error(`Duplicate case ${row.id} in ${path}`);
    rows.set(row.id, row);
  }
  return rows;
}

function verifyFixture(row: Row, fixture: Fixture, path: string) {
  const location = `${path} (${fixture.id})`;
  const selection = 'occurrence' in fixture ? fixture.occurrence : fixture;
  const { text, start, end } = selection;
  const input = { text, start, end };
  const serialized = row.provider === 'openai'
    ? row.request.input
    : row.request.messages?.find(message => message.role === 'user')?.content;
  if (!serialized) throw new Error(`Missing provider input in ${location}`);
  let prompt: z.infer<typeof promptFields>;
  try {
    prompt = promptFields.parse(JSON.parse(serialized));
  } catch {
    throw new Error(`Invalid provider input in ${location}`);
  }
  if (prompt.before !== text.slice(0, start) || prompt.focus !== text.slice(start, end) ||
      prompt.after !== text.slice(end)) throw new Error(`Request occurrence mismatch in ${location}`);

  if ('kind' in fixture) {
    if (!isDeepStrictEqual(row.input, { ...input, kind: fixture.kind }) || prompt.kind !== fixture.kind) {
      throw new Error(`Lookup fixture mismatch in ${location}`);
    }
  } else {
    if (!isDeepStrictEqual(row.occurrence, input)) throw new Error(`Sense occurrence mismatch in ${location}`);
    const choices = fixture.candidates.map(({ pinyin, label, notes }, i) => ({
      ref: String(i + 1), pinyin, label, ...(notes === undefined ? {} : { notes }),
    }));
    if (!isDeepStrictEqual(prompt.candidates, choices)) throw new Error(`Sense catalog mismatch in ${location}`);
    if (row.error) return;
    if (row.senseId === null && row.answer === null) return;
    const candidate = fixture.candidates.find(item => item.senseId === row.senseId);
    if (!candidate || row.answer?.span !== prompt.focus ||
        row.answer.pinyin !== candidate.pinyin || row.answer.gloss !== candidate.label) {
      throw new Error(`Sense answer mismatch in ${location}`);
    }
  }
}

const [directory, destination, ...arms] = process.argv.slice(2);
if (!directory || !destination || !arms.length || new Set(arms).size !== arms.length ||
    arms.some(arm => !arm || arm !== basename(arm) || arm === '.' || arm === '..')) {
  throw new Error('Usage: export-comparison.ts RUN_DIR DESTINATION.js ARM [ARM ...]');
}

const fixtures = { lookup: cases, selector: senseCases };
const comparison: Comparison = {
  lookup: Object.fromEntries(cases.map(({ id }) => [id, []])),
  selector: Object.fromEntries(senseCases.map(({ id }) => [id, []])),
};
for (const arm of arms) {
  let identity: Identity | undefined;
  for (const set of ['lookup', 'selector'] as const) {
    const path = join(directory, arm, set + '.jsonl');
    const rows = readRows(path);
    if (rows.size !== fixtures[set].length) throw new Error(`Incomplete arm ${arm} in ${path}`);
    for (const fixture of fixtures[set]) {
      const row = rows.get(fixture.id);
      if (row?.arm !== arm) throw new Error(`Wrong arm or missing case ${fixture.id} in ${path}`);
      const actual = { arm, provider: row.provider, model: row.model, effort: row.request.reasoning.effort };
      identity ??= actual;
      if (!isDeepStrictEqual(identity, actual)) throw new Error(`Model configuration changed in ${path} (${row.id})`);
      if (row.error && row.answer) throw new Error(`Failed trial returned an answer in ${path} (${row.id})`);
      verifyFixture(row, fixture, path);
      const usage = providerUsage.safeParse(row.raw);
      comparison[set][row.id].push({
        ...identity, ms: row.elapsedMs, answer: row.answer, failed: row.error ? true : undefined,
        costUsd: usage.data?.usage.cost,
      });
    }
  }
}

// Classic script keeps the replay usable directly from disk. Export cards only;
// prompts, provider responses, and error details stay in the run directory.
writeFileSync(destination, 'const comparisonTrials = ' + JSON.stringify(comparison, null, 2) + ';\n');
