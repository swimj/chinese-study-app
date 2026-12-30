// A copied clause survives punctuation, quotation and spacing changes. Count
// Han characters and whole foreign words, and require two disjoint occurrences.
export function repeatedPassageError(prompt: string) {
  const words = prompt.normalize('NFKC').toLowerCase().match(/\p{Script=Han}|\p{Script=Latin}+/gu) ?? [];
  // Require enough distinct words to avoid treating a repeated name or
  // short rhythmic pattern as two passages.
  const width = 7;
  if (words.length < 2 * width) return;
  const first = new Map<string, number>();
  for (let i = 0; i + width <= words.length; i++) {
    const window = words.slice(i, i + width);
    const key = window.join(' ');
    const start = first.get(key);
    if (start === undefined) first.set(key, i);
    else if (i - start >= width && new Set(window).size >= 5)
      return 'Show the situation once. The cue repeats a passage';
  }
}

// Shared with waiting cards. Leave older cue formats and explanations alone.
export function recallContentError(prompt: string, answer: string, accepted: string[] = []) {
  for (const text of [answer, ...accepted]) {
    // A longer phrase can contain an enumeration. Only treat a bare series
    // of short expressions as a list. Leave fixed series such as 衣、食、住、行
    // and ordinary commas within one thought alone.
    const parts = text.trim().replace(/[。.!！?？]$/u, '').split('、');
    if (text.split(/[;；\r\n]/u).filter(part => /\p{Script=Han}/u.test(part)).length > 1 ||
        (parts.length > 1 && parts.every(part => /^\p{Script=Han}{1,4}$/u.test(part.trim())) &&
          (parts.length === 2 || parts.some(part => [...part.trim()].length > 1))))
      return 'Ask for one expression per recall. Put alternative answers separately in accepted';
  }
  return repeatedPassageError(prompt);
}

type Exercise = { kind: string; prompt?: string; answer?: string; accepted?: string[] };

export function exerciseError(card: Exercise) {
  if (card.kind === 'choice') return repeatedPassageError(card.prompt ?? '');
  if (card.kind === 'recall') return recallContentError(card.prompt ?? '', card.answer ?? '', card.accepted ?? []);
}
