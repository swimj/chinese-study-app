import assert from 'node:assert/strict';
import test from 'node:test';
import { fixture, demo } from '../../test/curation.ts';
import { historyWords } from './history-words.ts';
import { readerLedger } from './reader-ledger.ts';
import { initialReading } from './reading.ts';
import type { State } from '../journal.ts';

test('History matches the saved occurrence and the last displayed answer at save time, including flags', t => {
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
  ledger.record({ ...lookup, source: tutor, result: { ...result, answer: { ...result.answer, gloss: 'bus stop' } } });
  ledger.record({ ...lookup, source: practice });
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
  assert.deepEqual(historyWords(state, path), {
    'saved:a': expected, 'saved:b': { ...expected, meaning: 'bus stop' }, 'saved:c': expected,
    'saved:other': {}, 'saved:second': {}, 'saved:before': {},
  });
  ledger.flag(flagged);
  assert.deepEqual(historyWords(state, path)['saved:a'], {});
});
