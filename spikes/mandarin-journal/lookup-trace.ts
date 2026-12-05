import type { DecisionPresentation } from './lookup-experiment/decision-questions.ts';
import type { LookupInput } from './reader-dictionary.ts';
import type { PracticeLookupSource } from './reader-lookup-input.ts';

export type LookupGestureTrace = {
  target: { kind: LookupInput['kind']; text: string; start: number; end: number } & (
    { blockId: string; endBlockId: string } | { source: PracticeLookupSource; context: LookupCallTrace['context'] }
  );
  lexMatch: { form: string; start: number; end: number } | null;
  localReason: string;
};

export type LookupPassage = { before: string; focus: string; after: string; suggestedSpan?: string };
export type LookupCallTrace = {
  context: LookupPassage & { truncated: boolean };
  presentation?: DecisionPresentation;
  options?: { id: string; label: string; senseId: string | null; candidate?: string }[];
};

// Keep the context nearest the focus. Offsets elsewhere in the reader are UTF-16.
const partLimit = 512;
function excerpt(text: string, keepEnd = false) {
  if (text.length <= partLimit) return text;
  return keepEnd ? '…' + text.slice(-partLimit).replace(/^[\uDC00-\uDFFF]/, '')
    : text.slice(0, partLimit).replace(/[\uD800-\uDBFF]$/, '') + '…';
}

export function traceContext({ before, focus, after, suggestedSpan }: LookupPassage): LookupCallTrace['context'] {
  return {
    before: excerpt(before, true), focus: excerpt(focus), after: excerpt(after),
    ...(suggestedSpan !== undefined && { suggestedSpan: excerpt(suggestedSpan) }),
    truncated: [before, focus, after, suggestedSpan ?? ''].some(text => text.length > partLimit),
  };
}
