import assert from 'node:assert/strict';
import test from 'node:test';
import { fixture, demo } from '../../test/curation.ts';
import { skipWithoutV1, writeReleaseFixture } from '../../test/reader-release-fixture.ts';
import { openLanguageRelease } from './reader-language-release.ts';
import { openReaderCatalog } from './reader-catalog.ts';
import { processReaderDecision } from './reader-growth.ts';
import { historyWords } from './history-words.ts';
import { readerLedger } from './reader-ledger.ts';
import { initialReading } from './reading.ts';
import type { State } from '../journal.ts';

test('History matches the saved occurrence and the last displayed answer at save time, including flags', async t => {
  const { path } = fixture(t, demo);
  const ledger = readerLedger(path);
  const text = '车站外有车站。';
  const input = { text, kind: 'tap' as const, start: 1, end: 2 };
  const result = { route: 'context', start: 0, end: 2, evidence: {},
    answer: { span: '车站', pinyin: 'chēzhàn', gloss: 'station' } };
  const chat = { kind: 'chat' as const, threadId: 'trip', messageId: 'same' };
  const tutor = { kind: 'tutor' as const, messageId: 'same' };
  const practice = { kind: 'practice' as const, cardId: 'trip', part: 'prompt' };
  const lookup = { input, result, startedAt: new Date().toISOString() };
  const flagged = ledger.record({ ...lookup, source: chat });
  const other = ledger.record({ ...lookup, source: tutor, result: { ...result, answer: { ...result.answer, gloss: 'bus stop' } } });
  const passageOnly = ledger.record({ ...lookup, source: practice });
  const savedAt = new Date().toISOString();
  const place = { start: 0, end: 2, sentence: text };
  const item = { title: '车站', savedAt, source: text, detail: '', kind: 'Message' };
  const saved: State['saved'] = [
    { ...item, id: 'a', message: { ...place, source: chat, author: 'partner' } },
    { ...item, id: 'b', message: { ...place, source: tutor, author: 'tutor' } },
    { ...item, id: 'c', kind: 'Practice', practice: { ...place, ...practice, visitId: 'visit' } },
    { ...item, id: 'other', message: { ...place, source: { ...chat, threadId: 'other' }, author: 'partner' } },
    { ...item, id: 'second', message: { ...place, source: chat, author: 'partner', start: 4, end: 6 } },
    { ...item, id: 'before', savedAt: '2020-01-01T00:00:00Z', message: { ...place, source: chat, author: 'partner' } },
    { ...item, id: 'line', title: text, message: { ...place, source: chat, author: 'partner', end: text.length } },
  ];
  const state = { saved, annotationThreads: [], reading: initialReading() };
  const expected = { pinyin: 'chēzhàn', meaning: 'station' };
  const catalog = openReaderCatalog(path);
  const previews = () => historyWords(state, path, catalog.historyLookup);
  assert.deepEqual(previews(), {
    'saved:a': expected, 'saved:b': { ...expected, meaning: 'bus stop' }, 'saved:c': expected,
    'saved:other': {}, 'saved:second': {}, 'saved:before': {},
  });
  const original = ledger.get(flagged)!;
  const added = await processReaderDecision(catalog, original, { judge: async () => ({
    kind: 'add', label: 'bus or train station', pinyin: 'chē zhàn', notes: [], reason: 'Reusable.',
  }) });
  const senseId = added?.senseId;
  assert.ok(senseId);
  await processReaderDecision(catalog, ledger.get(other)!, { judge: async () => ({ kind: 'link', senseId, reason: 'Same sense.' }) });
  await processReaderDecision(catalog, ledger.get(passageOnly)!, { judge: async () => ({ kind: 'occurrence', reason: 'Only here.' }) });
  const learned = { pinyin: 'chē zhàn', meaning: 'bus or train station' };
  assert.deepEqual(previews(), {
    'saved:a': learned, 'saved:b': learned, 'saved:c': expected,
    'saved:other': {}, 'saved:second': {}, 'saved:before': {},
  });
  assert.deepEqual(ledger.get(flagged), original);
  ledger.flag(flagged);
  assert.deepEqual(previews()['saved:a'], {});
});

function popup(path: string, title: string, messageId: string, senseId: string) {
  const source = { kind: 'tutor' as const, messageId };
  const input = { kind: 'tap' as const, text: title + '好。', start: 0, end: 1 };
  const range = { start: 0, end: title.length };
  const answer = { span: title, pinyin: 'original reading', gloss: 'original gloss' };
  const decision = { source, input, startedAt: new Date().toISOString(),
    result: { ...range, answer, route: 'catalog', evidence: { selectedSenseId: senseId } } };
  const ledger = readerLedger(path);
  const id = ledger.record(decision);
  const row = ledger.get(id)!;
  const item: State['saved'][number] = { id: messageId, kind: 'Message', title, savedAt: row.completedAt,
    source: input.text, detail: '', message: { ...range, source, sentence: input.text, author: 'tutor' } };
  return { row, item, decision };
}

test('different senses of 行 keep their own current reading and meaning', { skip: skipWithoutV1 }, async t => {
  const { path } = fixture(t, demo);
  const release = openLanguageRelease('v1');
  t.after(() => release.close());
  const catalog = openReaderCatalog(path, release);
  const fine = popup(path, '行', 'fine', 'js-025869');
  const trade = popup(path, '行', 'trade', 'js-025866');
  for (const { row } of [fine, trade]) await processReaderDecision(catalog, row, { judge: null });
  const state = { saved: [fine.item, trade.item], annotationThreads: [], reading: initialReading() };
  assert.deepEqual(historyWords(state, path, catalog.historyLookup), {
    'saved:fine': { pinyin: 'xíng', meaning: 'to be fine, acceptable, or capable' },
    'saved:trade': { pinyin: 'háng', meaning: 'trade, profession, line of work' },
  });
});

test('a later context check replaces only the receipt, and only for the saved selection', async t => {
  const { path } = fixture(t, demo);
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-01T12:00:00Z') });
  const ledger = readerLedger(path);
  const catalog = openReaderCatalog(path);
  const { row, item, decision } = popup(path, '还', 'return', 'still');
  const state = { saved: [item], annotationThreads: [], reading: initialReading() };
  const preview = () => historyWords(state, path, catalog.historyLookup)['saved:return'];
  await processReaderDecision(catalog, row, { judge: null });
  const first = { pinyin: 'hái', meaning: 'still, continuing to be the case' };
  t.mock.timers.tick(1000);
  const check = { ...decision, previousDecisionId: row.id, trigger: 'check_in_context' as const,
    result: { ...decision.result, route: 'context', evidence: {}, answer: { span: '还', pinyin: 'huán', gloss: 'return' } } };
  const id = ledger.record(check);
  assert.deepEqual(preview(), first);
  await processReaderDecision(catalog, ledger.get(id)!, { judge: async () => ({ kind: 'link', senseId: 'return', reason: 'Correction.' }) });
  assert.deepEqual(preview(), { pinyin: 'huán', meaning: 'give something back' });
  ledger.flag(id);
  assert.deepEqual(preview(), first);
  const changed = ledger.record({ ...check, result: { ...check.result, end: 2, answer: { ...check.result.answer, span: '还好' } } });
  await processReaderDecision(catalog, ledger.get(changed)!, { judge: async () => ({
    kind: 'add', label: 'fortunately', pinyin: 'hái hǎo', notes: [], reason: 'Changed span.',
  }) });
  assert.deepEqual(preview(), { pinyin: 'original reading', meaning: 'original gloss' });
});

test('retired, replaced and split senses leave the saved answer intact', async t => {
  const { path } = fixture(t, demo);
  const assets = path + '-assets';
  writeReleaseFixture(assets);
  writeReleaseFixture(assets, { releaseId: 'v2' });
  const before = openLanguageRelease('v1', assets);
  const after = openLanguageRelease('v2', assets);
  t.after(() => { before.close(); after.close(); });
  const catalog = openReaderCatalog(path, before);
  const saved = [];
  for (const [title, senseId] of [['报刊亭', 'stand'], ['还', 'return'], ['回答', 'fixture-answer']]) {
    const { row, item } = popup(path, title, senseId, senseId);
    assert.equal((await processReaderDecision(catalog, row, { judge: null }))?.senseId, senseId);
    saved.push(item);
  }
  const state = { saved, annotationThreads: [], reading: initialReading() };
  const original = { pinyin: 'original reading', meaning: 'original gloss' };
  assert.deepEqual(historyWords(state, path, openReaderCatalog(path, after).historyLookup), {
    'saved:stand': original, 'saved:return': original, 'saved:fixture-answer': original,
  });
});
