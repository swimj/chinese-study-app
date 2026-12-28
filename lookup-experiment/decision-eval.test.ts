import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { readerDecisionPolicy } from '../src/reading/decision-policy.ts';
import { decisionCases } from './decision-cases.ts';
import { decisionQuestion, questionTypes, type DecisionPresentation } from './decision-questions.ts';
import { decisionPanelArgs } from './decision-panels.ts';
import { jointMetrics, probeSummary, questionMetrics, selectorByCategory, selectorRoutes } from './decision-metrics.ts';
import { exportDecisions, type ReplayDecision } from './export-decisions.ts';

test('replay maps binary and choice probabilities back to catalog IDs, keeps all repeats and omits provider traces', t => {
  const dir = mkdtempSync(join(tmpdir(), 'reader-decisions-'));
  t.after(() => rmSync(dir, { recursive: true }));
  const path = join(dir, 'jev.jsonl');
  const rows = [];
  for (let repeat = 1; repeat <= 5; repeat++) {
    for (const c of decisionCases) {
      for (const question of questionTypes) {
        // Before presentation experiments the raw JSONL stored just these fields.
        const { passage, effectiveWindow, effectiveFormat, ...input } = decisionQuestion(c, question);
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

test('explicit presentations use one-pass replay arms and retain the exact question for each arm', t => {
  assert.equal(decisionPanelArgs(['d1-ultra'], true).presentation, undefined);
  assert.deepEqual(decisionPanelArgs(['--window=paragraph'], true).presentation, { window: 'paragraph', format: 'fields' });
  const dir = mkdtempSync(join(tmpdir(), 'reader-context-arms-'));
  t.after(() => rmSync(dir, { recursive: true }));
  const fixtures = decisionCases.slice(0, 1);
  const [fixture] = fixtures;
  const arms: DecisionPresentation[] = [{ window: 'sentence', format: 'inline' }, { window: 'clause', format: 'named' }];
  const panels = arms.map((presentation, i) => questionTypes.map(question => {
    const input = decisionQuestion(fixture, question, presentation);
    return { arm: 'd1-ultra', model: 'liquid/d1-ultra', presentation, threshold: i === 0 ? 0.90 : 0.85, timeoutMs: 1200,
      caseId: fixture.id, question, input, repeat: 1, repeats: 1, elapsedMs: 42, costUsd: null,
      error: 'Decision timed out', selectedId: null, probabilities: null, confidence: null };
  }));
  const paths = panels.map((panel, i) => {
    const path = join(dir, i + '.jsonl');
    writeFileSync(path, panel.map(row => JSON.stringify(row)).join('\n'));
    return path;
  });
  const individual = paths.map(path => exportDecisions([path], fixtures).rows);
  assert.deepEqual(individual.map(rows => rows.map(r => r.threshold)), [[0.90, 0.90], [0.85, 0.85]]);
  assert.throws(() => exportDecisions(paths, fixtures), /Unexpected reader decision policy/);
  writeFileSync(paths[1], panels[1].map(row => JSON.stringify({ ...row, threshold: 0.90 })).join('\n'));
  const { rows } = exportDecisions(paths, fixtures);
  assert.deepEqual([...new Set(rows.map(r => r.model))],
    ['d1-ultra · sentence/inline', 'd1-ultra · clause/named']);
  const [unit, sense] = panels[0];
  writeFileSync(paths[0], [unit, { ...sense, threshold: 0.85 }].map(row => JSON.stringify(row)).join('\n'));
  assert.throws(() => exportDecisions(paths, fixtures), /Unexpected reader decision policy/);
  writeFileSync(paths[0], [unit, { ...sense, input: panels[1][1].input }].map(row => JSON.stringify(row)).join('\n'));
  assert.throws(() => exportDecisions(paths, fixtures), /Question or fixture changed/);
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
  const unitWinners = [0.84, 0.85, 0.87].map((score, i) => make(i + 1, 'unit', 'yes', score));
  assert.equal(questionMetrics(unitWinners, readerDecisionPolicy.threshold).accepted, 2);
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
    rawNoneOnMiss: 1, correctDeferrals: 2, wrongOnMiss: 1, rightCards: 1, wrongOnFit: 1,
    missedFits: 2, errors: 1, intended: 3, total: 8,
  });
  const misses = rows.slice(0, 4).map((r, i) => ({ ...r, caseId: 'missing-bubble', repeat: i + 1 }));
  const fits = rows.slice(4).map((r, i) => ({ ...r, caseId: 'only-publications-inside-kiosk', repeat: i + 1 }));
  const senses = [...misses, ...fits];
  const withUnit = [...senses, { ...fits[0], question: 'unit' as const }];
  assert.deepEqual(selectorByCategory(withUnit, decisionCases, .9), [
    { category: 'overall', ...selectorRoutes(senses, .9) },
    { category: 'missing-sense', ...selectorRoutes(misses, .9) },
    { category: 'compound-component', ...selectorRoutes(fits, .9) },
  ]);
});

test('the live limit excludes fast failures and late cards while the full probe retains them', () => {
  const trial = (latencyMs: number, prediction: string | null, confidence = .85): ReplayDecision => ({
    caseId: 'example', model: 'measured', question: 'sense', repeat: 1, gold: 'right', prediction,
    confidence: prediction ? confidence : null, probabilities: null, latencyMs, costUsd: prediction ? .01 : null,
    ...(!prediction && { error: 'Request failed' }),
    probe: { experiment: 'lookup-candidates', route: 'alpha', requested: 'new', connection: 'new', setupMs: 10 },
  });
  const [m] = probeSummary([trial(20, null), trial(100, 'wrong'), trial(200, 'right', .849), trial(250, 'none'),
    trial(1200, 'right'), trial(1201, 'right'), trial(5000, 'wrong')]);
  assert.deepEqual([m.total, m.errors, m.onTime], [7, 1, 4]);
  assert.deepEqual([m.right, m.wrong, m.liveRight, m.liveWrong], [2, 2, 1, 1]);
  assert.deepEqual([m.p50, m.p90, m.setup, m.after], [250, 5000, 10, 240]);
  assert.equal(m.unpriced, 1);
  assert.equal(m.cost?.toFixed(2), '0.06');
});
