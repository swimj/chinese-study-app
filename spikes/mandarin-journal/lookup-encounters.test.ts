import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { lookupEncounters } from './lookup-encounters.ts';
import { readerLedger, type Decision } from './reader-ledger.ts';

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
