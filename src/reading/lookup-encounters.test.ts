import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test, { type TestContext } from 'node:test';
import { describeLookupSources, distinctLookupSources, lookupEncounters, readingEvidence } from './lookup-encounters.ts';
import { lookupCandidates, lookupOutcomes, type LookupReview } from '../intake/lookup-admission.ts';
import { readCheckCandidates } from '../practice/read-checks.ts';
import { readerLedger, type Decision } from './reader-ledger.ts';
import type { TextLookupSource } from './reader-lookup-input.ts';
import { createRecordTables } from '../storage/record.ts';

function setup(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'lookup-encounters-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const path = join(root, 'journal.sqlite');
  return { path, ledger: readerLedger(path) };
}

function lookup(documentId: string, text: string, form: string, senseId: string | null, day = 1): Decision {
  const start = text.lastIndexOf(form);
  assert.ok(start >= 0);
  return {
    documentId, blockId: 'paragraph', endBlockId: 'paragraph', sourceEnd: start + 1,
    input: { kind: 'tap', text, start, end: start + 1 },
    startedAt: `2026-12-0${day}T11:00:00.000Z`,
    result: { route: senseId ? 'catalog' : 'context', start, end: start + form.length,
      answer: { span: form, gloss: senseId ?? 'context gloss', pinyin: 'pīnyīn' }, evidence: { selectedSenseId: senseId } },
  };
}

test('distinct gestures count even at the same offset; accepted senses and unidentified occurrences stay separate', t => {
  const { path, ledger } = setup(t);
  assert.deepEqual(lookupEncounters(path), []);
  assert.ok(!existsSync(ledger.directory));
  ledger.record(lookup('first', '先还钱。', '还', 'return', 1)); // Older ledger entries have no trigger.
  ledger.record(lookup('first', '先还钱。', '还', 'return', 2));
  ledger.record(lookup('second', '🙂还不错。她说：“借的伞要还！”然后走了。', '还', 'return', 4));
  ledger.record(lookup('first', '还在下雨。', '还', 'still', 2));
  ledger.record(lookup('second', '还有吗？', '还', null, 3));
  const snapshot = () => readdirSync(ledger.directory).sort().map(name => [name, readFileSync(join(ledger.directory, name), 'utf8')]);
  const before = snapshot();
  const result = lookupEncounters(path);
  assert.equal(result.length, 3);
  assert.deepEqual(result.find(e => e.acceptedSenseId === 'return'), {
    form: '还', acceptedSenseId: 'return', count: 3, readingCount: 2,
    firstAt: '2026-12-01T11:00:00.000Z', lastAt: '2026-12-04T11:00:00.000Z',
    documentId: 'second', sentence: '她说：“借的伞要还！”', pinyin: 'pīnyīn', gloss: 'return',
  });
  assert.equal(result.find(e => e.acceptedSenseId === 'still')?.count, 1);
  assert.equal(result.find(e => e.acceptedSenseId === null)?.count, 1);
  assert.deepEqual(lookupEncounters(path), result);
  assert.deepEqual(snapshot(), before);
});

test('a repeated spelling keeps the tapped occurrence without invalidating its earlier admission', t => {
  const { path, ledger } = setup(t);
  ledger.record(lookup('first', '这家店行不行？', '行', 'okay', 1));
  const sentence = '🙂这行能行吗？';
  ledger.record(lookup('second', '先看看。  ' + sentence, '行', 'okay', 2));
  const [encounter] = lookupEncounters(path);
  assert.equal(encounter.sentence, sentence);
  assert.equal(encounter.contextStart, sentence.lastIndexOf('行'));

  const { contextStart: _oldFieldMissing, ...previous } = encounter;
  const decision = { form: '行', admit: true, reason: 'A recurring use.' };
  const review: LookupReview = { encounter: previous, source: 'demo', body: { decisions: [decision] }, at: encounter.lastAt };
  assert.deepEqual(lookupCandidates([encounter], [review], 'demo'), []);
  assert.deepEqual(lookupOutcomes([encounter], [review]), [{ encounter, decision }]);
  assert.deepEqual(lookupOutcomes([{ ...encounter, gloss: 'changed sense' }], [review]), []);
});

test('a bare practice lookup can reuse an earlier reading sentence for recognition while admission sees the latest tap', t => {
  const { path, ledger } = setup(t);
  const evidence = readingEvidence(path);
  const sentence = '这行到底行不行？';
  ledger.record(lookup('article', sentence, '行', 'okay', 1));
  assert.equal(evidence('read')[0].sentence, sentence);
  const { input, startedAt, result } = lookup('', '行', '行', 'okay', 2);
  ledger.record({ source: { kind: 'practice', cardId: 'card', part: 'prompt' }, input, startedAt, result });
  const [read] = evidence('read');
  assert.deepEqual([read.sentence, read.contextStart, read.lastAt, read.readingCount, read.practiceCardCount],
    [sentence, sentence.lastIndexOf('行'), startedAt, 1, 1]);
  const [admission] = evidence();
  assert.equal(admission.sentence, '行');
  assert.deepEqual([admission], lookupEncounters(path));

  for (const [text, gloss, day] of [['她在这行工作。', 'profession', 3], ['行', 'okay', 4]] as const) {
    const entry = lookup('doc-' + day, text, '行', null, day);
    entry.result.answer!.gloss = gloss;
    ledger.record(entry);
  }
  const unknown = evidence('read').filter(e => !e.acceptedSenseId);
  assert.deepEqual(unknown.map(e => [e.sentence, e.readingCount]), [['她在这行工作。', 1], ['行', 1]]);
  assert.equal(evidence().find(e => !e.acceptedSenseId)?.readingCount, 2);
});

test('a contextual recheck can replace the answer to its tap, while wrong or missing answers contribute nothing', t => {
  const { path, ledger } = setup(t);
  const quick = lookup('essay', '我还想说。', '还', 'still');
  const quickId = ledger.record(quick);
  const recheck = { ...quick, trigger: 'check_in_context' as const, previousDecisionId: quickId, result: {
    ...quick.result, route: 'context', end: quick.result.end + 1,
    answer: { span: '还想', pinyin: 'hái xiǎng', gloss: 'still want to' }, evidence: { selectedSenseId: null },
  } };
  const checkedId = ledger.record(recheck);
  ledger.record({ ...recheck, previousDecisionId: checkedId, result: { ...recheck.result, answer: null } });
  ledger.flag(ledger.record(lookup('other', '我还想说。', '还想', null, 2)));
  ledger.record({ ...quick, result: { ...quick.result, answer: null } });
  assert.deepEqual(lookupEncounters(path).map(e => [e.form, e.count, e.acceptedSenseId, e.sentence]),
    [['还想', 1, null, '我还想说。']]);

  ledger.flag(checkedId);
  assert.deepEqual(lookupEncounters(path).map(e => [e.form, e.count, e.acceptedSenseId]), [['还', 1, 'still']]);
});

test('parts of a card share one source, and a reading with the same ID is a different source', t => {
  const { path, ledger } = setup(t);
  ledger.record(lookup('shared-id', '借的钱要还。', '还', 'return'));
  function cardLookup(cardId: string, part: string, sentence: string, day: number, sense = 'return') {
    const { input, result, startedAt } = lookup('', sentence, '还', sense, day);
    return ledger.record({ source: { kind: 'practice', cardId, part }, input, result, startedAt });
  }
  cardLookup('shared-id', 'prompt', '车要还。', 2);
  cardLookup('shared-id', 'feedback', '记得还书。', 3);
  cardLookup('second-card', 'prompt', '她借了伞。明天就还。', 4);
  cardLookup('second-card', 'prompt', '还没下雨。', 5, 'still');
  const [returned, still] = lookupEncounters(path);
  assert.deepEqual(returned, {
    form: '还', acceptedSenseId: 'return', count: 4, readingCount: 1, practiceCardCount: 2,
    firstAt: '2026-12-01T11:00:00.000Z', lastAt: '2026-12-04T11:00:00.000Z',
    source: { kind: 'practice', cardId: 'second-card', part: 'prompt' }, sentence: '明天就还。', pinyin: 'pīnyīn', gloss: 'return',
  });
  assert.deepEqual([still.count, still.readingCount, still.practiceCardCount], [1, 0, 1]);
});

test('each message is a distinct source across conversations and Tutor, even when IDs overlap', t => {
  const { path, ledger } = setup(t);
  const messageId = 'shared-id';
  const chat = { kind: 'chat', threadId: 'first', messageId } as const;
  const tutor = { kind: 'tutor', messageId } as const;
  function record(source: TextLookupSource, text: string, day: number) {
    const { input, startedAt, result } = lookup('', text, '还', 'return', day);
    return ledger.record({ source, input, startedAt, result });
  }
  ledger.record(lookup(messageId, '借的钱要还。', '还', 'return'));
  record({ kind: 'practice', cardId: messageId, part: 'prompt' }, '车要还。', 2);
  record(chat, '记得还书。', 3);
  record(chat, '记得还书。', 4);
  record({ ...chat, messageId: 'another-turn' }, '这本也要还。', 5);
  record({ ...chat, threadId: 'second' }, '明天就还。', 6);
  const latest = record(tutor, '她借了伞。有空再还。', 7);
  const [encounter] = lookupEncounters(path);
  assert.deepEqual(encounter, {
    form: '还', acceptedSenseId: 'return', count: 7, readingCount: 1, practiceCardCount: 1, messageCount: 4,
    firstAt: '2026-12-01T11:00:00.000Z', lastAt: '2026-12-07T11:00:00.000Z',
    source: tutor, sentence: '有空再还。', pinyin: 'pīnyīn', gloss: 'return',
  });
  assert.equal(distinctLookupSources(encounter), 6);
  assert.equal(describeLookupSources(encounter), 'one reading, one practice card, and 4 messages');
  assert.equal(describeLookupSources({ readingCount: 0, messageCount: 1 }), 'one message');
  const evidence = readingEvidence(path);
  assert.deepEqual(evidence('read'), [encounter]);

  ledger.flag(latest);
  const [afterFlag] = evidence('read');
  assert.equal(afterFlag.messageCount, 3);
  assert.ok('source' in afterFlag);
  assert.deepEqual(afterFlag.source, { ...chat, threadId: 'second' });
});

for (const [surface, firstMessage] of [
  ['Talk', { kind: 'chat', threadId: 'thread', messageId: 'first' }],
  ['Tutor', { kind: 'tutor', messageId: 'first' }],
] as const) {
  test(`two message lookups in one ${surface} conversation qualify for a read check`, t => {
    const { path, ledger } = setup(t);
    const db = new DatabaseSync(':memory:');
    t.after(() => db.close());
    createRecordTables(db);
    const evidence = readingEvidence(path);
    const candidates = () => readCheckCandidates(db, evidence('read'), new Date('2026-12-03T12:00:00.000Z'),
      'America/New_York', () => undefined);
    function record(source: TextLookupSource, text: string, day: number) {
      const { input, startedAt, result } = lookup('', text, '还', 'return', day);
      ledger.record({ source, input, startedAt, result });
    }

    record(firstMessage, '记得还书。', 1);
    assert.deepEqual(candidates(), []);
    record(firstMessage, '记得还书。', 2);
    assert.deepEqual(candidates(), []);
    record({ ...firstMessage, messageId: 'second' }, '这本也要还。', 3);
    assert.deepEqual(candidates(), [{ form: '还', meaning: 'return', pinyin: 'pīnyīn', context: '这本也要还。' }]);
  });
}
