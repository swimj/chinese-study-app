import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test, { type TestContext } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { createActivity } from '../activity/activity.ts';
import { openReaderCatalog, type GrowthChoice } from './reader-catalog.ts';
import { readerDecisionReport } from './reader-decision-report.ts';
import { startReaderGrowth } from './reader-growth-queue.ts';
import { openLanguageRelease } from './reader-language-release.ts';
import { readerLedger } from './reader-ledger.ts';
import { createLookupService, type ReaderLookupDecision } from './reader-lookup-service.ts';
import { readerWorkflow } from './reader-workflow.ts';
import { decisionResponse } from '../../test/decision-client.ts';
import { writeReleaseFixture } from '../../test/reader-release-fixture.ts';

type Decision = { probability: number; choose?: 'card' | 'negative' } | 'error';
type GrowthInput = { candidates: { senseId: string; label: string }[]; displayedAnswer: { gloss: string } };
type Judgment = GrowthChoice | ((input: GrowthInput) => GrowthChoice | Promise<GrowthChoice>);

function openAIResponse(output: object) {
  return Response.json({ status: 'completed', output: [{ type: 'message', content: [
    { type: 'output_text', text: JSON.stringify(output) },
  ] }] });
}

const link = (senseId: string): GrowthChoice => ({ kind: 'link', senseId, reason: 'Same sense.' });
const add = (label: string): GrowthChoice => ({ kind: 'add', label, pinyin: 'pàomò', notes: [], reason: 'Attested meaning.' });

async function settled(condition: () => unknown) {
  const deadline = Date.now() + 3000;
  while (!condition() && Date.now() < deadline) await delay(5);
  assert.ok(condition(), 'Expected growth work to settle');
}

function fixture(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'reader-comparison-'));
  const path = join(dir, 'fixture.sqlite');
  writeReleaseFixture(dir);
  const release = openLanguageRelease('v1', dir);
  const activity = createActivity(new DatabaseSync(path));
  t.after(() => { activity.db.close(); release.close(); rmSync(dir, { recursive: true, force: true }); });
  const ledger = readerLedger(path);
  const catalog = openReaderCatalog(path, release);
  for (const [name, value] of Object.entries({
    OPENAI_API_KEY: 'test-openai', OPENROUTER_API_KEY: 'test-openrouter', JOURNAL_DEMO: '0',
  })) {
    const previous = process.env[name];
    process.env[name] = value;
    t.after(() => { if (previous === undefined) delete process.env[name]; else process.env[name] = previous; });
  }

  const judgments = new Map<string, Judgment | 'error'>();
  let decision: Decision | undefined;
  let explanation: string | undefined;
  t.mock.method(globalThis, 'fetch', async (url: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const request = JSON.parse(String(init?.body));
    if (url === 'https://openrouter.ai/api/alpha/decisions') {
      assert.ok(decision);
      if (decision === 'error') return Response.json({}, { status: 503 });
      const { probability, choose = 'card' } = decision;
      const { type, criteria } = request.questions.selection;
      if (type === 'noul') return decisionResponse({ type, noul: choose === 'card' ? probability : 1 - probability });
      const options = Object.keys(criteria);
      const choice = choose === 'card' ? options[0] : options.at(-1);
      return decisionResponse({ type, choice, probabilities: Object.fromEntries(options.map(option =>
        [option, option === choice ? probability : (1 - probability) / (options.length - 1)])) });
    }
    assert.equal(url, 'https://api.openai.com/v1/responses');
    switch (request.text.format.name) {
      case 'reading_lookup': {
        assert.equal(request.model, 'gpt-6.1-terra');
        assert.deepEqual(request.reasoning, { effort: 'medium' });
        assert.ok(explanation);
        if (explanation === 'error') return Response.json({}, { status: 503 });
        const { focus } = JSON.parse(request.input);
        return openAIResponse({ span: focus, gloss: explanation, pinyin: focus === '泡沫' ? 'pàomò' : 'bàokāntíng', chunks: [] });
      }
      case 'reader_catalog_growth': {
        assert.equal(request.model, 'gpt-6.2-sol');
        const input: GrowthInput = JSON.parse(request.input);
        const judgment = judgments.get(input.displayedAnswer.gloss);
        assert.ok(judgment, 'Missing scripted judgment for ' + input.displayedAnswer.gloss);
        if (judgment === 'error') return Response.json({}, { status: 503 });
        return openAIResponse({ decision: typeof judgment === 'function' ? await judgment(input) : judgment });
      }
      default: return assert.fail('Unexpected model request');
    }
  });
  const service = createLookupService({ release, catalogSnapshot: catalog.snapshot });
  const flow = readerWorkflow(ledger, service, form => [{ id: 'p', text: form + '。' }],
    startReaderGrowth(ledger, catalog, activity), activity);
  async function run(reference: string, payload: object, selection?: Decision, gloss?: string, requestStarted?: number) {
    decision = selection;
    explanation = gloss;
    const lookup = flow.prepareLookup(payload);
    return activity.action(lookup.label, reference, lookup.run, requestStarted);
  }
  async function lookup(reference: string, selection: Decision, growth?: Judgment | 'error', form = '泡沫', requestStarted?: number) {
    if (growth) judgments.set(reference, growth);
    return run(reference, { documentId: form, blockId: 'p', start: 0, end: form.length, kind: 'selection' },
      selection, growth && reference, requestStarted);
  }
  async function recheck(reference: string, previousDecisionId: string, growth?: Judgment) {
    if (growth) judgments.set(reference, growth);
    return run(reference, { previousDecisionId }, undefined, growth ? reference : 'error');
  }
  async function flag(id: string) {
    const flag = flow.prepareFlag(id);
    await activity.action(flag.label, id, async () => flag.run());
    await settled(() => catalog.receipt(id)?.flagged);
  }
  function action(reference: string) {
    const row = activity.report(24).actions.find(row => row.reference === reference);
    assert.ok(row, reference);
    return row;
  }
  function comparison(reference: string) {
    const row = action(reference);
    const trace = activity.trace(row.id);
    assert.ok(trace?.lookup);
    assert.deepEqual(row.comparison, trace.lookup.comparison);
    const slow = activity.report(24).lookupLatency.slowest.find(sample => sample.actionId === row.id);
    assert.ok(slow, reference);
    assert.deepEqual(slow.comparison, trace.lookup.comparison);
    return trace.lookup.comparison;
  }
  return { path, activity, catalog, lookup, recheck, flag, action, comparison };
}

function offlineCategories(path: string) {
  const byDecision = new Map<string, string>();
  let category = '';
  for (const line of readerDecisionReport(path, 100).split('\n')) {
    const heading = /^  (\S+ · .+): \d+$/.exec(line);
    if (heading) category = heading[1];
    else if (/^  \S/.test(line)) category = '';
    const sample = /^    \S.* \[([0-9a-f-]{36})\]$/.exec(line);
    if (sample && category) byDecision.set(sample[1], category);
  }
  return byDecision;
}

test('records settled growth on the original lookup and agrees with the offline comparison by decision ID', async t => {
  const journal = fixture(t);
  const first = '泡沫/0';
  const second = '泡沫/1';
  const matched = 'linked to the selected card';
  let publish!: () => void;
  const ready = new Promise<void>(resolve => { publish = resolve; });
  const adding = await journal.lookup('added', { probability: 0.7 }, async () => {
    await ready;
    return add('Foam used as padding');
  });
  let outside;
  try {
    assert.equal(journal.comparison('added') ?? null, null);
    outside = await journal.lookup('outside', { probability: 0.71 }, ({ candidates }) => {
      const learned = candidates.find(card => card.label === 'Foam used as padding');
      assert.ok(learned);
      return link(learned.senseId);
    });
  } finally {
    publish();
  }
  await settled(() => journal.catalog.receipt(outside.id));
  assert.equal(journal.catalog.receipt(adding.id)?.outcome, 'added');
  assert.equal(journal.catalog.receipt(adding.id)?.model, 'gpt-6.2-sol');
  assert.equal(journal.activity.trace(journal.action('added').id)?.lookup?.route, 'Decision below threshold → Terra');
  assert.equal(journal.catalog.receipt(outside.id)?.senseId, journal.catalog.receipt(adding.id)?.senseId);

  const cases: { name: string; decision: Decision; growth: GrowthChoice; outcome: string; category: string; form?: string }[] = [
    // The real catalog turns a duplicate add proposal into a link.
    { name: 'duplicate', decision: { probability: 0.84 }, growth: add('Foam or lather'), outcome: 'below-threshold', category: matched },
    { name: 'same', decision: { probability: 0.6 }, growth: link(first), outcome: 'below-threshold', category: matched },
    { name: 'other', decision: { probability: 0.74 }, growth: link(second), outcome: 'below-threshold', category: 'linked to another offered card' },
    { name: 'keep', decision: { probability: 0.8 }, growth: { kind: 'occurrence', reason: 'Applies here.' }, outcome: 'below-threshold', category: 'kept with the passage' },
    { name: 'no', decision: { probability: 0.97, choose: 'negative' }, growth: link('stand'), form: '报刊亭',
      outcome: 'no', category: 'confident negative linked to an offered card' },
    { name: 'soft no', decision: { probability: 0.83, choose: 'negative' }, growth: link('stand'), form: '报刊亭',
      outcome: 'no', category: 'linked to an offered card (no card selected)' },
    { name: 'none fits', decision: { probability: 0.94, choose: 'negative' }, growth: link(first),
      outcome: 'none-fits', category: 'confident negative linked to an offered card' },
    { name: 'decision error', decision: 'error', growth: link(first), outcome: 'error', category: 'linked to an offered card (no card selected)' },
  ];
  const expected = [
    { name: 'added', id: adding.id, outcome: 'below-threshold', category: 'added a new sense' },
    { name: 'outside', id: outside.id, outcome: 'below-threshold', category: 'linked outside the offered cards' },
  ];
  for (const { name, decision, growth, outcome, category, form } of cases) {
    const result = await journal.lookup(name, decision, growth, form);
    assert.equal(result.route, 'context', name);
    await settled(() => journal.catalog.receipt(result.id));
    expected.push({ name, id: result.id, outcome, category });
  }
  assert.equal(journal.catalog.receipts().length, expected.length);
  const offline = offlineCategories(journal.path);
  for (const { name, id, outcome, category } of expected) {
    const evidence = journal.comparison(name);
    assert.equal(evidence?.outcome, outcome, name);
    assert.equal(evidence?.category, category, name);
    assert.equal(offline.get(id), outcome + ' · ' + category, name);
  }
  assert.deepEqual(journal.comparison('duplicate'), {
    policyVersion: 5, outcome: 'below-threshold', questionType: 'menu', selectedSenseId: first, probability: 0.84,
    threshold: 0.85, contextModel: 'gpt-6.1-terra', growth: 'linked', linkedSenseId: first, category: matched,
  });

  const buckets = journal.activity.report(24).readerComparisons;
  const actualCounts = new Map(buckets.map(bucket => [bucket.outcome + ' · ' + bucket.category, bucket.count]));
  const expectedCounts = new Map<string, number>();
  for (const { outcome, category } of expected) {
    const key = outcome + ' · ' + category;
    expectedCounts.set(key, (expectedCounts.get(key) ?? 0) + 1);
  }
  assert.equal(buckets.length, expectedCounts.size);
  assert.deepEqual(actualCounts, expectedCounts);
  assert.ok(buckets.every(bucket => bucket.policyVersion === 5));
  const matchedBucket = buckets.find(bucket => bucket.category === matched);
  assert.deepEqual(matchedBucket?.matchedProbabilities.toSorted(), [0.6, 0.84]);
});

test('accepted cards use the latest unflagged recheck and failed growth produces no comparison', async t => {
  const journal = fixture(t);
  const logged = t.mock.method(console, 'error', () => {});
  const first = '泡沫/0';
  const second = '泡沫/1';
  const original = await journal.lookup('accepted', { probability: 0.99 }, undefined, '泡沫', performance.now() - 2 * 3_600_000);
  assert.equal(original.route, 'catalog');
  await settled(() => journal.catalog.receipt(original.id));
  assert.deepEqual(journal.comparison('accepted'), {
    policyVersion: 5, outcome: 'accepted', questionType: 'menu', selectedSenseId: first, probability: 0.99,
    threshold: 0.85, contextModel: null, growth: null, linkedSenseId: null, category: 'no stronger-model comparison answer',
  });

  const earlier = await journal.recheck('earlier', original.id, link(first));
  await settled(() => journal.catalog.receipt(earlier.id));
  assert.equal(journal.comparison('accepted')?.category, 'linked to the selected card');
  const later = await journal.recheck('later', original.id, link(second));
  await settled(() => journal.catalog.receipt(later.id));
  assert.equal(journal.comparison('accepted')?.linkedSenseId, second);
  assert.equal(journal.comparison('accepted')?.category, 'linked to another offered card');
  assert.equal(journal.activity.trace(journal.action('accepted').id)?.lookup?.comparisonRecheckId, later.id);

  await journal.flag(later.id);
  assert.equal(journal.comparison('accepted')?.linkedSenseId, first);
  assert.equal(journal.activity.trace(journal.action('accepted').id)?.lookup?.comparisonRecheckId, earlier.id);
  await assert.rejects(journal.recheck('failed recheck', original.id), /Contextual lookup unavailable/);
  const failedRecheck = journal.activity.trace(journal.action('failed recheck').id)?.lookupDecisionId;
  assert.equal(typeof failedRecheck, 'string');
  await settled(() => journal.catalog.receipt(String(failedRecheck)));
  assert.equal(journal.comparison('accepted')?.linkedSenseId, first);
  assert.equal(offlineCategories(journal.path).get(original.id), 'accepted · linked to the selected card');
  await journal.flag(earlier.id);
  const flagged = 'not comparable (flagged answer)';
  assert.equal(journal.comparison('accepted')?.category, flagged);

  const failed = await journal.lookup('failed growth', { probability: 0.8 }, 'error');
  await settled(() => journal.activity.trace(journal.action('failed growth').id)?.spans.some(span =>
    span.label === 'Dictionary growth' && span.outcome === 'error' && span.finishedAt));
  assert.equal(journal.catalog.receipt(failed.id), undefined);
  assert.equal(logged.mock.callCount(), 1);
  for (const name of ['earlier', 'later', 'failed recheck', 'failed growth']) {
    assert.equal(journal.comparison(name) ?? null, null, name);
  }
  const offline = offlineCategories(journal.path);
  assert.equal(offline.get(original.id), 'accepted · ' + flagged);
  assert.deepEqual(journal.activity.report(24).readerComparisons, [
    { policyVersion: 5, outcome: 'accepted', contextModel: 'gpt-6.1-terra', category: flagged, count: 1, matchedProbabilities: [] },
  ]);
  const recent = journal.activity.report(1);
  assert.ok(recent.actions.some(row => row.reference === 'later'));
  assert.deepEqual(recent.readerComparisons, []);
});

test('a failed comparison write leaves the catalog receipt committed and skips historical replay', async t => {
  const journal = fixture(t);
  const warnings = t.mock.method(console, 'warn', () => {});
  journal.activity.db.exec(`CREATE TRIGGER fail_comparison BEFORE INSERT ON activity_reader_comparisons
    BEGIN SELECT RAISE(ABORT, 'test failed write'); END`);
  const lookup = await journal.lookup('write failure', { probability: 0.84 }, link('泡沫/0'));
  await settled(() => journal.catalog.receipt(lookup.id));
  assert.equal(journal.catalog.receipt(lookup.id)?.outcome, 'linked');
  assert.equal(journal.comparison('write failure'), undefined);
  assert.equal(warnings.mock.callCount(), 1);
  assert.equal(warnings.mock.calls[0].arguments[1], lookup.id);

  journal.activity.db.exec('DROP TRIGGER fail_comparison');
  startReaderGrowth(readerLedger(journal.path), journal.catalog, journal.activity);
  await new Promise<void>(resolve => setImmediate(resolve));
  assert.deepEqual(journal.activity.report(1).readerComparisons, []);
});

test('legacy comparisons count as Sol only when comparable and stay distinct from Terra matches', async t => {
  const journal = fixture(t);
  const old = await journal.lookup('old match', { probability: 0.7 }, link('泡沫/0'));
  const unchecked = await journal.lookup('unchecked', { probability: 0.96 });
  await settled(() => journal.catalog.receipt(old.id) && journal.catalog.receipt(unchecked.id));
  journal.activity.db.exec("UPDATE activity_reader_comparisons SET comparison=json_remove(comparison, '$.contextModel')");
  const current = await journal.lookup('new match', { probability: 0.8 }, link('泡沫/0'));
  await settled(() => journal.catalog.receipt(current.id));
  assert.equal(journal.comparison('unchecked')?.contextModel, null);
  assert.equal(journal.comparison('old match')?.contextModel, 'gpt-6.2-sol');
  const matches = journal.activity.report(24).readerComparisons.filter(group => group.matchedProbabilities.length);
  assert.deepEqual(matches.map(group => [group.contextModel, group.count, group.matchedProbabilities]),
    [['gpt-6.1-terra', 1, [0.8]], ['gpt-6.2-sol', 1, [0.7]]]);
});

test('the full-window summary keeps identical outcomes under their original policies after reopening', async t => {
  const journal = fixture(t);
  const current = await journal.lookup('current policy', { probability: 0.8 }, link('泡沫/0'));
  await settled(() => journal.catalog.receipt(current.id));
  const ledger = readerLedger(journal.path);
  const { input, result } = ledger.get(current.id)!;
  const { calls } = result.evidence as ReaderLookupDecision['evidence'];
  // An older worker already served this lookup. Its queued receipt settles under today's worker.
  const older = await journal.activity.action('Reader lookup', 'older policy', async () => {
    const id = ledger.record({ documentId: 'doc', blockId: 'p', endBlockId: 'p', sourceEnd: 2,
      input, startedAt: new Date().toISOString(), result: { ...result, evidence: { ...result.evidence, policyVersion: 4,
        calls: calls.map(call => call.stage === 'decision' ? { ...call, threshold: 0.90 } : { ...call, model: 'gpt-6.2-sol' }) } } });
    journal.activity.lookupDecision(id, { latency: { route: 'Decision below threshold → Sol', dictionaryMs: 0, catalogMs: 0 }, calls: [] });
    return id;
  });
  startReaderGrowth(ledger, journal.catalog, journal.activity);
  await settled(() => journal.catalog.receipt(older));
  assert.equal(journal.comparison('older policy')?.threshold, 0.90);
  assert.equal(journal.comparison('current policy')?.threshold, 0.85);
  for (let i = 0; i < 250; i++) await journal.activity.action('Other', String(i), async () => {});

  const reopened = createActivity(new DatabaseSync(journal.path));
  try {
    const report = reopened.report(1);
    assert.equal(report.truncatedActions, true);
    assert.ok(report.actions.every(row => !row.comparison));
    assert.deepEqual(report.readerComparisons, [5, 4].map(policyVersion => ({
      policyVersion, contextModel: policyVersion === 5 ? 'gpt-6.1-terra' : 'gpt-6.2-sol',
      outcome: 'below-threshold', category: 'linked to the selected card', count: 1, matchedProbabilities: [0.8],
    })));
  } finally { reopened.db.close(); }
});
