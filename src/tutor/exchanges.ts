import type { State } from '../journal.ts';

type Message = State['tutor'][number];
type MessageEvent = { at: string | null; surface: string };
type Exchange = Pick<Message, 'attachmentId' | 'focus'> & { id: string; threadId?: string; at: string; text: string; more: number };
const pause = 3 * 60 * 60 * 1000;

function excerpt(turn: Message) {
  const question = turn.attachmentId && turn.captureIntent === 'custom' && turn.sourceLabel;
  const text = question || turn.text.trim() || (turn.captureIntent && turn.sourceLabel) || 'Photo';
  if (text.length <= 200) return text;
  const characters = Array.from(text);
  return characters.length <= 200 ? text : characters.slice(0, 199).join('') + '…';
}

// About is a one-message selection. An ordinary follow-up doesn't clear the
// exchange's subject. The ambient chat title and recent turns aren't selections.
function subject(turn: Message, event?: MessageEvent) {
  if (turn.reference) return JSON.stringify([turn.reference.kind, turn.reference.id, turn.reference.quote]);
  if (turn.captureKind) return turn.text || 'your photo';
  if (event?.surface !== 'chat') return turn.sourceLabel;
}

/** Project the opening line, photo reference and address per exchange. Message IDs
 * match the original event or nothing; converted events have their own IDs. */
export function exchangeHistory(s: State, events: ReadonlyMap<string, MessageEvent>) {
  const historyExchanges: Exchange[] = [];
  // The focused view needs the same membership as the dated row, even
  // when a clarification was answered after intervening exchanges.
  const tutorParents = new Map<string, string>();
  // A bookmark to an individual chat line can fall inside a longer exchange.
  const chatParents = new Map<string, string>();
  const undatedChatIds = new Set<string>();
  let undatedTutor = false;
  const deletedGroups = new Set(s.board.deletedGroups);
  const deletedLines = new Set(s.board.deletedPieces.filter(p => p.kind === 'line').map(p => p.pieceId));
  const savedWords = new Set(s.wordIntakes.filter(i => i.savedIds?.length).map(i => i.id));

  // The intake can begin on a later answer to “What would you like to do?”
  // In that case the piece also represents the original Stash submission.
  for (const turn of s.tutor) {
    if (turn.captureOriginId && turn.id && savedWords.has(turn.id)) savedWords.add(turn.captureOriginId);
  }

  function collect(turns: Message[], threadId?: string) {
    let current: Exchange | undefined;
    let last = 0;
    let about: string | undefined;
    // A clarification can arrive after intervening questions, even days later.
    const byMessage = new Map<string, Exchange | undefined>();
    for (const turn of turns) {
      if (turn.role !== 'user') continue;
      const { id } = turn;
      if (!threadId && id) byMessage.set(id, undefined);
      const event = id ? events.get(id) : undefined;
      const at = turn.at ?? event?.at;
      const time = at ? Date.parse(at) : NaN;
      if (!threadId && (turn.reference?.kind === 'reading' || event?.surface === 'read')) {
        current = undefined;
        continue;
      }
      const reply = turn.captureOriginId ?? turn.wordIntakeId;
      // An old word intake or external note can have no originating learner
      // turn in Tutor. In that case its first reply is the addressable opener.
      if (reply && byMessage.has(reply)) {
        current = byMessage.get(reply);
        if (current) {
          current.more++;
          if (id) {
            byMessage.set(id, current);
            tutorParents.set(id, current.id);
          }
          last = Number.isFinite(time) ? time : Date.parse(current.at);
          about = current.text;
        }
        continue;
      }
      if (id && (threadId ? deletedLines.has(id) : savedWords.has(id))) {
        current = undefined;
        continue;
      }
      if (!id || !at || !Number.isFinite(time)) {
        if (threadId) undatedChatIds.add(threadId);
        else undatedTutor = true;
        current = undefined;
        continue;
      }
      const selection = threadId ? undefined : subject(turn, event);
      if (!current || reply || turn.captureKind || turn.fromStash || time - last >= pause || (selection && selection !== about)) {
        current = { id, ...(threadId && { threadId }), at, text: excerpt(turn), more: 0 };
        if (turn.attachmentId) {
          current.attachmentId = turn.attachmentId;
          if (turn.focus) current.focus = turn.focus;
        }
        historyExchanges.push(current);
        about = selection;
      } else {
        current.more++;
      }
      if (threadId) {
        if (id !== current.id) chatParents.set(id, current.id);
      } else {
        byMessage.set(id, current);
        if (id !== current.id) tutorParents.set(id, current.id);
        if (reply) byMessage.set(reply, current);
      }
      last = time;
    }
  }

  collect(s.tutor);
  for (const thread of s.threads) {
    if (deletedGroups.has('chat:' + thread.id)) continue;
    collect(thread.turns, thread.id);
    // A partner-only transcript has no learner message to anchor a History row.
    if (thread.turns.length && !thread.turns.some(t => t.role === 'user')) undatedChatIds.add(thread.id);
  }
  return {
    historyExchanges, undatedQuestions: { tutor: undatedTutor, chat: undatedChatIds.size > 0 },
    undatedChatIds: [...undatedChatIds],
    tutorParents: Object.fromEntries(tutorParents), chatParents: Object.fromEntries(chatParents),
  };
}
