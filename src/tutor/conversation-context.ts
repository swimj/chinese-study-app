import type { State } from '../../journal.ts';

// The local Tutor sees the whole recorded history, independent of what
// the board and quick chat bar currently display.
export function conversationContext(
  { tutor, threads, saved }: Pick<State, 'tutor' | 'threads' | 'saved'>,
  chat: State['threads'][number],
) {
  return {
    tutorHistory: tutor,
    topic: chat.title,
    chatHistory: chat.turns,
    otherChatHistory: threads
      .filter(t => t.id !== chat.id)
      .flatMap(t => t.turns.map(m => ({ ...m, source: t.title }))),
    saved,
  };
}

export function quickChatTitle(message: string) {
  const characters = Array.from(message.trim().replace(/\s+/gu, ' '));
  return characters.length > 36 ? characters.slice(0, 35).join('') + '…' : characters.join('');
}
