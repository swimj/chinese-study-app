import { z } from 'zod';
import type { State } from '../journal.ts';
import { JournalConflict } from '../reading/annotations.ts';
import { messageSource, selectionSentence, validFocus, type MessageSource } from '../reading/reader-lookup-input.ts';

export const messageSelection = z.strictObject({
  source: messageSource, quote: z.string().min(1),
  start: z.int().nonnegative(), end: z.int().nonnegative(),
});
type MessageSelection = z.infer<typeof messageSelection>;
export type MessageAuthor = 'learner' | 'tutor' | 'partner';
export type MessagePlace = Omit<MessageSelection, 'quote'> & { author: MessageAuthor; sentence: string };

export function conversationMessage(state: Pick<State, 'threads' | 'tutor'>, source: MessageSource) {
  const turns = source.kind === 'chat' ? state.threads.find(t => t.id === source.threadId)?.turns : state.tutor;
  // A temporary intake status goes away when the tutor finishes.
  return turns?.find(m => m.id === source.messageId && !m.lookingInto);
}

export function resolveMessageSelection(state: State, selection: MessageSelection): MessagePlace {
  const { source, quote, start, end } = selection;
  const message = conversationMessage(state, source);
  if (!message || !validFocus({ kind: 'selection', text: message.text, start, end }) ||
      !/\p{Script=Han}/u.test(quote) || message.text.slice(start, end) !== quote)
    throw new JournalConflict('This selection is unavailable in the conversation.');
  const author = message.role === 'user' ? 'learner' : source.kind === 'chat' ? 'partner' : 'tutor';
  return { source, start, end, author, sentence: selectionSentence(message.text, selection) };
}
