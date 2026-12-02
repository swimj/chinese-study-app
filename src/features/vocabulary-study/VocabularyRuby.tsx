import type { ReactNode } from 'react';
import { alignVocabularyPinyin } from '../../lib/align-vocabulary-pinyin';

export { alignVocabularyPinyin };

export function VocabularyCharacterRuby({ text, pinyin, target = false, readingVisible = true }: { text: string; pinyin: string; target?: boolean; readingVisible?: boolean }) {
  const characters = [...text];
  const aligned = characters.every((character) => /\p{Script=Han}/u.test(character)) ? alignVocabularyPinyin(pinyin, characters.length) : null;
  return aligned ? <span className={target ? 'vocab-ruby-target' : undefined}>{characters.map((character, index) => <ruby className="vocab-character-ruby" key={index}>{character}{readingVisible && <><rp>(</rp><rt lang="zh-Latn">{aligned[index]}</rt><rp>)</rp></>}</ruby>)}</span>
    : <ruby className={`vocab-character-ruby${target ? ' vocab-ruby-target' : ''}`}>{text}{readingVisible && <><rp>(</rp><rt lang="zh-Latn">{pinyin}</rt><rp>)</rp></>}</ruby>;
}

export function vocabularySentenceRuby(sentence: string, pinyin: string | null, target: string, targetPinyin: string): ReactNode | null {
  if (!pinyin || !target || !sentence.includes(target)) return null;
  const chars = [...sentence];
  if (chars.some((character) => !/[\p{Script=Han}\p{P}\p{Z}\s]/u.test(character))) return null;
  const aligned = alignVocabularyPinyin(pinyin, chars.filter((character) => /\p{Script=Han}/u.test(character)).length);
  const targetReadings = alignVocabularyPinyin(targetPinyin, [...target].length);
  if (!aligned || !targetReadings) return null;
  const targetFlags = chars.map(() => false);
  for (let offset = sentence.indexOf(target); offset >= 0; offset = sentence.indexOf(target, offset + target.length)) {
    const start = [...sentence.slice(0, offset)].length;
    for (let index = 0; index < [...target].length; index++) targetFlags[start + index] = true;
  }
  let spoken = 0, targetIndex = 0;
  for (let index = 0; index < chars.length; index++) {
    if (!/\p{Script=Han}/u.test(chars[index]!)) continue;
    if (targetFlags[index] && aligned[spoken]!.toLowerCase() !== targetReadings[targetIndex++ % targetReadings.length]!.toLowerCase()) return null;
    spoken++;
  }
  spoken = 0;
  return chars.map((character, index) => /\p{Script=Han}/u.test(character) ? <ruby key={index} tabIndex={targetFlags[index] ? undefined : 0}
    className={`vocab-character-ruby ${targetFlags[index] ? 'vocab-ruby-target' : 'vocab-ruby-on-demand'}`}>{character}<rp>(</rp><rt lang="zh-Latn">{aligned[spoken++]}</rt><rp>)</rp></ruby> : character);
}
