import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { fileURLToPath } from 'node:url';
import { cases } from './cases.ts';
import { senseCases } from './sense-cases.ts';

const exporter = fileURLToPath(new URL('./export-comparison.ts', import.meta.url));

function directory(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'reader-comparison-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function excerpt({ text, start, end }: { text: string; start: number; end: number }) {
  return { before: text.slice(0, start), focus: text.slice(start, end), after: text.slice(end) };
}

function armRows(arm: string, provider: 'openai' | 'openrouter', effort: string) {
  const model = provider === 'openai' ? 'gpt-test-nano' : 'fixture/flash-lite';
  function trace(id: string, input: object) {
    const content = JSON.stringify(input);
    return {
      id, arm, provider, model, elapsedMs: 16,
      request: {
        reasoning: { effort }, instructions: 'private prompt',
        ...(provider === 'openai' ? { input: content } : { messages: [{ role: 'user', content }] }),
      },
      raw: provider === 'openrouter' ? { usage: { cost: 0.002 }, text: 'private response' } : null,
    };
  }
  const lookup = cases.map(({ id, kind, text, start, end }) => {
    const input = { kind, text, start, end };
    const passage = excerpt(input);
    return {
      ...trace(id, { kind, ...passage }), input,
      answer: { span: passage.focus, pinyin: 'pīn yīn', gloss: 'fixture answer', extra: 'private field' },
    };
  });
  const selector = senseCases.map(({ id, occurrence, candidates, expected }, i) => {
    const passage = excerpt(occurrence);
    const choices = candidates.map(({ pinyin, label, notes }, index) => ({
      pinyin, label, notes, ref: String(index + 1),
    }));
    const selected = candidates.find(candidate => candidate.senseId === expected);
    const error = i === 1 ? 'private error' : undefined;
    return {
      ...trace(id, { ...passage, candidates: choices }), occurrence, error, senseId: error ? null : expected,
      answer: selected && !error ? { span: passage.focus, pinyin: selected.pinyin, gloss: selected.label } : null,
    };
  });
  return { lookup, selector };
}

function writeRows(dir: string, arm: string, rows: ReturnType<typeof armRows>) {
  mkdirSync(join(dir, arm));
  for (const [set, records] of Object.entries(rows)) {
    writeFileSync(join(dir, arm, set + '.jsonl'), records.map(row => JSON.stringify(row)).join('\n') + '\n');
  }
}

function run(dir: string, ...arms: string[]) {
  return spawnSync(process.execPath, [exporter, dir, join(dir, 'comparison.js'), ...arms], { encoding: 'utf8' });
}

test('exports chosen complete arms with timings, failures, abstentions and reported cost', t => {
  const dir = directory(t);
  writeRows(dir, 'nano-none', armRows('nano-none', 'openai', 'none'));
  writeRows(dir, 'flash-minimal', armRows('flash-minimal', 'openrouter', 'minimal'));
  const unsupported = armRows('unsupported-effort', 'openrouter', 'unsupported');
  unsupported.lookup.splice(1);
  writeRows(dir, 'unsupported-effort', unsupported);

  const result = run(dir, 'nano-none', 'flash-minimal');
  assert.equal(result.status, 0, result.stderr);
  const script = readFileSync(join(dir, 'comparison.js'), 'utf8');
  assert.doesNotMatch(script, /private|unsupported-effort/);
  assert.match(script, /^const comparisonTrials = /);
  const { lookup, selector } = JSON.parse(script.slice('const comparisonTrials = '.length, -2));
  assert.equal(Object.keys(lookup).length, cases.length);
  assert.equal(Object.keys(selector).length, senseCases.length);
  assert.deepEqual(lookup['kiosk-newsstand'].map((card: object) => Object.keys(card)), [
    ['arm', 'provider', 'model', 'effort', 'ms', 'answer'],
    ['arm', 'provider', 'model', 'effort', 'ms', 'answer', 'costUsd'],
  ]);
  assert.deepEqual(selector['second-return'][1], {
    arm: 'flash-minimal', provider: 'openrouter', model: 'fixture/flash-lite',
    effort: 'minimal', ms: 16, answer: null, failed: true, costUsd: 0.002,
  });
  assert.equal(selector['missing-bubble'][0].failed, undefined);
  assert.equal(selector['missing-bubble'][0].answer, null);

  const partial = run(dir, 'nano-none', 'unsupported-effort');
  assert.notEqual(partial.status, 0);
  assert.match(partial.stderr, /Incomplete arm unsupported-effort/);
  assert.equal(readFileSync(join(dir, 'comparison.js'), 'utf8'), script);
});

test('rejects a stale selector catalog even when case IDs and counts match', t => {
  const dir = directory(t);
  const rows = armRows('nano-low', 'openai', 'low');
  const row = rows.selector[0];
  assert.ok('input' in row.request);
  const input = JSON.parse(row.request.input);
  input.candidates[0].label = 'stale label';
  row.request.input = JSON.stringify(input);
  writeRows(dir, 'nano-low', rows);
  const result = run(dir, 'nano-low');
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /Sense catalog mismatch.*newsstand/);
  assert.equal(existsSync(join(dir, 'comparison.js')), false);
});

test('rejects a mismatched tap range even when the provider saw the expected passage', t => {
  const dir = directory(t);
  const rows = armRows('nano-low', 'openai', 'low');
  rows.lookup[0].input.start += 1;
  writeRows(dir, 'nano-low', rows);
  const result = run(dir, 'nano-low');
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /Lookup fixture mismatch.*kiosk-newsstand/);
  assert.equal(existsSync(join(dir, 'comparison.js')), false);
});
