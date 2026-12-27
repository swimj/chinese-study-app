import assert from 'node:assert/strict';
import { test } from 'node:test';
import { alignVocabularyPinyin } from './align-vocabulary-pinyin.ts';

test('tone-marked concatenated and separated pinyin align to exact characters', () => {
  assert.deepEqual(alignVocabularyPinyin('téngjiāo', 2), ['téng', 'jiāo']);
  assert.deepEqual(alignVocabularyPinyin('Téng jiāo', 2), ['Téng', 'jiāo']);
  assert.deepEqual(alignVocabularyPinyin('xīān', 2), ['xī', 'ān']);
  assert.equal(alignVocabularyPinyin('xian', 1)?.[0], 'xian');
  assert.equal(alignVocabularyPinyin('xian', 3), null);
  assert.equal(alignVocabularyPinyin('chang an', 1), null);
  assert.equal(alignVocabularyPinyin('ABC 123', 2), null);
});
test('authored double quotation marks delimit pinyin tokens', () => {
  for (const pinyin of ['Wǒ shuō “nǐ hǎo.”', 'Wǒ shuō "nǐ hǎo."']) {
    assert.deepEqual(alignVocabularyPinyin(pinyin, 4), ['Wǒ', 'shuō', 'nǐ', 'hǎo']);
  }
  assert.equal(alignVocabularyPinyin('Wǒ shuō “nǐ hǎo! 😊”', 4), null);
});

test('character count must identify a unique split', () => {
  assert.deepEqual(alignVocabularyPinyin('xian', 2), ['xi', 'an']);
  assert.equal(alignVocabularyPinyin('changan', 2), null);
});
