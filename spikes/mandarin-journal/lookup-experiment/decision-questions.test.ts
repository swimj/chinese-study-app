import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { decisionCases } from './decision-cases.ts';
import { decisionQuestion, senseQuestion, type DecisionPresentation } from './decision-questions.ts';

const card = { pinyin: 'hái', label: 'still' };
const candidate = 'hái — still';

function render(text: string, focus: string, window: DecisionPresentation['window'],
    format: DecisionPresentation['format'] = 'fields', start = text.indexOf(focus)) {
  assert.equal(text.slice(start, start + focus.length), focus);
  return senseQuestion({ text, start, end: start + focus.length }, [card], { window, format });
}

test('default prompts retain the unit, singleton and menu SHA-256 hashes from 7a12a2a6', () => {
  const single = decisionCases.find(c => c.candidates.length === 1)!;
  const menu = decisionCases.find(c => c.candidates.length > 1)!;
  const hash = (s: string) => createHash('sha256').update(s).digest('hex');
  assert.equal(hash(decisionQuestion(single, 'unit').question), '9b8ed95b54e3373531f1c590b052a7df8f28fab986cbed52eef235d0909697f0');
  assert.equal(hash(decisionQuestion(single, 'sense').question), '304bd722c4f6968037b618876bbf40b58e2c56399e28400b1783f7c78aeedeb4');
  assert.equal(hash(decisionQuestion(menu, 'sense').question), '9c77752d4036c2d4a50e72f32b5a7d745a5f001e080151eaca79abf268cbc6f8');
  const occurrence = { text: '前。还没到。后。', start: 2, end: 3 };
  assert.deepEqual(senseQuestion(occurrence, [card]).state, { before: '前。', focus: '还', after: '没到。后。', candidate });
  assert.deepEqual(senseQuestion(occurrence, [card], { window: 'sentence' }).state,
    { before: '', focus: '还', after: '没到。', candidate });
  assert.deepEqual(senseQuestion(occurrence, [card], { format: 'named' }).state,
    { passage: occurrence.text, word: '还', candidate });
});

test('a sentence keeps final punctuation and closing quotes with the preceding words', () => {
  const text = '开场.他说：“𠮷来了吗?!”她走了。';
  assert.deepEqual(render(text, '吗', 'sentence').state, { before: '他说：“𠮷来了', focus: '吗', after: '?!”', candidate });
  assert.deepEqual(render(text, '她', 'sentence').state, { before: '', focus: '她', after: '走了。', candidate });
});

test('a clause can begin or end at each Mandarin and Western clause separator', () => {
  for (const separator of ['，', '；', '：', '、', ',', ';', ':']) {
    const text = '别急。稍等' + separator + '我还' + separator + '没到。';
    assert.deepEqual(render(text, '还', 'clause').state, { before: '我', focus: '还', after: separator, candidate });
  }
});

test('crossing a split widens to the first containing window and retains the entire focus', () => {
  const text = '前。甲，乙。丙。后。';
  const clause = render(text, '甲，乙', 'clause');
  assert.equal(clause.effectiveWindow, 'sentence');
  assert.deepEqual(clause.passage, { before: '', focus: '甲，乙', after: '。' });
  for (const window of ['clause', 'sentence'] as const) {
    const sentence = render(text, '乙。丙', window);
    assert.equal(sentence.effectiveWindow, 'paragraph');
    assert.deepEqual(sentence.passage, { before: '前。甲，', focus: '乙。丙', after: '。后。' });
  }
});

test('named focus falls back to fields for repeated or overlapping occurrences in the chosen window', () => {
  const text = '我钱还没还。你还去吗？';
  for (const start of [2, 4]) {
    const named = render(text, '还', 'sentence', 'named', start);
    assert.equal(named.effectiveFormat, 'fields');
    assert.deepEqual(named, render(text, '还', 'sentence', 'fields', start));
  }
  const unique = render(text, '还', 'sentence', 'named', text.lastIndexOf('还'));
  assert.equal(unique.effectiveFormat, 'named');
  assert.deepEqual(unique.state, { passage: '你还去吗？', word: '还', candidate });
  assert.equal(render('哈哈哈', '哈哈', 'paragraph', 'named').effectiveFormat, 'fields');
});

test('inline marks just the selected occurrence and keeps the original passage for tracing', () => {
  const text = '前。你还没还。后。';
  const inline = render(text, '还', 'sentence', 'inline', text.lastIndexOf('还'));
  assert.deepEqual(inline.state, { passage: '你还没**还**。', candidate });
  assert.deepEqual(inline.passage, { before: '你还没', focus: '还', after: '。' });
});
