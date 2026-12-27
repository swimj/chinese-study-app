import { isPinyinSyllable } from '../../public/pinyin-syllable.js';
export { tonelessSyllable } from '../../public/pinyin-syllable.js';

const pinyinSeparators = /[\s'’"“”.,!?;:，。！？；：、-]+/u;
const pinyinToken = /^[a-züāáǎàēéěèīíǐìōóǒòūúǔùǖǘǚǜ]+$/iu;

/** Refuse ambiguous boundaries instead of assigning a guessed reading to a character. */
export function alignVocabularyPinyin(pinyin: string, count: number): string[] | null {
  if (!count) return null;
  const tokens = pinyin.normalize('NFC').split(pinyinSeparators).filter(Boolean);
  if (!tokens.length || tokens.some((token) => !pinyinToken.test(token))) return null;
  const memo = new Map<string, string[][]>();
  function split(token: string, needed: number): string[][] {
    const key = `${token}:${needed}`;
    const cached = memo.get(key); if (cached) return cached;
    if (!token) return needed === 0 ? [[]] : [];
    if (needed <= 0 || token.length > needed * 6) return [];
    const results: string[][] = [];
    for (let end = 1; end <= Math.min(6, token.length); end++) {
      const head = token.slice(0, end);
      if (!isPinyinSyllable(head)) continue;
      for (const tail of split(token.slice(end), needed - 1)) {
        results.push([head, ...tail]); if (results.length > 1) break;
      }
      if (results.length > 1) break;
    }
    memo.set(key, results); return results;
  }
  const combined = new Map<string, string[][]>();
  function combine(index: number, needed: number): string[][] {
    const key = `${index}:${needed}`;
    const cached = combined.get(key); if (cached) return cached;
    if (index === tokens.length) return needed === 0 ? [[]] : [];
    const results: string[][] = [];
    for (let size = 1; size <= needed - (tokens.length - index - 1); size++) {
      for (const head of split(tokens[index]!, size)) for (const tail of combine(index + 1, needed - size)) {
        results.push([...head, ...tail]); if (results.length > 1) { combined.set(key, results); return results; }
      }
    }
    combined.set(key, results); return results;
  }
  const found = combine(0, count);
  return found.length === 1 ? found[0]! : null;
}
