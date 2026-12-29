import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import type { GrowthReceipt } from './reader-catalog.ts';
import { readerDecisionComparison } from './reader-decision-comparison.ts';
import { readerDecisionOutcomes, readerDecisionReport } from './reader-decision-report.ts';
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
    route?: string; previousDecisionId?: string; evidence?: object; gloss?: string; span?: string;
  } = {}) {
    const route = options.route ?? 'context';
    const span = options.span ?? '还';
    const answer = route === 'unavailable' ? null : { span, pinyin: 'hái', gloss: options.gloss ?? 'still' };
    return ledger.record({
      documentId: 'doc', blockId: 'one', endBlockId: 'one', sourceEnd: 2,
      previousDecisionId: options.previousDecisionId, startedAt: new Date().toISOString(),
      input: { kind: 'tap', text: '我还在。', start: 1, end: 2 },
      result: { route, start: 1, end: 1 + span.length, answer, evidence: {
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

test('counts comparable answers by recorded context model independently of the growth judge', t => {
  const { db, lookup, ledger, growth } = journal(t);
  for (const model of ['gpt-6.1-terra', sol.model, 'another-model', undefined, '  ']) {
    const id = lookup([call('below-threshold', .8), { ...sol, model }]);
    const row = ledger.get(id)!;
    const receipt = growth(id, 'linked', 'still');
    const result = readerDecisionComparison(row, row, receipt)!.comparison;
    assert.equal(result.contextModel, model?.trim() || null);
    assert.equal(result.growth, model?.trim() ? 'linked' : null);
  }
  const counts = readerDecisionReport(db, 0);
  assert.match(counts, /3 matched · 3 comparable · 5 below-threshold/);
  assert.match(counts, /across all outcomes by context model: another-model=1 · gpt-6.1-terra=1 · gpt-6.2-sol=1/);
  assert.match(counts, /comparable by context model: another-model=1 · gpt-6.1-terra=1 · gpt-6.2-sol=1/);
  assert.match(counts, /not comparable \(unknown context model\): 2/);
  assert.match(readerDecisionReport(db), /Lookup  gpt-6.1-terra 还 · still/);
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
      probability: .9, threshold: .9, contextModel: sol.model, growth: 'linked', linkedSenseId: 'still',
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
      probability: .99, threshold: .9, contextModel: null, growth: null, linkedSenseId: null, category: 'no stronger-model comparison answer',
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

const band = ['--band', '0.85-0.90'];

test('lists every recorded accept in the half-open band, rechecked first and newest first in each group', t => {
  const { db, lookup, growth } = journal(t);
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-01T23:59:59Z') });
  function accept(p: number) {
    const id = lookup([{ ...call('accepted', p), threshold: .85 }], { route: 'catalog', evidence: { policyVersion: 5 } });
    t.mock.timers.tick(1000);
    return id;
  }
  const old = accept(.88);
  const lower = accept(.85);
  const unchecked = accept(.86);
  const newestChecked = accept(.899999);
  const newest = accept(.87);
  accept(.90);
  accept(.8499);
  lookup([call('below-threshold', .87), sol]);
  lookup([call('no', .87), sol]);
  lookup([call('error', .87), sol]);
  lookup([{ ...sol, model: 'gpt-6.1-terra' }], { previousDecisionId: lower });
  lookup([sol], { previousDecisionId: old });
  lookup([{ ...sol, outcome: 'error' }], { previousDecisionId: newestChecked, route: 'unavailable' });
  growth(unchecked, 'linked', 'still', { model: null });

  const ids = (text: string) => Array.from(text.matchAll(/\[([\da-f-]{36})\]/gu), m => m[1]);
  const report = readerDecisionOutcomes(db, band);
  assert.deepEqual(ids(report), [newestChecked, lower, old, newest, unchecked]);
  assert.match(report, /5 · rechecked: 3/);
  assert.match(report, /Context answers: gpt-6.1-terra=1 · gpt-6.2-sol=1/);
  assert.match(report, /Recheck  .*gpt-6.1-terra · 还/);
  assert.match(report, /2026-12-02T00:00:00.000Z .*Policy 5 · cutoff=0.85/);
  assert.match(report, /我【还】在。/);
  assert.match(report, /Accepted  yes still p=0.85/);
  assert.equal(report.match(/No recheck/g)?.length, 2);
  assert.match(report, /linked same sense: 0/);
  assert.match(report, /missing growth result: 3/);
  const recent = readerDecisionOutcomes(db, [...band, '--since', '2026-12-02']);
  assert.deepEqual(ids(recent), [newestChecked, lower, newest, unchecked]);
  assert.match(recent, /4 · rechecked: 2/);
});

test('keeps each flagged, failed and successful retry with its own answer, span and growth result', t => {
  const { db, lookup, ledger, growth } = journal(t);
  const id = lookup([{ ...call('accepted', .88, true), threshold: .85 }], {
    route: 'catalog', gloss: 'give back', evidence: { localSpan: { start: 1, end: 3 } },
  });
  const retry = (gloss: string, span?: string) => lookup([sol], { previousDecisionId: id, gloss, span });
  const flagged = retry('still here', '还在');
  growth(flagged, 'added', 'new');
  ledger.flag(flagged);
  growth(retry('return it'), 'linked', 'return');
  growth(retry('as yet'), 'linked', 'still', { flagged: true });
  growth(retry('only here'), 'occurrence', null);
  const failed = lookup([{ ...sol, outcome: 'error' }], { previousDecisionId: id, route: 'unavailable' });
  growth(failed, 'occurrence', null, { model: null });
  retry('awaiting growth');
  growth(retry('incomplete link'), 'linked', null);

  const report = readerDecisionOutcomes(db, band);
  assert.match(report, /1 · rechecked: 1\nGrowth per recheck \(7 attempts\)/);
  assert.equal(report.match(/  Recheck  /g)?.length, 7);
  assert.match(report, /我【还】在。/);
  assert.match(report, /Offered  A still still remaining p=.+ \| B return huán give back p=0.88 \| C p=/);
  assert.match(report, /Accepted  B return p=0.88/);
  assert.match(report, /\(flagged\) · 还在 · hái · still here · span changed\n    Growth  added a sense · new/);
  assert.match(report, /return it · span unchanged\n    Growth  linked same sense · return/);
  assert.match(report, /\(flagged\) .*as yet · span unchanged\n    Growth  linked different sense · still/);
  assert.match(report, /only here .*\n    Growth  kept with the passage/);
  assert.match(report, /failed · no answer · span unavailable\n    Growth  no growth judgment · occurrence/);
  assert.match(report, /awaiting growth .*\n    Growth  missing growth result/);
  assert.match(report, /incomplete link .*\n    Growth  link not comparable/);
  const counts = readerDecisionOutcomes(db, [...band, '--counts-only']);
  assert.equal(counts, report.split('\n\n')[0]);
  assert.equal(counts, readerDecisionOutcomes(db, [...band, '--samples', '0']));
  for (const label of ['linked same sense', 'linked different sense', 'added a sense', 'kept with the passage',
    'link not comparable', 'no growth judgment', 'missing growth result']) assert.ok(counts.includes(label + ': 1'));
  assert.doesNotMatch(counts, /我|还|return|still|here|awaiting|huán|2026|[a-f0-9]{8}-/);
});

test('reports absent catalog evidence without writing files and preserves the original report by default', t => {
  const { db, dir, lookup, ledger } = journal(t);
  const id = lookup([call('accepted', .88)], { route: 'catalog' });
  lookup([sol], { previousDecisionId: id });
  const snapshot = () => [readdirSync(dir), readFileSync(db),
    ...readdirSync(ledger.directory).map(file => readFileSync(join(ledger.directory, file)))];
  const before = snapshot();
  const report = readerDecisionOutcomes(db, band);
  assert.match(report, /Missing catalog file/);
  assert.match(report, /linked same sense: 0/);
  assert.match(report, /missing growth result: 1/);
  assert.match(report, /Growth  missing growth result/);
  assert.equal(readerDecisionOutcomes(db, []), readerDecisionReport(db));
  assert.equal(readerDecisionOutcomes(db, ['--samples', '0']), readerDecisionReport(db, 0));
  assert.deepEqual(snapshot(), before);
});

test('rejects invalid probability intervals, invalid dates and sampling the full list', () => {
  for (const value of ['0.90-0.85', '0.85-0.85', '0-1.01', '0.85-', '0.8-0.9-1', 'abc', '']) {
    assert.throws(() => readerDecisionOutcomes('', ['--band', value]), /--band needs/);
  }
  for (const date of ['2026-02-29', '2026-04-31', '2026-00-02', 'yesterday', '']) {
    assert.throws(() => readerDecisionOutcomes('', [...band, '--since', date]), /--since needs/);
  }
  assert.throws(() => readerDecisionOutcomes('', ['--since', '2026-12-02']), /--since requires --band/);
  assert.throws(() => readerDecisionOutcomes('', [...band, '--samples', '1']), /--band lists all/);
});

test('distinguishes suppression during growth from flagging an existing passage judgment', t => {
  const { db, lookup, growth } = journal(t);
  const original = lookup([call('accepted', .88)], { route: 'catalog' });
  const retry = (gloss: string) => lookup([sol], { previousDecisionId: original, gloss });
  growth(retry('flagged during growth'), 'occurrence', null, { flagged: true, reason: 'Reader flagged this answer.' });
  growth(retry('flagged later'), 'occurrence', null, { flagged: true, previousDecisionId: original });
  const report = readerDecisionOutcomes(db, band);
  assert.match(report, /flagged during growth .*\n    Growth  no growth judgment · occurrence/);
  assert.match(report, /flagged later .*\n    Growth  kept with the passage/);
  assert.match(report, /kept with the passage: 1/);
});

test('decision-outcomes CLI refuses the live profile and aliases to either live sidecar', t => {
  const { dir, db, lookup, growth } = journal(t);
  growth(lookup([call('accepted', .88)], { route: 'catalog' }), 'linked', 'still');
  const live = join(dir, 'live.sqlite');
  const lookupAlias = join(dir, 'linked-ledger.sqlite');
  const catalogAlias = join(dir, 'linked-catalog.sqlite');
  symlinkSync(db + '.lookups', live + '.lookups');
  symlinkSync(db + '.catalog.json', live + '.catalog.json');
  symlinkSync(live + '.lookups', lookupAlias + '.lookups');
  symlinkSync(live + '.catalog.json', catalogAlias + '.catalog.json');
  for (const path of ['', lookupAlias, catalogAlias]) {
    const result = spawnSync(process.execPath, ['src/tools/journal-cli.ts', 'decision-outcomes', ...band, '--counts-only'], {
      cwd: join(import.meta.dirname, '../..'), encoding: 'utf8',
      env: { ...process.env, JOURNAL_HOME: dir, JOURNAL_PROFILE: 'live', JOURNAL_DB: path },
    });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /Use a copy of the live journal/);
    assert.equal(result.stdout, '');
  }
});
