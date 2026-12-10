import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { fileURLToPath } from 'node:url';
import { loadRecallCases, type Category, type Gold, type RecallCase } from './recall-cases.ts';
import { loadRecallTrials, recallMetrics, renderRecallMetrics } from './recall-metrics.ts';
import { recallPolicy, trialHash, type RecallArm } from './recall-questions.ts';

const categoryByGold: Record<Gold, Category> = {
  fits: 'alternative', typo: 'ime_typo', cue_mismatch: 'cue_mismatch', miss: 'clear_miss',
};

function fixture(id: string, gold: Gold, category = categoryByGold[gold]): RecallCase {
  return { id, category, sentence: '我想____茶。', cue: 'drink', answer: category === 'listed' ? '喝' : '饮',
    accepted: ['喝'], gold, provisional: gold === 'cue_mismatch', reason: 'Test fixture' };
}

function evidence(fixture: RecallCase, arm: RecallArm, overrides: Record<string, unknown> = {}) {
  return {
    arm, caseId: fixture.id, trialHash: trialHash(arm, fixture),
    model: recallPolicy.model, servedModel: 'liquid/d1-ultra-2026-12-04',
    selectedId: arm.endsWith('-binary') ? 'yes' : 'fits',
    confidence: 0.99, elapsedMs: 10, inputTokens: 100, error: null,
    ...overrides,
  };
}

function outputFile(t: TestContext) {
  const directory = mkdtempSync(join(tmpdir(), 'recall-metrics-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  return (name: string, rows: unknown[] | string) => {
    const path = join(directory, name + '.jsonl');
    writeFileSync(path, typeof rows === 'string' ? rows : rows.map(row => JSON.stringify(row)).join('\n') + '\n');
    return path;
  };
}

test('counts confidence ties, diagnoses, errors and missing usage on the rule-miss denominator', t => {
  const write = outputFile(t);
  const fixtures = [
    fixture('fit', 'fits'), fixture('low-fit', 'fits'), fixture('typo', 'typo'),
    fixture('cue', 'cue_mismatch'), fixture('low-miss', 'miss'), fixture('error', 'miss'),
    fixture('accepted', 'fits', 'listed'),
  ];
  const arm = 'blank-graded';
  const path = write('attempts', [
    evidence(fixtures[0], arm, { confidence: 0.9 }),
    evidence(fixtures[1], arm, { confidence: 0.89999, elapsedMs: 20, inputTokens: 200 }),
    evidence(fixtures[2], arm, { elapsedMs: 30, inputTokens: null }),
    evidence(fixtures[3], arm, { selectedId: 'typo', elapsedMs: 40, inputTokens: 300 }),
    evidence(fixtures[4], arm, { selectedId: 'miss', confidence: 0.89, elapsedMs: 50, inputTokens: null }),
    evidence(fixtures[5], arm, { selectedId: null, confidence: null, elapsedMs: 1200, inputTokens: 0, error: 'Timeout' }),
    evidence(fixtures[6], arm),
  ]);
  const trials = loadRecallTrials([path], fixtures);
  const ruleMisses = trials.filter(trial => trial.fixture.category !== 'listed');
  const { usdPerPricedCall, ...metrics } = recallMetrics(ruleMisses);
  assert.equal(usdPerPricedCall?.toFixed(8), '0.00000630');
  assert.deepEqual(metrics, {
    total: 6, positives: 2, negatives: 4, binaryAgreement: 4, scaleAgreement: 3,
    falseAccepts: 1, trueAccepts: 1, abstentions: 3, errors: 1, p50: 35, p90: 1200,
    meanInputTokens: 150, unpriced: 2, missingUsage: 2,
  });
  const report = renderRecallMetrics(trials);
  assert.match(report, /## Rule misses\n[\s\S]+\| blank-graded \| 4\/6 \| 3\/6 \| 1\/4 \| 1\/2 \| 3\/6 \| 1\/6 \| 35 \/ 1200 \| 150\.0 \| 0\.00000630 \| 2\/6 \|/);
  assert.match(report, /## Listed-answer control\n[\s\S]+\| blank-graded \| 1\/1 \| 1\/1 \| — \| 1\/1 \|/);
  assert.ok(report.includes('| cue | cue_mismatch | cue_mismatch | yes | blank-graded | typo | 0.99 | typo |'));
});

test('p90 uses nearest rank and binary no agrees with any gold nonfit label', t => {
  const write = outputFile(t);
  const fixtures = Array.from({ length: 10 }, (_, i) => fixture(`miss-${i}`, 'typo'));
  const arm = 'speaker-binary';
  const path = write('binary', fixtures.map((entry, i) =>
    evidence(entry, arm, { selectedId: 'no', elapsedMs: i === 9 ? 1000 : i + 1, inputTokens: null })));
  const m = recallMetrics(loadRecallTrials([path], fixtures));
  assert.equal(m.p50, 5.5);
  assert.equal(m.p90, 9);
  assert.equal(m.binaryAgreement, 10);
  assert.equal(m.scaleAgreement, 10);
  assert.equal(m.abstentions, 0);
  assert.equal(m.meanInputTokens, null);
  assert.equal(m.usdPerPricedCall, null);
  assert.equal(m.missingUsage, 10);
});

test('rejects stale hashes, invalid decisions, duplicate records and incomplete arm panels', t => {
  const write = outputFile(t);
  const fixtures = [fixture('fit', 'fits'), fixture('miss', 'miss')];
  const arm = 'meaning-binary';
  const a = evidence(fixtures[0], arm);
  const b = evidence(fixtures[1], arm, { selectedId: 'no' });
  const valid = write('valid', [a, b]);
  assert.throws(() => loadRecallTrials([valid, valid], fixtures), /Duplicate trial/);
  assert.throws(() => loadRecallTrials([valid], [fixtures[0], fixtures[0]]), /Duplicate case IDs/);
  assert.throws(() => loadRecallTrials([write('stale', [{ ...a, trialHash: 'stale' }, b])], fixtures), /Stale trial hash/);
  assert.throws(() => loadRecallTrials([write('scale', [a, { ...b, selectedId: 'miss' }])], fixtures), /Invalid scale selection/);
  assert.throws(() => loadRecallTrials([write('error', [a, { ...b, error: 'Timeout' }])], fixtures), /Invalid decision or error/);
  assert.throws(() => loadRecallTrials([write('confidence', [a, { ...b, confidence: null }])], fixtures), /Invalid decision or error/);
  assert.throws(() => loadRecallTrials([write('partial', [a, b, evidence(fixtures[0], 'meaning-graded')])], fixtures),
    /Incomplete recall panel for liquid\/d1-ultra\/meaning-graded; missing miss/);
  assert.throws(() => loadRecallTrials([write('model', [{ ...a, model: 'other/model' }, b])], fixtures), /Invalid recall evidence \(model\)/);
});

test('CLI publishes only replay fields and reproduces the report offline from a mixed panel', t => {
  const write = outputFile(t);
  const fixtures = loadRecallCases();
  const privatePath = write('private', fixtures.flatMap((entry, index) => (['blank-binary', 'meaning-graded'] as const)
    .map(arm => evidence(entry, arm, {
      raw: { private: 'provider response' }, request: { private: 'learner data' }, at: '2026-12-04', costUsd: 0,
      ...(index === 0 && { selectedId: null, confidence: null, error: 'Private error detail' }),
    }))));
  const metricsPath = fileURLToPath(new URL('./recall-metrics.ts', import.meta.url));
  const run = (...args: string[]) => execFileSync(process.execPath, [metricsPath, ...args], { encoding: 'utf8' });
  const compact = run('--shareable', privatePath);
  const rows = compact.trimEnd().split('\n').map(line => JSON.parse(line));
  assert.equal(rows.length, fixtures.length * 2);
  assert.deepEqual(Object.keys(rows[0]).sort(), [
    'arm', 'caseId', 'confidence', 'costUsd', 'elapsedMs', 'error', 'inputTokens', 'model', 'selectedId', 'servedModel', 'trialHash',
  ]);
  assert.equal(rows[0].servedModel, 'liquid/d1-ultra-2026-12-04');
  assert.equal(rows[0].error, true);
  assert.equal(rows[1].error, false);
  assert.doesNotMatch(compact, /learner data|provider response|Private error detail/);
  assert.equal(run(write('compact', compact)), run(privatePath));
});

test('a second provider keeps its own trial hash, cost and thresholded decisions on the same card', t => {
  const entry = fixture('drink', 'fits');
  const arm = 'meaning-binary';
  const model = 'gpt-6-luna';
  const write = outputFile(t);
  const d1 = evidence(entry, arm);
  const luna = { ...d1, model, servedModel: model, confidence: .85, costUsd: .000023 };
  assert.throws(() => loadRecallTrials([write('wrong-hash', [luna])], [entry]), /Stale trial hash/);
  const trials = loadRecallTrials([write('both', [d1, { ...luna, trialHash: trialHash(arm, entry, model) }])], [entry]);
  const direct = trials.filter(row => row.evidence.model === model);
  assert.equal(recallMetrics(direct, .9).trueAccepts, 0);
  assert.equal(recallMetrics(direct, .85).trueAccepts, 1);
  assert.equal(recallMetrics(direct).usdPerPricedCall, luna.costUsd);
  assert.ok(renderRecallMetrics(trials, .85).includes('Requested model gpt-6-luna.'));
});
