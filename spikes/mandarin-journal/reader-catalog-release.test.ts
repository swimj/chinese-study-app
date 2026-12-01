import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { openReaderCatalog, type GrowthReceipt, type WordEntry } from './reader-catalog.ts';
import { processReaderDecision, type GrowthDecision } from './reader-growth.ts';
import { openLanguageRelease } from './reader-language-release.ts';
import { writeReleaseFixture } from './test/reader-release-fixture.ts';

test('the installed partial retains every seed ID and its new receipts remain attributable under a sibling release', t => {
  const dir = mkdtempSync(join(tmpdir(), 'journal-installed-partial-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const partial = openLanguageRelease('v1-partial-5b90803');
  t.after(() => partial.close());
  const base = partial.generated!;
  const seed: WordEntry[] = JSON.parse(readFileSync(new URL('./language-assets/releases/seed/catalog.json', import.meta.url), 'utf8'));
  for (const reading of seed) {
    for (const sense of reading.senses) assert.equal(base.senseById(sense.senseId)?.wordId, reading.wordId);
  }
  const db = join(dir, 'example.sqlite');
  const store = openReaderCatalog(db, partial);
  const [answer] = store.snapshot().sensesFor('回答');
  assert.ok(answer?.senseId.startsWith(partial.identity.id + '/'));
  const receipt = store.commit({ id: 'original', form: '回答', choice: { kind: 'link', senseId: answer.senseId, reason: 'Recorded answer.' },
    instantMatch: false, expectedHash: store.snapshot().hash, flagged: () => false, model: null, promptHash: null });
  assert.notEqual(receipt, 'retry');

  // The completed release also descends from seed and allocates independent IDs.
  // Sharing a spelling and label is insufficient evidence to move a receipt.
  writeReleaseFixture(join(dir, 'assets'));
  const sibling = openLanguageRelease('v1', join(dir, 'assets'));
  t.after(() => sibling.close());
  const later = openReaderCatalog(db, sibling);
  assert.deepEqual(later.snapshot().sensesFor('回答').map(s => s.senseId), ['fixture-answer']);
  assert.deepEqual(later.receipt('original'), receipt);
  assert.equal(later.resolveSense(answer.senseId, partial.identity).state, 'unavailable');
  assert.equal(openReaderCatalog(db, partial).resolveSense(answer.senseId).label, answer.label);
});

test('legacy receipts, local extensions and queued selections survive release changes and seed rollback', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'journal-release-overlay-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const assets = join(dir, 'assets');
  writeReleaseFixture(assets);
  writeReleaseFixture(assets, { releaseId: 'v2' });
  const v1 = openLanguageRelease('v1', assets);
  const v2 = openLanguageRelease('v2', assets);
  t.after(() => { v1.close(); v2.close(); });
  const db = join(dir, 'old.sqlite');

  function legacyReceipt(id: string, senseId: string, outcome: GrowthReceipt['outcome']) {
    return { decisionId: id, senseId, outcome, judgedAt: '2026-12-01T00:00:00.000Z',
      reason: 'Prior occurrence', flagged: false, model: null, promptHash: null };
  }
  const legacy = { version: 1, entries: [{
    wordId: 'sample/还/huán', forms: ['还', '還'], pinyin: 'huán',
    senses: [{ senseId: 'learned-legacy', label: 'return to its owner' }],
  }], receipts: [legacyReceipt('one', 'return', 'linked'), legacyReceipt('two', 'learned-legacy', 'added')] };
  const previous = JSON.stringify(legacy);
  writeFileSync(db + '.catalog.json', previous, { flag: 'wx' });
  const catalog = openReaderCatalog(db, v1);
  const idsFor = (form: string) => catalog.snapshot().sensesFor(form).map(s => s.senseId);
  assert.deepEqual(idsFor('还'), ['return', 'still', 'also', 'learned-legacy']);
  assert.ok(idsFor('還').includes('learned-legacy'));
  const [firstReading] = catalog.search('还', 1);
  assert.deepEqual(firstReading.senses.map(s => [s.senseId, s.source]), [['return', 'base'], ['learned-legacy', 'learned']]);
  assert.equal(catalog.resolveSense('return').state, 'base');
  assert.equal(catalog.resolveSense('learned-legacy').state, 'learned');
  assert.deepEqual(catalog.snapshot().release, v1.identity);
  assert.equal(readFileSync(catalog.path, 'utf8'), previous);

  function selected(id: string, form: string, senseId: string): GrowthDecision {
    return { id, feedback: null, input: { kind: 'tap', text: form, start: 0, end: 1 }, result: {
      route: 'catalog', start: 0, end: form.length, answer: { span: form, pinyin: 'pīnyīn', gloss: 'displayed' },
      evidence: { selectedSenseId: senseId, release: v1.identity, calls: [{ stage: 'decision' }] },
    } };
  }
  const answer = selected('three', '回答', 'fixture-answer');
  const original = await processReaderDecision(catalog, answer, { judge: null });
  assert.equal(original?.senseId, 'fixture-answer');
  assert.deepEqual(original.release, v1.identity);
  assert.equal(readFileSync(catalog.path + '.bak', 'utf8'), previous);

  const context = selected('four', '学会', 'fixture-master');
  context.result.route = 'context';
  const added = await processReaderDecision(catalog, context, { judge: async () => ({
    kind: 'add', pinyin: 'xuéhuì', label: 'new journal interpretation', notes: [], reason: 'Attested on this spelling.',
  }) });
  assert.ok(added?.senseId);
  assert.deepEqual(idsFor('学会'), ['fixture-master', added.senseId]);
  assert.deepEqual(idsFor('學會'), ['fixture-master', 'fixture-society']);
  const afterGrowth = readFileSync(catalog.path, 'utf8');

  const rollback = openReaderCatalog(db);
  assert.equal(rollback.resolveSense(original.senseId, original.release).state, 'unavailable');
  assert.deepEqual(rollback.snapshot().sensesFor('学会').map(s => s.senseId), [added.senseId]);
  assert.ok(rollback.snapshot().sensesFor('还').some(s => s.senseId === 'learned-legacy'));
  assert.deepEqual(rollback.receipt(answer.id), original);
  assert.equal(readFileSync(rollback.path, 'utf8'), afterGrowth);
  const pending = selected('five', '学会', 'fixture-master');
  const fromQueue = await processReaderDecision(rollback, pending, { judge: async () => assert.fail('Rejudged recorded selection') });
  assert.equal(fromQueue?.senseId, 'fixture-master');
  assert.deepEqual(fromQueue.release, v1.identity);

  const upgraded = openReaderCatalog(db, v2);
  assert.deepEqual(upgraded.receipt(answer.id), original);
  assert.deepEqual(upgraded.resolveSense(original.senseId, original.release), {
    senseId: 'fixture-answer', state: 'split', successors: ['fixture-reply', 'fixture-respond'], label: null,
  });
  assert.equal(upgraded.resolveSense(fromQueue.senseId, fromQueue.release).state, 'retire');
  assert.equal(upgraded.resolveSense('return').state, 'replace');
  assert.equal(upgraded.resolveSense('still').state, 'merge');
  assert.deepEqual(upgraded.snapshot().sensesFor('回答').map(s => s.senseId), ['fixture-reply', 'fixture-respond']);
  assert.equal(upgraded.receipt('one')?.senseId, 'return');
  assert.deepEqual(upgraded.snapshot().sensesFor('学会').map(s => s.senseId), [added.senseId]);
  assert.equal(upgraded.search('还', 6).flatMap(e => e.senses).find(s => s.senseId === 'learned-legacy')?.source, 'learned');
});
