// A chat event is already the durable learner turn. Only new sends have a
// quiet deadline. No separate queue, cursor, or duplicate transcript.
import { randomUUID } from 'node:crypto';
import { addJudgment, eventById, type RecordedEvent } from '../storage/record.ts';
import { checkedChatIds, pendingChats } from '../storage/evidence-storage.ts';
import { recordNoticedTargets } from '../practice/noticed-targets.ts';
import type { ChatPoint, ChatTurn } from './situations/chat-notice.ts';
import type { Notice } from './situations/notice.ts';
import type { Store } from '../storage/unit.ts';

export const CHAT_QUIET_MS = 5 * 60_000;

export function nextChatStretch(db: Store) {
  const threads = new Map<string, RecordedEvent[]>();
  for (const row of pendingChats(db)) {
    if (!row.ref || !row.context.noticeAfter) continue;
    const thread = threads.get(row.ref) ?? [];
    thread.push(row);
    threads.set(row.ref, thread);
  }
  let next: { events: RecordedEvent[]; after: number } | undefined;
  for (const events of threads.values()) {
    const after = Date.parse(String(events.at(-1)!.context.noticeAfter));
    if (!Number.isFinite(after)) throw new Error('Invalid chat notice deadline');
    if (!next || after < next.after) next = { events, after };
  }
  return next;
}

// Split at omissions. Removing a quotation must never join two fragments
// into a new piece of evidence. Offsets use the textarea's UTF-16 indices.
const quotation = /“[^”]*”|「[^」]*」|『[^』]*』|‘[^’]*’|"[^"\n]*"|(?<![a-z])'[^'\n]+'|《[^》]*》|```[\s\S]*?```|^\s*>.*$/gmu;
const passage = /^(?:\s*(?:摘自|摘录|原文|引用|转发|粘贴|复制|截图|paste[d]?|quoted?|excerpt|copied|from the (?:article|book))[^：:\n]{0,40}[：:])/imu;

export function learnerLines(event: RecordedEvent): string[] {
  const text = event.text;
  const ranges = (event.context.pasted ?? []) as [number, number][];
  const parts: string[] = [];
  let start = 0;
  for (const [from, to] of ranges) {
    parts.push(text.slice(start, from));
    start = to;
  }
  parts.push(text.slice(start));
  return parts.flatMap(part => {
    const end = part.search(passage);
    return part.slice(0, end < 0 ? part.length : end).split(quotation);
  }).flatMap(part => part.split(/[\r\n]+/u)).filter(line => line.trim());
}

export function chatTurns(events: RecordedEvent[]): ChatTurn[] {
  return events.map((event, index) => ({
    turn: index + 1,
    partner: typeof event.context.respondingTo === 'string' ? event.context.respondingTo : undefined,
    learner: learnerLines(event),
  }));
}

// The visible reflection always sees its entire stretch. The notice worker
// serializes both kinds of reading, so an in-flight chat check has committed
// before we choose evidence for the reflection's private notice.
export function reflectionText(db: Store, event: RecordedEvent) {
  if (event.kind !== 'reflect' || !Array.isArray(event.context.chatIds)) return event.text;
  const ids = event.context.chatIds as string[];
  const checked = checkedChatIds(db, ids);
  return ids.flatMap(id => {
    if (checked.has(id)) return [];
    const chat = eventById(db, id) ?? eventById(db, 'history-chat-' + id);
    if (!chat) throw new Error('Missing chat message for reflection');
    return learnerLines(chat);
  }).join('\n');
}

/** One atomic result per call. Store each observation on the original
 * learner event for exact attribution. Only the last row counts as a call. */
export function recordChatNotice(db: Store, events: RecordedEvent[], turns: ChatTurn[], result: ChatPoint[] | { failed: string },
  source: string, at: string) {
  const batch = events.at(-1)!.id;
  for (const [index, event] of events.entries()) {
    const save = (body: Notice | { failed: string }) => addJudgment(db, {
      id: randomUUID(), eventId: event.id, source, at, body: { ...body, chatBatch: batch },
    });
    if ('failed' in result) {
      save(result);
      continue;
    }
    const points = result.filter(point => point.turn === index + 1);
    const body: Notice = {
      uses: [], intended: [],
      needs: points.map(({ turn, flawedForm, ...need }) => need),
      confusions: points.flatMap(({ form, flawedForm, evidence }) =>
        flawedForm ? [{ form, confusedForm: flawedForm, evidence }] : []),
    };
    if (points.length) {
      const text = turns[index].learner.filter(line => /\p{Script=Han}/u.test(line)).join('\n');
      recordNoticedTargets(db, { id: event.id, text }, body, at, { teachNeeds: true });
    }
    save(body);
  }
}
