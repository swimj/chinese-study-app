import { z } from 'zod';
import type { TurnContext } from './tutor.ts';

// Image selection and the answering model must use identical turn windows.
export const tutorTurnLimit = 8;
export const partnerTurnLimit = 12;

// Older questions stored the full reflection (including message and annotation IDs) as
// JSON in source. These strings also survive in saves and admission reruns.
const reflectionSource = z.object({
  overview: z.string(),
  takeaways: z.array(z.object({ quote: z.string(), text: z.string() })),
  selected: z.string(),
});

export function sourceView(source: string | undefined) {
  if (!source?.startsWith('{"overview":')) return source;
  let value: unknown;
  try {
    value = JSON.parse(source);
  } catch {
    // Prior encounter excerpts can end partway through a stored takeaway.
    if (source.includes(',"takeaways":[') && /"(messageId|annotationId)":/.test(source))
      return source.split(',"takeaways":[')[0] + '}';
    return source;
  }
  const reflection = reflectionSource.safeParse(value);
  return reflection.success ? JSON.stringify(reflection.data) : source;
}

export function chatTurn({ role, text, source }: TurnContext['chatHistory'][number]) {
  return { role, text, source: sourceView(source) };
}

function referenceView(reference: TurnContext['tutorHistory'][number]['reference']) {
  if (reference) return { kind: reference.kind, label: reference.label, quote: reference.quote };
}

export function tutorTurnView(turn: TurnContext['tutorHistory'][number]) {
  const { kind, sourceLabel, reference, captureKind, captureIntent, captureResolved } = turn;
  return {
    ...chatTurn(turn), kind, sourceLabel, reference: referenceView(reference),
    captureKind, captureIntent, captureResolved,
  };
}

export function savedView({ kind, title, detail, source, reference, savedAt, message }: TurnContext['saved'][number]) {
  return { kind, title, detail, source: sourceView(source), ...(message && { author: message.author }), reference: referenceView(reference), savedAt };
}
