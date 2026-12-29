import type { State } from '../journal.ts';
import { tutorTurnLimit } from '../tutor/history-view.ts';
import { selectionSentence } from './reader-lookup-input.ts';
import { resolveAnchor } from './annotations.ts';

type Location = { tutorIndex: number } | { annotationId: string; index: number };
type Question = { at: string; seq: number; location: Location };

/** Each answer immediately follows its question in its own record. A note or
 * a quiet save has no answer. Keep old undated exchanges in their original
 * order before the dated ones and never invent a time for them. */
export function readingQuestions(
  tutor: State['tutor'],
  threads: State['annotationThreads'],
  events: ReadonlyMap<string, { at: string | null; seq: number }>,
): Record<string, Location[]> {
  const byDocument = new Map<string, Question[]>();
  function add(documentId: string, { id, at }: { id?: string; at?: string }, location: Location) {
    const event = id ? events.get(id) : undefined;
    const questions = byDocument.get(documentId) ?? [];
    questions.push({ at: at ?? event?.at ?? '', seq: event?.seq ?? 0, location });
    byDocument.set(documentId, questions);
  }
  tutor.forEach(({ role, reference, id, at }, tutorIndex) => {
    if (role !== 'user' || reference?.kind !== 'reading' || tutor[tutorIndex + 1]?.role !== 'assistant') return;
    add(reference.id.split('/')[0], { id, at }, { tutorIndex });
  });
  for (const { id, anchor, messages } of threads) {
    if (anchor.surface !== 'read') continue;
    messages.forEach((message, index) => {
      if (message.role === 'user' && messages[index + 1]?.role === 'assistant')
        add(anchor.ownerId, message, { annotationId: id, index });
    });
  }
  return Object.fromEntries(Array.from(byDocument, ([id, questions]) =>
    [id, questions.sort((a, b) => a.at.localeCompare(b.at) || a.seq - b.seq).map(q => q.location)]));
}

// Use only the selected sentence for a previous margin question. Replaying
// describeAnnotation here would include every prior note and reply again.
export function recentReadingTurns(s: State, threads: State['annotationThreads'], questions: Location[]): State['tutor'] {
  const byId = new Map(threads.map(thread => [thread.id, thread]));
  return questions.slice(-tutorTurnLimit / 2).flatMap<State['tutor'][number]>(location => {
    if ('tutorIndex' in location) {
      const { tutorIndex } = location;
      const { source, ...question } = s.tutor[tutorIndex];
      const answer = s.tutor[tutorIndex + 1];
      return [question, { role: answer.role, text: answer.text }];
    }
    const { annotationId, index } = location;
    const { anchor, messages } = byId.get(annotationId)!;
    const { blocks } = resolveAnchor(s, anchor);
    const source = blocks.length === 1
      ? selectionSentence(blocks[0].text, { start: anchor.startOffset, end: anchor.endOffset })
      : anchor.quote;
    return [
      { role: 'user', text: messages[index].text, source, sourceLabel: anchor.quote },
      { role: 'assistant', text: messages[index + 1].text },
    ];
  });
}
