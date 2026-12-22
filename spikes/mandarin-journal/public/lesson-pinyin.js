import { isPinyinSyllable } from '../../../src/lib/pinyin-syllable.js';

// Each reachable source offset holds its unique match, or null if two
// paths got there. No later syllable can disambiguate paths that converged.
function record(paths, offset, match) {
  paths.set(offset, paths.has(offset) ? null : match);
}

function wordEnds(text, start, word) {
  const literal = text.slice(start).match(/^[a-zA-Z0-9]+/)?.[0];
  if (literal) return new Map(literal === word ? [[start + literal.length, true]] : []);

  // Track both positions because one word can have several possible lengths.
  // An apostrophe forces a syllable boundary without ending the saved word.
  const letters = word.normalize('NFC');
  const paths = Array.from({ length: letters.length + 1 }, () => new Map());
  paths[0].set(start, true);
  for (let i = 0; i < letters.length; i++) {
    for (const [offset, unique] of paths[i]) {
      const han = text.slice(offset).match(/^\p{Script=Han}/u)?.[0];
      if (!han) continue;
      const next = offset + han.length;
      function advance(end, position) {
        if (letters[end] === "'" || letters[end] === '’') end++;
        record(paths[end], position, unique);
      }
      for (let j = i + 1; j <= Math.min(i + 6, letters.length); j++) {
        if (!isPinyinSyllable(letters.slice(i, j))) continue;
        advance(j, next);
        // A following r may start the next syllable or stand for 儿.
        if (letters[j]?.toLowerCase() === 'r' && text[next] === '儿') advance(j + 1, next + 1);
      }
    }
  }
  return paths.at(-1);
}

const punctuation = /^[\s\p{P}]+/u;
const tokens = /[\p{Script=Latin}\p{M}]+(?:['’][\p{Script=Latin}\p{M}]+)*|\d+|[\p{P}\s]+/gu;

// Match the complete reading before emitting any labels. Offsets everywhere
// are UTF-16 indices into the unchanged source, including its punctuation.
export function lessonPinyin(text, reading) {
  const parts = reading.match(tokens);
  if (!parts || parts.join('') !== reading || parts.every(token => punctuation.test(token))) return null;
  let paths = new Map([[0, []]]);
  let afterPunctuation = false;
  for (const token of parts) {
    if (punctuation.test(token)) {
      afterPunctuation = Boolean(token.trim());
      continue;
    }
    const next = new Map();
    for (const [offset, prefix] of paths) {
      const gap = text.slice(offset).match(punctuation)?.[0] ?? '';
      if (afterPunctuation && !gap.trim()) continue;
      const start = offset + gap.length;
      for (const [end, unique] of wordEnds(text, start, token)) {
        const match = prefix && unique ? [...prefix, { start, end, reading: token }] : null;
        record(next, end, match);
      }
    }
    paths = next;
    afterPunctuation = false;
    if (!paths.size) return null;
  }
  const end = text.replace(/[\s\p{P}]+$/u, '').length;
  return paths.get(end) ?? null;
}
