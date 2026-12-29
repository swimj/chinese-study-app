import { z } from 'zod';
import type { LookupInput } from './reader-dictionary.ts';

export const lookupShownRequest = z.strictObject({ id: z.uuid(), clientMs: z.number().int().nonnegative() });

const identifier = z.string().min(1).max(256);
const offset = z.number().int().nonnegative();
const boundsSchema = z.strictObject({ start: offset, end: offset });
const practiceSource = z.strictObject({ kind: z.literal('practice'), cardId: identifier, part: identifier,
  bounds: boundsSchema.optional(),
}).refine(source => !source.bounds || source.part === 'prompt');
type LookupBounds = z.infer<typeof boundsSchema>;
export const messageSource = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('chat'), threadId: identifier, messageId: identifier }),
  z.strictObject({ kind: z.literal('tutor'), messageId: identifier }),
]);
export type MessageSource = z.infer<typeof messageSource>;
export const textSource = z.discriminatedUnion('kind', [practiceSource, ...messageSource.options]);
export type TextLookupSource = z.infer<typeof textSource>;

const gesture = { kind: z.enum(['tap', 'selection']), start: offset, end: offset };
const readingRequest = z.strictObject({ documentId: identifier, blockId: identifier, endBlockId: identifier.optional(), ...gesture });
// Used only to attribute the gesture. Keep it out of the recorded source and model input.
export const practiceVisit = z.union([z.strictObject({ sessionId: identifier }), z.strictObject({ attemptId: identifier })]);
export type PracticeVisit = z.infer<typeof practiceVisit>;
const textRequest = z.strictObject({ source: textSource, practiceVisit: practiceVisit.optional(), text: z.string().min(1), ...gesture });
export const lookupRequest = z.union([readingRequest, textRequest]);

const sentences = new Intl.Segmenter('zh', { granularity: 'sentence' });

// A phrase can straddle a sentence boundary. Keep both ends of the selection.
export function selectionSentence(text: string, { start, end }: LookupBounds) {
  const segments = sentences.segment(text);
  const first = segments.containing(start)!;
  const last = segments.containing(end - 1)!;
  return text.slice(first.index, last.index + last.segment.length).trim();
}

export function insideBounds(bounds: LookupBounds, span: LookupBounds) {
  return bounds.start <= span.start && span.end <= bounds.end;
}

export function validFocus(input: LookupInput, bounds?: LookupBounds) {
  const focus = input.text.slice(input.start,input.end);
  return input.start < input.end && input.end <= input.text.length && !!focus.trim() &&
    !/[\uD800-\uDFFF]/u.test(focus) && (input.kind === 'selection' || [...focus].length === 1) &&
    (!bounds || (bounds.end <= input.text.length && insideBounds(bounds, input) &&
      !/[\uD800-\uDFFF]/u.test(input.text.slice(bounds.start, bounds.end))));
}

export function resolveLookupRange(request: z.infer<typeof readingRequest>, paragraphs?: readonly { id:string; text:string }[]) {
  const { blockId, endBlockId = blockId, kind, start, end } = request;
  const first = paragraphs?.findIndex(p => p.id === blockId) ?? -1;
  const last = paragraphs?.findIndex(p => p.id === endBlockId) ?? -1;
  if (!paragraphs || first < 0 || last < 0) {
    return { status:404, error:'Reading passage not found.' } as const;
  }
  if (last < first || (first !== last && kind === 'tap') ||
      start > paragraphs[first].text.length || end > paragraphs[last].text.length) {
    return { status:400, error:'Invalid lookup range.' } as const;
  }
  const text = paragraphs.slice(first, last + 1).map(p => p.text).join('\n');
  const lastBlockStart = text.length - paragraphs[last].text.length;
  const input = { kind, start, text, end:lastBlockStart + end };
  if (!validFocus(input)) return { status:400, error:'Invalid lookup range.' } as const;
  return { input, lastBlockStart };
}
