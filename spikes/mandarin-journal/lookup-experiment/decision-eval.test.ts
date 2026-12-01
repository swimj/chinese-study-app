import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { decisionCases } from './decision-cases.ts';
import { decisionQuestion, questionTypes } from './decision-questions.ts';
import { jointMetrics, questionMetrics, selectorRoutes } from './decision-metrics.ts';
import { exportDecisions, type ReplayDecision } from './export-decisions.ts';

test('replay maps binary and choice probabilities back to catalog IDs, keeps all repeats and omits provider traces', t => {
  const dir = mkdtempSync(join(tmpdir(), 'reader-decisions-'));
  t.after(() => rmSync(dir, { recursive: true }));
  const path = join(dir, 'jev.jsonl');
  const rows = [];
  for (let repeat = 1; repeat <= 5; repeat++) {
    for (const c of decisionCases) {
      for (const question of questionTypes) {
        const input = decisionQuestion(c, question);
        const [selected, ...rest] = input.options;
        const probabilities = Object.fromEntries([[selected.id, .9], ...rest.map(o => [o.id, .1 / rest.length])]);
        rows.push(JSON.stringify({ arm: 'jev', model: 'typesafe/jev-1.14', caseId: c.id, question, input,
          repeat, repeats: 5, elapsedMs: 42, costUsd: 0, error: null, selectedId: selected.id,
          confidence: .9, probabilities, raw: 'private provider field' }));
      }
    }
  }
  writeFileSync(path, rows.join('\n'));
  const replay = exportDecisions([path]);
  assert.equal(replay.rows.length, decisionCases.length * 10);
  assert.doesNotMatch(JSON.stringify(replay), /private provider field/);
  const singleton = replay.rows.find(r => r.question === 'sense' && r.caseId === 'newsstand')!;
  assert.deepEqual(singleton.probabilities, { stand: .9, none: .1 });
  assert.equal(singleton.prediction, 'stand');
  const multiple = replay.rows.find(r => r.question === 'sense' && r.caseId === 'first-still')!;
  assert.deepEqual(Object.keys(multiple.probabilities!), ['return', 'still', 'also', 'none']);
  assert.equal(multiple.gold, 'still');
  assert.equal(multiple.prediction, 'return');
  assert.throws(() => exportDecisions([path, path]), /Duplicate arm/);
  writeFileSync(path, rows.slice(1).join('\n'));
  assert.throws(() => exportDecisions([path]), /Incomplete trial panel/);
  writeFileSync(path, [...rows.slice(1), rows[1]].join('\n'));
  assert.throws(() => exportDecisions([path]), /Duplicate trial/);
});

test('fast-path coverage needs positive decisions on the same lookup and repeat, including threshold ties', () => {
  const make = (repeat: number, question: 'unit' | 'sense', prediction: string | null, confidence: number | null): ReplayDecision => ({
    caseId: 'also', model: 'example', repeat, question, prediction, gold: question === 'unit' ? 'yes' : 'also',
    confidence, probabilities: null, latencyMs: 100, costUsd: null, ...(prediction === null ? {error: 'unavailable'} : {}),
  });
  const rows = [make(1, 'unit', 'yes', .95), make(1, 'sense', 'also', .97),
    make(2, 'unit', 'no', .99), make(2, 'sense', 'also', .99),
    make(3, 'unit', 'yes', .99), make(3, 'sense', 'still', .94),
    make(4, 'unit', 'yes', null), make(4, 'sense', 'also', null),
    make(5, 'unit', null, null), make(5, 'sense', 'none', .99)];
  assert.deepEqual(jointMetrics(rows, .95), {total: 5, hits: 1, accepted: 1, p50: 200, p90: 200});
  assert.equal(jointMetrics(rows, null).accepted, 3);
  assert.equal(jointMetrics(rows, null).hits, 2);
  const unit = questionMetrics(rows.filter(r => r.question === 'unit'), .95);
  assert.deepEqual(unit, {total: 5, correct: 3, accepted: 2, hits: 2, p50: 100, p90: 100, unpriced: 5, cost: null});
});

test('a one-call selector gets route credit for deferring on a missing sense or showing the correct card', () => {
  const trial = (gold: string, prediction: string | null, confidence: number | null): ReplayDecision => ({
    caseId: 'menu', model: 'example', repeat: 1, question: 'sense', prediction, gold,
    confidence, probabilities: null, latencyMs: 10, costUsd: null,
    ...(prediction === null ? { error: 'unavailable' } : {}),
  });
  const rows = [
    trial('none', 'none', .8), trial('none', 'a', .89), trial('none', 'a', .90), trial('none', null, null),
    trial('b', 'b', .90), trial('b', 'a', .95), trial('b', 'none', .99), trial('b', 'b', .89),
  ];
  assert.deepEqual(selectorRoutes(rows, .9), {
    rawNoneOnMiss: 1, correctDeferrals: 2, wrongOnMiss: 1, rightCards: 1, wrongOnFit: 1, intended: 3, total: 8,
  });
});
