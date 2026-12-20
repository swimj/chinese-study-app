import { z } from 'zod';
import type { LanguageRelease } from '../reader-language-release.ts';
import { validFocus } from '../reader-lookup-input.ts';
import { lookupLocal } from '../reader-match.ts';

export class InvalidFocus extends Error {}
export class NoEntry extends Error {}

export const gesture = z.strictObject({
  requestId: z.uuid(), kind: z.enum(['tap', 'selection']),
  start: z.int().nonnegative(), end: z.int().nonnegative(),
});
export type Gesture = z.infer<typeof gesture>;
export type Card = { senseId: string; pinyin: string; label: string };
export type Occurrence = { text: string; start: number; end: number; word: string };

export function match(release: LanguageRelease, text: string, { kind, start, end }: Gesture) {
  if (!release.generated) throw new Error('Hosted lookup requires a generated release');
  const input = { kind, text, start, end };
  if (!validFocus(input) || [...text.slice(start, end)].length > 32) throw new InvalidFocus();
  const local = lookupLocal(release.generated.dictionary, input, { checkSelectionBoundary: false });
  const span = local.occurrence ?? input;
  const word = text.slice(span.start, span.end);
  const cards = release.generated.sensesFor(word).map(({ senseId, pinyin, label }) => ({ senseId, pinyin, label }));
  return { occurrence: { text, word, start: span.start, end: span.end }, cards, reason: local.reason };
}

export type GrowthInput = Occurrence & { pinyin: string; meaning: string };

// Deterministic synthetic context choices. The release supplies the actual
// readings and labels. A learned card competes only for its own reading.
export function choose({ text, start, end, word, cards, learned }: Occurrence & { cards: Card[]; learned: Card[] }) {
  const before = text.slice(0, start), after = text.slice(end);
  let hint: RegExp | undefined;
  if (word === '行') hint = /[一二三两几每这那]$/.test(before) || /^字/.test(after) ? /row or line/ :
    /[干这入内外]$/.test(before) ? /profession/ : /acceptable/;
  if (word === '苹果') hint = /手机|公司|电脑/.test(before + after) ? /technology/ : /^apple$/;
  if (word === '花') hint = /^了|钱|时间/.test(after) ? /spend/ : /flower/;
  const base = cards.find(card => hint?.test(card.label)) ?? cards[0];
  const prior = learned.find(card => !base || (card.pinyin === base.pinyin && card.label === refine(base.label)));
  const selected = prior ?? base;
  if (!selected) throw new NoEntry();
  return { pinyin: selected.pinyin, meaning: selected.label, selectedSenseId: selected.senseId, learned: !!prior };
}

function refine(label: string) {
  if (label.includes('row or line')) return 'a line of writing';
  if (label.includes('fine, acceptable')) return 'OK, that works';
  return label;
}

export function grow(input: GrowthInput) {
  return refine(input.meaning);
}
