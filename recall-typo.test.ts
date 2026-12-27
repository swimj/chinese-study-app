import assert from 'node:assert/strict';
import { test } from 'node:test';
import { likelyRecallTypo, type RecallLexicon } from './recall-typo.ts';

function dictionary(entries: Record<string, string[]>, checkNonWord = true): RecallLexicon {
  return {
    maxLength: Math.max(0, ...Object.keys(entries).map(word => [...word].length)),
    hasForm: word => Object.hasOwn(entries, word),
    readingsFor: word => entries[word] ?? [],
    checkNonWord,
  };
}

test('an exact answer or accepted form always passes straight to grading, even outside the lexicon', () => {
  const lex = dictionary({});
  for (const answer of ['公共汽车', '公車']) assert.equal(likelyRecallTypo(answer, ['公共汽车', '公車'], lex), false);
});

test('matches toned and toneless homophones, including an accepted alternative and segmented input', () => {
  const lex = dictionary({
    世界: ['shìjiè'], 视界: ['shi4 jie4'], 室: ['shì'], 街: ['jiē'], 地球: ['dìqiú'],
    事情: ['shìqing'], 吃饭: ['chīfàn'],
  });
  assert.ok(likelyRecallTypo('视界', ['世界'], lex));
  assert.ok(likelyRecallTypo('室街', ['地球', '世界'], lex));
  assert.equal(likelyRecallTypo('事情', ['世界'], lex), false);
  assert.equal(likelyRecallTypo('吃饭', ['世界'], lex), false);
});

test('matches only whole syllables, keeping ü distinct from u and respecting apostrophes', () => {
  const lex = dictionary({ 绿: ['lǜ'], 律: ['lu:4'], 路: ['lù'], 长安: ["cháng'ān"], 蝉干: ['chan2 gan1'] });
  assert.ok(likelyRecallTypo('律', ['绿'], lex));
  assert.equal(likelyRecallTypo('路', ['绿'], lex), false);
  assert.equal(likelyRecallTypo('蝉干', ['长安'], lex), false);
});

test('checks up to two extra or missing Han characters at either end and keeps the middle intact', () => {
  const lex = dictionary({
    世界: ['shìjiè'], 视界: ['shìjiè'], 新: ['xīn'], 的: ['de'],
    今天: ['jīntiān'], 全新的: ['quán xīn de'], 视力界: ['shì lì jiè'], 新视界的: ['xīn shì jiè de'],
  });
  for (const longer of ['新视界', '视界的', '今天视界', '视界今天']) {
    assert.ok(likelyRecallTypo(longer, ['世界'], lex), longer + ' extra');
    assert.ok(likelyRecallTypo('世界', [longer], lex), longer + ' missing');
  }
  for (const longer of ['全新的视界', '视力界', '新视界的']) assert.equal(likelyRecallTypo(longer, ['世界'], lex), false);
});

test('edge matching uses readings inside whole words and can ignore an unreadable edge', () => {
  const lex = dictionary({ 银行家: ['yínhángjiā'], 航家: ['hángjiā'], 垫: [], 𠮷: ['jí'], 吉: ['jí'] });
  assert.ok(likelyRecallTypo('航家', ['银行家'], lex));
  assert.ok(likelyRecallTypo('𠮷垫垫', ['吉'], lex));
  assert.equal(likelyRecallTypo('𠮷垫垫垫', ['吉'], lex), false);
});

test('flags a non-word only when no segmentation covers all the Han characters', () => {
  const lex = dictionary({ 南京市: [], 南京: [], 市长: [], 苹果: [] });
  assert.equal(likelyRecallTypo('南京市长', ['苹果'], lex), false);
  assert.ok(likelyRecallTypo('南京市𰻞', ['苹果'], lex));
  for (const other of ['', 'hello', '南京a']) assert.equal(likelyRecallTypo(other, ['苹果'], lex), false);
});

test('seed excerpts can compare available readings without treating missing entries as non-words', () => {
  const seed = dictionary({ 形: ['xíng'], 行: ['háng', 'xíng'], 航: ['háng'], 罕: [] }, false);
  assert.ok(likelyRecallTypo('形', ['行'], seed));
  assert.ok(likelyRecallTypo('航', ['行'], seed, { form: '行', pinyin: 'hang2' }));
  assert.equal(likelyRecallTypo('形', ['行'], seed, { form: '行', pinyin: 'hang2' }), false);
  assert.equal(likelyRecallTypo('形', ['航'], seed, { form: '行', pinyin: 'xing2' }), false);
  assert.ok(likelyRecallTypo('形', ['型'], seed, { form: '型', pinyin: 'xíng' }));
  assert.equal(likelyRecallTypo('陌生词', ['形'], seed), false);
  assert.equal(likelyRecallTypo('罕', ['形'], seed), false);
});

test('matches polyphonic words across different boundaries using one coherent reading per word', () => {
  const lex = dictionary({
    甲乙: ['mā tā', 'bā dā'], 丙: ['bā'], 丁: ['dā'], 戊: ['tā'],
  });
  assert.ok(likelyRecallTypo('丙丁', ['甲乙'], lex));
  assert.equal(likelyRecallTypo('丙戊', ['甲乙'], lex), false);
});
