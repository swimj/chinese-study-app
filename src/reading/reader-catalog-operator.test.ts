import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { openReaderCatalog } from './reader-catalog.ts';
import { dictionaryPage, dictionaryReport } from './reader-catalog-report.ts';
import { openLanguageRelease } from './reader-language-release.ts';
import { readerLedger } from './reader-ledger.ts';
import { writeReleaseFixture } from '../../test/reader-release-fixture.ts';

test('operator views bound the generated catalog and retain the recorded senses through a release change', t => {
  const dir = mkdtempSync(join(tmpdir(), 'journal-operator-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const assets = join(dir, 'assets');
  writeReleaseFixture(assets, { extraWords: 70 });
  const v1 = openLanguageRelease('v1', assets);
  t.after(() => v1.close());
  const db = join(dir, 'journal.sqlite');
  const catalog = openReaderCatalog(db, v1);
  const answer = { span: '回答', pinyin: 'huídá', gloss: 'answer a question' };
  const id = readerLedger(db).record({
    documentId: 'story', blockId: 'p', endBlockId: 'p', sourceEnd: 2,
    input: { kind: 'selection', text: '回答', start: 0, end: 2 }, startedAt: new Date().toISOString(),
    result: { route: 'catalog', start: 0, end: 2, answer, evidence: { release: v1.identity,
      selectedSenseId: 'fixture-answer', candidates: [{ senseId: 'fixture-answer', label: answer.gloss }] } },
  });
  catalog.commit({ id, form: answer.span, choice: { kind: 'link', senseId: 'fixture-answer', reason: 'decision' },
    instantMatch: false, expectedHash: catalog.snapshot().hash, flagged: () => false, model: null, promptHash: null });
  catalog.commit({ id: 'second-lookup', form: answer.span,
    choice: { kind: 'add', pinyin: answer.pinyin, label: 'journal-only answer', notes: [], reason: 'contextual lookup' },
    instantMatch: false, expectedHash: catalog.snapshot().hash, flagged: () => false, model: null, promptHash: null });

  const index = dictionaryPage(db, new URLSearchParams(), catalog);
  assert.match(index, /Active release <strong>v1<\/strong>/);
  assert.match(index, /Showing the first 50 matches/);
  assert.equal(JSON.parse(dictionaryReport(db, ['--json'], catalog)).length, 50);
  const entry = dictionaryPage(db, new URLSearchParams({ q: answer.span }), catalog);
  assert.match(entry, / · base\s+\[fixture-answer\]/);
  assert.match(entry, /journal-only answer · learned/);

  writeReleaseFixture(assets, { releaseId: 'v2', extraWords: 70 });
  const v2 = openLanguageRelease('v2', assets);
  t.after(() => v2.close());
  const current = openReaderCatalog(db, v2);
  const [row] = JSON.parse(dictionaryReport(db, ['--changes', '--json', id], current));
  assert.deepEqual(row.release, v1.identity);
  assert.equal(row.linked.senseId, 'fixture-answer');
  assert.equal(row.receipt.senseId, row.linked.senseId);
  for (const reference of [row.linked, row.selected, ...row.candidates]) {
    assert.equal(reference.state, 'split');
    assert.deepEqual(reference.successors.toSorted(), ['fixture-reply', 'fixture-respond']);
  }
  const changes = dictionaryPage(db, new URLSearchParams({ view: 'changes', q: id }), current);
  assert.match(changes, /Active release <strong>v2<\/strong>/);
  assert.ok(changes.includes('Lookup release  v1 · ' + v1.identity.digest));
  assert.match(changes, /Offered  answer a question · fixture-answer \(split → /);
  assert.match(changes, /Receipt  fixture-answer \(split → /);
});
