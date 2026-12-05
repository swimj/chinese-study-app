import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import type { GrowthReceipt } from './reader-catalog.ts';
import { readerDecisionComparison } from './reader-decision-comparison.ts';
import { readerDecisionReport } from './reader-decision-report.ts';
import { readerLedger } from './reader-ledger.ts';

const release = { id: 'v1', digest: 'a'.repeat(64) };
const sol = { stage: 'context', outcome: 'answered', model: 'gpt-6.2-sol' };
type Outcome = 'below-threshold' | 'accepted' | 'no' | 'none-fits' | 'error';
function call(outcome: Outcome, p: number, menu = false) {
  const ids = menu ? ['A', 'B', 'C'] : ['yes', 'no'];
  const senses = menu ? ['still', 'return', null] : ['still', null];
  const winner = outcome === 'no' || outcome === 'none-fits' ? ids.length - 1 : menu ? 1 : 0;
  return {
    stage: 'decision', model: 'liquid/d1-ultra', source: 'catalog', outcome, questionType: menu ? 'menu' : 'singleton',
    threshold: 0.9, options: ids.map((id, index) => ({ id, senseId: senses[index] })),
    selectedOption: outcome === 'error' ? null : ids[winner], acceptedSenseId: outcome === 'accepted' ? senses[winner] : null,
    probabilities: outcome === 'error' ? null : Object.fromEntries(ids.map((id, index) =>
      [id, index === winner ? p : (1 - p) / (ids.length - 1)])),
  };
}

function journal(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'decision-outcomes-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const db = join(dir, 'fixture.sqlite');
  writeFileSync(db, '');
  const ledger = readerLedger(db);
  const receipts: GrowthReceipt[] = [];
  const candidates = [{ senseId: 'still', label: 'still remaining' }, { senseId: 'return', pinyin: 'huán', label: 'give back' }];
  function lookup(calls: object[], options: {
    route?: string; previousDecisionId?: string; evidence?: object; gloss?: string;
  } = {}) {
    const route = options.route ?? 'context';
    const answer = route === 'unavailable' ? null : { span: '还', pinyin: 'hái', gloss: options.gloss ?? 'still' };
    return ledger.record({
      documentId: 'doc', blockId: 'one', endBlockId: 'one', sourceEnd: 2,
      previousDecisionId: options.previousDecisionId, startedAt: new Date().toISOString(),
      input: { kind: 'tap', text: '我还在。', start: 1, end: 2 },
      result: { route, start: 1, end: 2, answer, evidence: {
        release, policyVersion: 4, localSpan: { start: 1, end: 2 }, candidates, calls, ...options.evidence,
      } },
    });
  }
  function growth(id: string, outcome: GrowthReceipt['outcome'], senseId: string | null, overrides: Partial<GrowthReceipt> = {}) {
    const receipt: GrowthReceipt = { decisionId: id, outcome, senseId, judgedAt: new Date().toISOString(), flagged: false,
      model: sol.model, promptHash: 'growth', reason: 'test', ...overrides };
    receipts.push(receipt);
    writeFileSync(db + '.catalog.json', JSON.stringify({ version: 1, entries: [], receipts }));
    return receipt;
  }
  return { db, dir, ledger, lookup, growth };
}

test('compares the recorded winner, offered IDs and growth choice within each policy and question', t => {
  const { db, lookup, growth } = journal(t);
  for (const p of [.60, .85, .8999]) growth(lookup([call('below-threshold', p), sol]), 'linked', 'still');
  const menu = () => lookup([call('below-threshold', .73, true), sol], { evidence: { policyVersion: 3 } });
  growth(menu(), 'linked', 'return');
  growth(menu(), 'linked', 'still');
  growth(menu(), 'linked', 'unoffered');
  growth(menu(), 'added', 'new');
  growth(menu(), 'occurrence', null);
  const summary = readerDecisionReport(db, 0);
  assert.match(summary, /4 matched · 8 comparable · 8 below-threshold in total · 50.0%/);
  const [policy3, policy4] = summary.split(/Policy \d · /u).slice(1);
  assert.match(policy3, /^menu \(5\)/);
  assert.match(policy3, /1 matched · 5 comparable/);
  for (const category of ['linked to the selected card', 'linked to another offered card', 'linked outside the offered cards',
    'added a new sense', 'kept with the passage']) assert.ok(policy3.includes('below-threshold · ' + category + ': 1'));
  assert.match(policy4, /^singleton \(3\)/);
  assert.match(policy4, /\[0.60, 0.70\) 1/);
  assert.match(policy4, /\[0.85, 0.90\) 2/);
  assert.doesNotMatch(summary, /我还|give back|【还】/);
  const report = readerDecisionReport(db);
  assert.match(report, /我【还】在。/);
  assert.match(report, /B return huán give back p=0.73/);
  assert.match(report, /Winner  B  p=0.73/);
  assert.match(report, /growth linked unoffered/);
});

test('counts confident negative options at the recorded threshold, soft negatives and errors separately', t => {
  const { db, lookup, growth } = journal(t);
  growth(lookup([call('no', .9), sol]), 'linked', 'still');
  growth(lookup([call('no', .89), sol]), 'linked', 'still');
  growth(lookup([{ ...call('none-fits', .8, true), threshold: .8 }, sol]), 'linked', 'return');
  growth(lookup([call('none-fits', .95, true), sol]), 'linked', 'absent');
  growth(lookup([call('error', 0, true), sol]), 'linked', 'return');
  growth(lookup([call('error', 0, true), sol]), 'occurrence', null);
  const report = readerDecisionReport(db);
  assert.match(report, /confident no\/none-fits linked to an offered card: 2/);
  assert.match(report, /none-fits · confident negative linked to an offered card: 1/);
  assert.match(report, /no · confident negative linked to an offered card: 1/);
  assert.match(report, /no · linked to an offered card \(no card selected\): 1/);
  assert.match(report, /none-fits · linked outside the offered cards: 1/);
  assert.match(report, /error · linked to an offered card \(no card selected\): 1/);
  assert.match(report, /error · kept with the passage: 1/);
  assert.match(report, /Winner  none  p=n\/a/);
});

test('accepted cards require a separate context answer and compare its receipt with the original menu once', t => {
  const { db, lookup, growth } = journal(t);
  const accepted = () => lookup([call('accepted', .99, true)], { route: 'catalog', evidence: { policyVersion: 3 } });
  const unchecked = accepted();
  growth(unchecked, 'linked', 'return', { model: null });
  const failed = accepted();
  lookup([{ ...sol, outcome: 'error' }], { route: 'unavailable', previousDecisionId: failed });
  const rolledBack = accepted();
  const seed = lookup([sol], { previousDecisionId: rolledBack, evidence: { release: { ...release, id: 'seed' } } });
  growth(seed, 'added', 'learned-during-rollback');
  const checked = accepted();
  growth(checked, 'linked', 'return', { model: null });
  const child = lookup([sol], { previousDecisionId: checked, gloss: 'another reading' });
  growth(child, 'linked', 'still', { previousDecisionId: checked });
  lookup([{ ...sol, outcome: 'error' }], { route: 'unavailable', previousDecisionId: checked });
  const report = readerDecisionReport(db);
  assert.match(report, /Accepted: 4 · no stronger-model comparison answer: 2 · with a stronger-model answer: 2/);
  assert.match(report, /Policy 3 · menu \(4\)\n  accepted=4/);
  assert.match(report, /accepted · linked to another offered card: 1/);
  assert.match(report, /accepted · not comparable \(seed, unversioned release or dictionary card\): 1/);
  assert.match(report, /Recheck  gpt-6.2-sol · error · no stronger-model comparison answer/);
  assert.match(report, /Recheck  gpt-6.2-sol 还 · another reading  ·  growth linked still/);
  assert.match(report, /accepted · no stronger-model comparison answer: 1/);
  assert.match(report, /Policy 4 · no d1-ultra decision \(4\)/);
});

test('distinguishes pending work, historical evidence, absent sidecars, and ineligible answers read-only', t => {
  const { db, dir, ledger, lookup, growth } = journal(t);
  const calls = [call('below-threshold', .8), sol];
  lookup(calls);
  assert.match(readerDecisionReport(db), /not comparable \(missing catalog sidecar\): 1/);
  lookup(calls, { evidence: { release: undefined } });
  lookup(calls, { evidence: { release: { ...release, id: 'seed' } } });
  lookup([{ ...calls[0], source: 'dictionary' }, sol]);
  lookup([{ ...calls[0], options: undefined }, sol]);
  lookup([{ ...calls[0], selectedOption: undefined }, sol]);
  lookup([calls[0]], { route: 'context' }); // offline fixture answer
  const noAnswer = lookup([calls[0], { ...sol, outcome: 'error' }], { route: 'unavailable' });
  growth(noAnswer, 'occurrence', null, { model: null });
  const flagged = lookup(calls);
  growth(flagged, 'linked', 'still');
  ledger.flag(flagged);
  growth(lookup(calls), 'linked', 'still', { flagged: undefined });
  growth(lookup(calls), 'linked', 'still', { model: null });
  const snapshot = () => [readdirSync(dir), ...readdirSync(ledger.directory).map(f => readFileSync(join(ledger.directory, f))),
    readFileSync(db + '.catalog.json'), readFileSync(db)];
  const before = snapshot();
  const report = readerDecisionReport(db, 0);
  assert.deepEqual(snapshot(), before);
  assert.match(report, /0 matched · 0 comparable · 11 below-threshold in total · rate unavailable/);
  assert.match(report, /pending growth: 1/);
  assert.match(report, /seed, unversioned release or dictionary card\): 3/);
  assert.match(report, /incomplete decision evidence\): 2/);
  assert.match(report, /no stronger-model comparison answer\): 2/);
  assert.match(report, /flagged answer\): 1/);
  assert.match(report, /incomplete growth receipt\): 1/);
  assert.match(report, /no growth model judgment\): 1/);
  assert.match(report, /kept with the passage: 0/);
});

test('records the original menu and preserves the answer priority for completed comparisons', t => {
  const { ledger, lookup, growth } = journal(t);
  const rejection = ledger.get(lookup([call('no', .9), sol]))!;
  const receipt = growth(rejection.id, 'linked', 'still');
  const compared = readerDecisionComparison(rejection, rejection, receipt);
  assert.deepEqual(compared, {
    answerPriority: 2,
    comparison: {
      policyVersion: 4, outcome: 'no', questionType: 'singleton', selectedSenseId: null,
      probability: .9, threshold: .9, growth: 'linked', linkedSenseId: 'still',
      category: 'confident negative linked to an offered card',
    },
  });

  const seed = ledger.get(lookup([sol], {
    previousDecisionId: rejection.id, evidence: { release: { ...release, id: 'seed' } },
  }))!;
  const seedReceipt = growth(seed.id, 'linked', 'still');
  const rollback = readerDecisionComparison(rejection, seed, seedReceipt);
  assert.deepEqual(rollback, {
    answerPriority: 2,
    comparison: {
      ...compared!.comparison, growth: null, linkedSenseId: null,
      category: 'not comparable (seed, unversioned release or dictionary card)',
    },
  });
  const flagged = readerDecisionComparison(rejection, seed, { ...seedReceipt, flagged: true });
  assert.deepEqual(flagged, {
    answerPriority: 1,
    comparison: { ...rollback!.comparison, category: 'not comparable (flagged answer)' },
  });

  const accepted = ledger.get(lookup([call('accepted', .99)], { route: 'catalog' }))!;
  assert.deepEqual(readerDecisionComparison(accepted, accepted, growth(accepted.id, 'linked', 'still', { model: null })), {
    answerPriority: 0,
    comparison: {
      policyVersion: 4, outcome: 'accepted', questionType: 'singleton', selectedSenseId: 'still',
      probability: .99, threshold: .9, growth: null, linkedSenseId: null, category: 'no stronger-model comparison answer',
    },
  });
});

test('rejects incomplete versioned catalog evidence and skips unsupported decisions', t => {
  const { ledger, lookup, growth } = journal(t);
  const known = call('below-threshold', .8);
  for (const unrecorded of [{ ...known, options: [] }, { ...known, selectedOption: 1 }]) {
    const row = ledger.get(lookup([unrecorded, sol]))!;
    assert.throws(() => readerDecisionComparison(row, row, growth(row.id, 'linked', 'still')));
  }
  const dictionary = ledger.get(lookup([{ ...known, source: 'dictionary' }, sol]))!;
  const seed = ledger.get(lookup([known, sol], { evidence: { release: { ...release, id: 'seed' } } }))!;
  const unversioned = ledger.get(lookup([known, sol], { evidence: { release: undefined } }))!;
  const noDecision = ledger.get(lookup([sol]))!;
  for (const row of [dictionary, seed, unversioned, noDecision]) {
    assert.equal(readerDecisionComparison(row, row, growth(row.id, 'linked', 'still')), null);
  }
});
