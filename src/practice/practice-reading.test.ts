import assert from 'node:assert/strict';
import test from 'node:test';
import { catalogReading } from './practice-reading.ts';
import type { Dictionary } from './src/reading/reader-dictionary.ts';

function catalog(entries: Record<string, string[]>, lex = Object.keys(entries)) {
  const dictionary: Dictionary = {
    byForm: new Map(), maxLength: Math.max(1, ...lex.map(form => Array.from(form).length)),
    hasForm: form => lex.includes(form),
  };
  return (form: string) => catalogReading(form, key => (entries[key] ?? []).map(pinyin => ({ pinyin })), dictionary);
}

test('whole-form pronunciation takes precedence and multiple senses can agree', () => {
  const reading = catalog({ 行家: ['hángjia', 'hángjia'], 行: ['háng', 'xíng'], 家: ['jiā'] });
  assert.equal(reading('行家'), 'hángjia');
  assert.equal(reading('行'), undefined);
  assert.equal(reading('担心'), undefined);
});

test('phrase pronunciation requires a catalog reading for every agreed segment', () => {
  const reading = catalog({ 早点: ['zǎodiǎn'], 回家: ['huíjiā'], 行: ['háng', 'xíng'] }, ['早点', '回家', '行', '出发']);
  assert.equal(reading('早点回家'), 'zǎodiǎn huíjiā');
  assert.equal(reading('早点，回家。'), 'zǎodiǎn， huíjiā。');
  assert.equal(reading('早点出发'), undefined);
  assert.equal(reading('早点行'), undefined);
  assert.equal(reading('早点A'), undefined);
  assert.equal(reading('English'), undefined);
});

test('competing phrase boundaries and competing whole-form readings suppress the cue', () => {
  const reading = catalog({ 研究: ['yánjiū'], 研究生: ['yánjiūshēng'], 生命: ['shēngmìng'], 命: ['mìng'] });
  assert.equal(reading('研究生命'), undefined);
  assert.equal(catalog({ 朝阳: ['cháoyáng', 'zhāoyáng'], 朝: ['cháo'], 阳: ['yáng'] })('朝阳'), undefined);
});
