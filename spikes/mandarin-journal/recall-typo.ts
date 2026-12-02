import { alignVocabularyPinyin, tonelessSyllable } from '../../src/lib/align-vocabulary-pinyin.ts';

export type RecallLexicon = {
  hasForm(form: string): boolean;
  maxLength: number;
  readingsFor(form: string): readonly string[];
  /** An excerpt cannot establish that an absent spelling is a non-word. */
  checkNonWord?: boolean;
};

const maxEdgeCharacters = 2;
const han = /^\p{Script=Han}+$/u;

// Choose the longest first word that permits a complete segmentation. Greedily
// consuming a known word can strand an unknown character at the other end.
function segment<T>(chars: string[], maxLength: number, lookup: (word: string) => T | undefined): T[] | undefined {
  if (chars.length <= maxLength) {
    const whole = lookup(chars.join(''));
    if (whole !== undefined) return [whole];
  }
  const next: ({ end: number; value: T } | undefined)[] = [];
  for (let start = chars.length - 1; start >= 0; start--) {
    for (let end = Math.min(chars.length, start + maxLength); end > start; end--) {
      if (end !== chars.length && !next[end]) continue;
      const value = lookup(chars.slice(start, end).join(''));
      if (value !== undefined) {
        next[start] = { end, value };
        break;
      }
    }
  }
  if (!next[0]) return;
  const words: T[] = [];
  for (let i = 0; i < chars.length; i = next[i]!.end) words.push(next[i]!.value);
  return words;
}

// Each reading is one syllable per Han character, including for joined catalog
// pinyin. A numbered tone ends a syllable. Preserve ü when removing tone marks.
type WordReadings = string[][];
function align(pinyin: string, count: number): string[] | undefined {
  const marked = pinyin.toLowerCase().replace(/u:|v/gu, 'ü').replace(/[0-5]/gu, ' ');
  return alignVocabularyPinyin(marked, count)?.map(tonelessSyllable);
}

function inRange(words: WordReadings[], start: number, end: number): WordReadings[] {
  const result = [];
  let offset = 0;
  for (const readings of words) {
    const length = readings[0].length;
    if (offset < end && offset + length > start) {
      result.push(readings.map(reading => reading.slice(Math.max(0, start - offset), end - offset)));
    }
    offset += length;
  }
  return result;
}

// Compare at word boundaries. Keep only the matching tails of a longer word's
// readings, so polyphonic words never require expanding every combination.
function soundAlike(a: WordReadings[], b: WordReadings[]) {
  const left = [...a].reverse();
  const right = [...b].reverse();
  while (left.length && right.length) {
    const [short, long] = left.at(-1)![0].length <= right.at(-1)![0].length ? [left, right] : [right, left];
    const word = short.pop()!;
    const size = word[0].length;
    const keys = new Set(word.map(reading => reading.join(' ')));
    const tails = long.pop()!.filter(reading => keys.has(reading.slice(0, size).join(' ')))
      .map(reading => reading.slice(size));
    if (!tails.length) return false;
    if (tails[0].length) long.push(tails);
  }
  return !left.length && !right.length;
}

/** The caller supplies the same normalized spellings used for exact recall grading. */
export function likelyRecallTypo(typed: string, forms: readonly string[], lexicon: RecallLexicon,
  targetReading?: { form: string; pinyin: string }): boolean {
  if (forms.includes(typed) || !han.test(typed)) return false;
  const chars = [...typed];
  if (lexicon.checkNonWord !== false && !segment(chars, lexicon.maxLength, word => lexicon.hasForm(word) || undefined)) return true;

  const cache = new Map<string, WordReadings>();
  function wordReadings(word: string) {
    let readings = cache.get(word);
    if (!readings) {
      readings = [];
      for (const pinyin of new Set(lexicon.readingsFor(word))) {
        const syllables = align(pinyin, [...word].length);
        if (syllables) readings.push(syllables);
      }
      cache.set(word, readings);
    }
    return readings.length ? readings : undefined;
  }

  function pronunciation(text: string[], saved?: string) {
    const aligned = saved && align(saved, text.length);
    return aligned ? [[aligned]] : segment(text, lexicon.maxLength, wordReadings);
  }
  let typedWords: WordReadings[] | undefined;
  for (const form of forms) {
    if (!han.test(form)) continue;
    const expected = [...form];
    const distance = Math.abs(chars.length - expected.length);
    if (distance > maxEdgeCharacters) continue;
    typedWords ??= pronunciation(chars);
    const expectedWords = pronunciation(expected, targetReading?.form === form ? targetReading.pinyin : undefined);
    const typedIsShorter = chars.length <= expected.length;
    const shorter = typedIsShorter ? typedWords : expectedWords;
    if (!shorter) continue;
    const longer = typedIsShorter ? expectedWords : typedWords;
    if (!distance) {
      if (longer && soundAlike(shorter, longer)) return true;
      continue;
    }
    const longerChars = typedIsShorter ? expected : chars;
    const size = Math.min(chars.length, expected.length);
    for (const start of [0, distance]) {
      // An extra edge character can lack pinyin even when the entire overlap is readable.
      const overlap = longer ? inRange(longer, start, start + size) : pronunciation(longerChars.slice(start, start + size));
      if (overlap && soundAlike(shorter, overlap)) return true;
    }
  }
  return false;
}
