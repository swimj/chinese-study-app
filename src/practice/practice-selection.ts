import { z } from 'zod';
import { JournalConflict } from '../reading/annotations.ts';
import type { QueuedCard, State } from '../../journal.ts';
import { answerParts, feedbackParts } from '../../public/practice-text.js';
import { practiceVisit, validFocus } from '../reading/reader-lookup-input.ts';
import { refreshNote, refreshTargetRanges } from '../tutor/situations/refresh.ts';

export const practiceSelection = z.strictObject({
  cardId: z.string().min(1), visit: practiceVisit.optional(), part: z.string().min(1),
  text: z.string().min(1), quote: z.string().min(1),
  start: z.number().int().nonnegative(), end: z.number().int().nonnegative(),
});
export type PracticeSelection = z.infer<typeof practiceSelection>;
export type PracticePlace = Pick<PracticeSelection, 'cardId' | 'part' | 'start' | 'end'> & {
  visitId: string; sentence: string;
};

type Attempt = State['attempts'][number];
type Reading = { form: string; pinyin: string };
const sentences = new Intl.Segmenter('zh', { granularity: 'sentence' });

export function refreshView(card: QueuedCard): {
  refreshTargetRanges: ReturnType<typeof refreshTargetRanges>;
  refreshChoice?: QueuedCard['refreshChoice'];
  refresher?: QueuedCard['refresher'];
  refreshMeaning?: string;
} | undefined {
  if (card.kind !== 'refresh') return;
  const ranges = refreshTargetRanges(card.prompt, card.answer);
  const view = { refreshTargetRanges: ranges, refreshChoice: card.refreshChoice };
  if (!card.refresher || !card.refreshChoice) return view;
  const note = refreshNote(card.answer, card.refresher.note)?.note ?? card.refresher.note;
  if (card.refreshChoice === 'checked') {
    // Cards without a recorded gloss still carry the tutor's meaning at the start of the prepared note.
    const gloss = card.refreshSource?.gloss?.trim() || new Intl.Segmenter('en', { granularity: 'sentence' })
      .segment(note).containing(0)?.segment.trim() || note;
    return { ...view, refreshMeaning: gloss };
  }
  if (card.refreshChoice === 'refreshed')
    return { ...view, refresher: { note, callback: card.refresher.callback } };
  return view;
}

// Only parts that the practice renderer actually offers for lookup belong
// here. An earlier answer has no teaching beats or refresh disclosures.
function displayedPart(card: QueuedCard, part: string, historical: boolean, attempt: Attempt | undefined, reading?: Reading) {
  function answer(text: string) {
    if (!reading) return text;
    const { before, after } = answerParts(text, reading);
    return before + reading.form + after;
  }
  if (part.startsWith('teaching-') && !historical) {
    const beat = /^teaching-(0|[1-9]\d*)-(0|[1-9]\d*)$/.exec(part);
    return beat && card.teaching?.[Number(beat[1])]?.parts[Number(beat[2])]?.text;
  }
  if (card.kind === 'lesson') return;
  if (card.kind === 'reminder') {
    const { form, context, meaning } = card.reminder;
    const headline = card.prompt || form;
    if (part === 'form') return headline.includes(form) ? answer(headline) : headline;
    if (part === 'context') return context;
    if (part === 'meaning') return !headline.includes(form) && meaning.includes(form) ? answer(meaning) : meaning;
  } else if (card.kind === 'read') {
    if (!card.readRevealed) return;
    const { form, context, contextStart, meaning } = card.readCheck;
    const inContext = (contextStart ?? context?.indexOf(form) ?? -1) >= 0;
    if (part === 'context' && inContext) return context;
    if (part === 'form' && !inContext) return form;
    if (part === 'meaning') return meaning;
  } else if (part === 'prompt') return card.prompt;
  else if (card.kind === 'refresh') {
    if (historical) return;
    const view = refreshView(card);
    if (part === 'callback') return view?.refresher?.callback;
    const note = view?.refreshMeaning ?? view?.refresher?.note;
    if (part === 'note' && note) return answer(note);
  } else if (attempt) {
    const parts = feedbackParts(attempt, attempt.result);
    if (part === 'feedback') return answer(parts.feedback);
    if (part === 'response' || part === 'comment' || part === 'hook') return parts[part];
  }
  // Self-reported refresh responses are English control labels.
  if (part === 'response' && (card.kind === 'read' || card.kind === 'reminder')) return attempt?.answer;
}

export function resolvePracticeText(selection: PracticeSelection, card: QueuedCard, attempt: Attempt | undefined,
  visitId: string, reading?: Reading): PracticePlace {
  const { cardId, part, quote, start, end, visit } = selection;
  const text = displayedPart(card, part, !!visit && 'attemptId' in visit, attempt, reading);
  if (!text || text !== selection.text || text.slice(start, end) !== quote || !/\p{Script=Han}/u.test(quote) ||
      !validFocus({ kind: 'selection', text, start, end }) ||
      (card.kind === 'refresh' && !card.refreshChoice && refreshTargetRanges(card.prompt, card.answer)
        .some(range => start < range.end && end > range.start)))
    throw new JournalConflict('This selection is unavailable on this practice card.');
  const segments = sentences.segment(text);
  const first = segments.containing(start)!;
  const last = segments.containing(end - 1)!;
  return { cardId, part, start, end, visitId, sentence: text.slice(first.index, last.index + last.segment.length).trim() };
}

export function practiceSubject(quote: string, sentence: string, card: QueuedCard) {
  // The refresh sentence is visible, but the highlighted expression is still
  // off limits for lookup. Keep it out of Tutor's subject until a reveal.
  if (card.kind === 'refresh' && !card.refreshChoice) {
    for (const { start, end } of refreshTargetRanges(sentence, card.answer).reverse())
      sentence = sentence.slice(0, start) + '____' + sentence.slice(end);
  }
  return 'Selected on a practice card: ' + quote + '\n' + sentence;
}
