import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { openReaderCatalog, type GrowthReceipt, type WordEntry } from './reader-catalog.ts';
import { processReaderDecision, type GrowthDecision } from './reader-growth.ts';
import { openLanguageRelease } from './reader-language-release.ts';
import { skipWithoutV1, writeReleaseFixture } from '../../test/reader-release-fixture.ts';

test('seed learned senses and receipts survive a fetched v1 → seed → v1 round trip', { skip: skipWithoutV1 }, t => {
  const dir = mkdtempSync(join(tmpdir(), 'journal-v1-round-trip-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const db = join(dir, 'example.sqlite');
  const seed = openReaderCatalog(db);
  const common = { instantMatch: false, flagged: () => false, model: null, promptHash: null };
  const linked = seed.commit({ ...common, id: 'seed-link', form: '报刊亭', expectedHash: seed.snapshot().hash,
    selected: { senseId: 'stand' }, choice: { kind: 'link', senseId: 'stand', reason: 'Original seed card.' } });
  assert.ok(linked !== 'retry' && linked.release === undefined);
  const learned = seed.commit({ ...common, id: 'seed-add', form: '还', expectedHash: seed.snapshot().hash,
    choice: { kind: 'add', pinyin: 'huán', label: 'return to its owner', notes: [], reason: 'Journal example.' } });
  assert.ok(learned !== 'retry' && learned.senseId);

  const v1 = openLanguageRelease('v1');
  t.after(() => v1.close());
  assert.equal(v1.identity.id, 'v1');
  const base = v1.generated!;
  const readings: WordEntry[] = JSON.parse(readFileSync(new URL('../../lookup-experiment/sense-catalog.sample.json', import.meta.url), 'utf8'));
  for (const reading of readings) {
    for (const sense of reading.senses) assert.equal(base.senseById(sense.senseId)?.wordId, reading.wordId);
  }
  // v1 keeps all seed senses. A kept ID still resolves after a content revision.
  assert.equal(base.senseById('stand')?.senseRev, 2);
  assert.equal(base.resolveHistorical('stand'), undefined);
  const store = openReaderCatalog(db, v1);
  const [answer] = store.snapshot().sensesFor('回答');
  const receipt = store.commit({ ...common, id: 'v1-link', form: '回答', expectedHash: store.snapshot().hash,
    choice: { kind: 'link', senseId: answer.senseId, reason: 'Generated card.' } });
  assert.ok(receipt !== 'retry');
  assert.deepEqual(receipt.release, v1.identity);
  const bytes = readFileSync(store.path);

  for (const active of ['seed', 'v1']) {
    const release = openLanguageRelease(active);
    try {
      const reopened = openReaderCatalog(db, release);
      assert.deepEqual(reopened.receipts(), [linked, learned, receipt]);
      assert.equal(reopened.resolveSense('stand').state, 'base');
      assert.ok(reopened.snapshot().sensesFor('还').some(sense => sense.senseId === learned.senseId));
      assert.equal(reopened.resolveSense(answer.senseId, receipt.release).state, active === 'v1' ? 'base' : 'unavailable');
      assert.deepEqual(readFileSync(reopened.path), bytes);
    } finally { release.close(); }
  }
});

test('the compact v1 release preserves saved and queued lookups from the original v1 manifest', { skip: skipWithoutV1 }, async t => {
  const dir = mkdtempSync(join(tmpdir(), 'journal-original-v1-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const db = join(dir, 'example.sqlite');
  const release = openLanguageRelease('v1');
  t.after(() => release.close());
  const original = { id: 'v1', digest: '0e4b6533875eac1144d968e7010efd431cf7e6836e9aa3ca63b9014caff49d74' };
  assert.notEqual(release.identity.digest, original.digest);
  const form = '回答';
  const [sense] = release.generated!.sensesFor(form);
  assert.ok(sense);
  const saved: GrowthReceipt = { decisionId: 'saved-v1', senseId: sense.senseId, outcome: 'linked',
    release: original, reason: 'Lookup selected the stored sense.', judgedAt: '2026-12-01T00:00:00.000Z',
    flagged: false, model: null, promptHash: null };
  const path = db + '.catalog.json';
  const before = JSON.stringify({ version: 1, entries: [], receipts: [saved] });
  writeFileSync(path, before);
  const catalog = openReaderCatalog(db, release);
  assert.deepEqual(catalog.receipt(saved.decisionId), saved);
  assert.deepEqual(catalog.resolveSense(sense.senseId, saved.release),
    { senseId: sense.senseId, state: 'base', label: sense.label, successors: [] });
  assert.equal(readFileSync(path, 'utf8'), before);

  const queued = await processReaderDecision(catalog, {
    id: 'queued-v1', feedback: null, input: { kind: 'selection', text: form, start: 0, end: form.length },
    result: { route: 'catalog', start: 0, end: form.length,
      answer: { span: form, pinyin: sense.pinyin, gloss: sense.label },
      evidence: { release: original, selectedSenseId: sense.senseId, calls: [{ stage: 'decision' }] },
    },
  }, { judge: async () => assert.fail('Rejudged a recorded v1 catalog selection') });
  assert.equal(queued?.senseId, sense.senseId);
  assert.deepEqual(queued.release, original);
  const rolledBack = openReaderCatalog(db);
  assert.equal(rolledBack.resolveSense(sense.senseId, original).state, 'unavailable');
  assert.deepEqual(rolledBack.receipts(), [saved, queued]);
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
  }], receipts: [legacyReceipt('one', 'return', 'linked'), legacyReceipt('two', 'learned-legacy', 'added'),
    legacyReceipt('newsstand', 'stand', 'linked')] };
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
  assert.equal(upgraded.receipt('newsstand')?.senseId, 'stand');
  assert.deepEqual(upgraded.resolveSense('stand'), { senseId: 'stand', state: 'retire', successors: [], label: null });
  assert.equal(upgraded.resolveSense('return').state, 'replace');
  assert.equal(upgraded.resolveSense('still').state, 'merge');
  assert.deepEqual(upgraded.snapshot().sensesFor('回答').map(s => s.senseId), ['fixture-reply', 'fixture-respond']);
  assert.equal(upgraded.receipt('one')?.senseId, 'return');
  assert.deepEqual(upgraded.snapshot().sensesFor('学会').map(s => s.senseId), [added.senseId]);
  assert.equal(upgraded.search('还', 6).flatMap(e => e.senses).find(s => s.senseId === 'learned-legacy')?.source, 'learned');
});

test('an unavailable selection from a sibling manifest stays linked to its original release', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'journal-sibling-release-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const assets = join(dir, 'assets');
  const alternateAssets = join(dir, 'alternate-assets');
  writeReleaseFixture(assets);
  writeReleaseFixture(alternateAssets, { extraWords: 1 });
  const active = openLanguageRelease('v1', assets);
  const alternate = openLanguageRelease('v1', alternateAssets);
  t.after(() => { active.close(); alternate.close(); });
  assert.equal(active.identity.id, alternate.identity.id);
  assert.notEqual(active.identity.digest, alternate.identity.digest);
  const form = '测试0';
  const [sense] = alternate.generated!.sensesFor(form);
  assert.ok(sense);
  const catalog = openReaderCatalog(join(dir, 'example.sqlite'), active);
  const receipt = await processReaderDecision(catalog, {
    id: 'sibling-selection', feedback: null, input: { kind: 'selection', text: form, start: 0, end: form.length },
    result: { route: 'catalog', start: 0, end: form.length,
      answer: { span: form, pinyin: sense.pinyin, gloss: sense.label },
      evidence: { release: alternate.identity, selectedSenseId: sense.senseId },
    },
  }, { judge: async () => assert.fail('Rejudged a recorded sibling catalog selection') });
  assert.equal(receipt?.senseId, sense.senseId);
  assert.deepEqual(receipt.release, alternate.identity);
  assert.equal(catalog.resolveSense(sense.senseId, receipt.release).state, 'unavailable');
});
