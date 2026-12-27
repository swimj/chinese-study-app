import assert from 'node:assert/strict';
import { linkSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { openReaderCatalog } from './reader-catalog.ts';
import { glossReport, metGlosses, reviewGlosses } from './reader-gloss-report.ts';
import { openLanguageRelease } from './reader-language-release.ts';
import { readerLedger } from './reader-ledger.ts';
import { setDecisionKey } from '../../test/decision-client.ts';
import { writeReleaseFixture } from '../../test/reader-release-fixture.ts';

function fixture(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'glosses-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const db = join(root, 'journal.sqlite');
  writeFileSync(db, 'never open as SQLite');
  function record(evidence: object) {
    return readerLedger(db).record({ documentId: 'test', blockId: 'block', endBlockId: 'block', sourceEnd: 1,
      input: { kind: 'tap', text: 'private passage', start: 0, end: 1 }, startedAt: new Date().toISOString(),
      result: { route: 'context', start: 0, end: 1, answer: null, evidence } });
  }
  return { root, db, record };
}

test('distinct current senses include offers, selections and receipt-only links, never inferred successors', t => {
  const { root, db, record } = fixture(t);
  writeReleaseFixture(root);
  writeReleaseFixture(root, { releaseId: 'v2' });
  const v1 = openLanguageRelease('v1', root);
  const v2 = openLanguageRelease('v2', root);
  t.after(() => { v1.close(); v2.close(); });
  record({ release: v1.identity, selectedSenseId: 'clever', candidates: [
    { senseId: 'fixture-society', label: 'obsolete wording' }, 'still', 'return', 'stand', 'fixture-answer', 'unknown',
  ] });
  record({ candidates: ['still', 'clever'] });
  record({});
  const receipt = { release: v1.identity, reason: 'test', judgedAt: new Date().toISOString(),
    flagged: false, model: null, promptHash: null };
  const overlay = JSON.stringify({ version: 1, entries: [
    { wordId: 'w', forms: ['敷衍'], pinyin: 'fūyǎn', senses: [
      { senseId: 'learned', label: 'go through the motions' }, { senseId: 'unseen', label: 'brush off' },
    ] },
  ], receipts: [
    { ...receipt, decisionId: 'a', outcome: 'added', senseId: 'learned', flagged: true },
    { ...receipt, decisionId: 'b', outcome: 'linked', senseId: '泡沫/0' },
    { ...receipt, decisionId: 'c', outcome: 'occurrence', senseId: null },
  ] });
  writeFileSync(db + '.catalog.json', overlay);
  const { senses, unresolved } = metGlosses(db, openReaderCatalog(db, v2));
  assert.equal(unresolved, 5); // merge, replacement, retirement, split, unknown
  assert.deepEqual(senses.map(s => s.senseId), ['clever', 'fixture-society', 'learned', '泡沫/0']);
  assert.deepEqual(senses[1], { senseId: 'fixture-society', forms: ['學會'], pinyin: 'xuéhuì', gloss: 'learned society' });
  assert.deepEqual(senses[2], { senseId: 'learned', forms: ['敷衍'], pinyin: 'fūyǎn', gloss: 'go through the motions' });
  assert.equal(readFileSync(db + '.catalog.json', 'utf8'), overlay);
});

test('gather, hand review and API share verdicts, with a limit on new work and no passage sent', async t => {
  const { db, record } = fixture(t);
  const setting = process.env.JOURNAL_LANGUAGE_RELEASE;
  process.env.JOURNAL_LANGUAGE_RELEASE = 'seed';
  t.after(() => {
    if (setting === undefined) delete process.env.JOURNAL_LANGUAGE_RELEASE;
    else process.env.JOURNAL_LANGUAGE_RELEASE = setting;
  });
  setDecisionKey(t, 'OPENAI_API_KEY', 'gloss-test-key');
  const http = t.mock.method(globalThis, 'fetch', async (_url: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const request = JSON.parse(String(init?.body));
    assert.equal(request.model, 'gpt-6.2-sol');
    assert.deepEqual(JSON.parse(request.input), [{ senseId: 'stand', gloss: 'newsstand' }]);
    const text = JSON.stringify({ results: [{ senseId: 'stand', verdict: 'ok' }] });
    return Response.json({ status: 'completed', output: [{ type: 'message', content: [{ type: 'output_text', text }] }] });
  });
  record({ candidates: ['also', 'return', 'stand'] });
  const path = db + '.review.json';
  const args = ['--out', path];
  assert.match(await glossReport(db, [...args, '--limit', '2']), /Met 3 · Checked 0 · Flagged 0/);
  assert.equal(http.mock.callCount(), 0);
  const gathered = JSON.parse(readFileSync(path, 'utf8'));
  assert.equal(gathered.pending.length, 2);
  assert.equal(gathered.pending[0].verdict, null);
  gathered.pending[0].verdict = { reason: 'Repetitive', rewrite: 'also' };
  gathered.pending[1].verdict = 'ok';
  writeFileSync(path, JSON.stringify(gathered));
  const limited = await glossReport(db, [...args, '--api', '--limit', '0']);
  assert.match(limited, /1 unchecked · 0 pending/);
  assert.equal(http.mock.callCount(), 0);
  const output = await glossReport(db, [...args, '--api']);
  assert.match(output, /Met 3 · Checked 3 · Flagged 1/);
  assert.match(output, /还 \/ 還  hái  \[also\]  also, in addition\n  Repetitive\n  → also/);
  const reviewed = JSON.parse(readFileSync(path, 'utf8'));
  assert.equal(reviewed.format, 'journal-glosses-v1');
  assert.deepEqual(reviewed.checked[2], {
    senseId: 'stand', forms: ['报刊亭', '報刊亭'], pinyin: 'bàokāntíng', gloss: 'newsstand', verdict: 'ok',
  });
  assert.equal(await glossReport(db, args), output);
  assert.equal(await glossReport(db, [...args, '--api']), output);
  assert.equal(http.mock.callCount(), 1);
});

test('rejects the live journal, aliases and output collisions before reading any contents', async t => {
  const { db, root } = fixture(t);
  const home = process.env.JOURNAL_HOME;
  process.env.JOURNAL_HOME = root;
  t.after(() => {
    if (home === undefined) delete process.env.JOURNAL_HOME;
    else process.env.JOURNAL_HOME = home;
  });
  const live = join(root, 'live.sqlite');
  const alias = join(root, 'alias.json');
  writeFileSync(live, 'private');
  linkSync(live, alias);
  await assert.rejects(glossReport(live, []), /copy of the live journal/);
  await assert.rejects(glossReport(alias, []), /copy of the live journal/);
  await assert.rejects(glossReport(db, ['--out', alias]), /report file/);
  await assert.rejects(glossReport(db, ['--out', db]), /report file/);
  await assert.rejects(glossReport(db, ['--out', db + '.catalog.json']), /report file/);
  assert.equal(readFileSync(db, 'utf8'), 'never open as SQLite');
});

test('only new IDs and changed glosses need judgment, including across a rollback', async t => {
  const { db } = fixture(t);
  const path = db + '.glosses.json';
  const original = { senseId: 's', gloss: 'live on thin air', pinyin: 'hē xīběifēng', forms: ['喝西北风'] };
  const changed = { ...original, gloss: 'be broke' };
  const other = { ...changed, senseId: 't' };
  const met = { senses: [original], unresolved: 0 };
  const flag = { reason: 'Literal translation', rewrite: 'be broke' };
  writeFileSync(path, JSON.stringify({
    format: 'journal-glosses-v1', instructions: 'Review pending glosses.',
    counts: { met: 1, checked: 1, flagged: 1, unresolved: 0 },
    checked: [{ ...original, verdict: flag }], pending: [], previous: [],
  }));
  const next = { ...met, senses: [changed, other] };
  const report = await reviewGlosses(next, path, 1, async batch => {
    assert.deepEqual(batch, [{ senseId: 's', gloss: 'be broke' }]);
    return [{ senseId: 's', verdict: 'ok' }];
  });
  assert.deepEqual(report.counts, { met: 2, checked: 1, flagged: 0, unresolved: 0 });
  assert.deepEqual((await reviewGlosses(next, path, Infinity)).pending, [{ ...other, verdict: null }]);
  const rollback = await reviewGlosses(met, path, Infinity, async () => assert.fail('Rechecked original gloss'));
  assert.deepEqual(rollback.checked, [{ ...original, verdict: flag }]);
});

test('a malformed batch leaves just that work pending and preserves earlier batches', async t => {
  const { db } = fixture(t);
  const path = db + '.glosses.json';
  const senses = Array.from({ length: 12 }, (_, i) => ({
    senseId: String(i), forms: ['词'], pinyin: 'cí', gloss: 'word',
  }));
  const met = { senses, unresolved: 0 };
  await assert.rejects(reviewGlosses(met, path, Infinity, async batch =>
    batch.map(({ senseId }) => ({ senseId: senseId === '11' ? '10' : senseId, verdict: 'ok' }))), /one verdict/);
  const retry = await reviewGlosses(met, path, Infinity);
  assert.equal(retry.counts.checked, 10);
  assert.deepEqual(retry.pending.map(item => item.senseId), ['10', '11']);
  const broken = JSON.stringify({ ...retry, pending: [{ ...senses[10], verdict: { reason: 'missing rewrite' } }] });
  writeFileSync(path, broken);
  await assert.rejects(reviewGlosses(met, path, Infinity), /rewrite/);
  assert.equal(readFileSync(path, 'utf8'), broken);
});
