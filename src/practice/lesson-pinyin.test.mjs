import assert from 'node:assert/strict';
import test from 'node:test';
import { lessonPinyin } from '../../public/lesson-pinyin.js';

function words(text, pinyin) {
  return lessonPinyin(text, pinyin)?.map(({ start, end, reading }) => [text.slice(start, end), reading]);
}

test('saved spaces group syllables, and punctuation anchors each clause', () => {
  assert.deepEqual(words('每条反馈都有人跟进，才能形成闭环。', 'Měi tiáo fǎnkuì dōu yǒu rén gēnjìn, cái néng xíngchéng bìhuán.'), [
    ['每', 'Měi'], ['条', 'tiáo'], ['反馈', 'fǎnkuì'], ['都', 'dōu'], ['有', 'yǒu'], ['人', 'rén'],
    ['跟进', 'gēnjìn'], ['才', 'cái'], ['能', 'néng'], ['形成', 'xíngchéng'], ['闭环', 'bìhuán'],
  ]);
  assert.deepEqual(words('“好！”他说。', '“Hǎo!” Tā shuō.'), [['好', 'Hǎo'], ['他', 'Tā'], ['说', 'shuō']]);
  assert.equal(lessonPinyin('我，你好。', 'Wǒ nǐ, hǎo.'), null);
});

test('erhua, apostrophes and non-BMP Han keep their original spelling and offsets', () => {
  assert.deepEqual(words('去西安玩儿。', "Qù Xī'ān wánr."), [['去', 'Qù'], ['西安', "Xī'ān"], ['玩儿', 'wánr']]);
  assert.deepEqual(words('女儿', 'nǚ’ér'), [['女儿', 'nǚ’ér']]);
  assert.deepEqual(lessonPinyin('𠮷利', 'Jí lì'), [{ start: 0, end: 2, reading: 'Jí' }, { start: 2, end: 3, reading: 'lì' }]);
});

test('only literal digits and Latin tokens align', () => {
  assert.deepEqual(words('看AI第3课', 'Kàn AI dì 3 kè'), [['看', 'Kàn'], ['AI', 'AI'], ['第', 'dì'], ['3', '3'], ['课', 'kè']]);
  assert.equal(lessonPinyin('第3课', 'Dì sān kè'), null);
  assert.equal(lessonPinyin('看AI', 'Kàn'), null);
});

test('missing, extra, unknown or ambiguous syllables reject the entire reading', () => {
  assert.equal(lessonPinyin('你好', 'Nǐ'), null);
  assert.equal(lessonPinyin('你', 'Nǐ hǎo'), null);
  assert.equal(lessonPinyin('你好', 'Nǐ xyz'), null);
  assert.equal(lessonPinyin('我去长安', 'Wǒ qù changan'), null); // chang-an or chan-gan
  assert.equal(lessonPinyin('先西安', 'xian xian'), null); // either word could cover two characters
  assert.equal(lessonPinyin('……', '...'), null);
});
