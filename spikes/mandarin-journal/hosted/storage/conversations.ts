import type { Pool, PoolClient } from 'pg';
import { readingDiscussion, recentReadings } from './readings.ts';
import type { TurnContext } from '../../tutor.ts';
import type { State } from '../../journal.ts';
import { conversationContext } from '../../conversation-context.ts';
import { scoped, type RequestScope, type WorkerScope } from './transaction.ts';

type Message = State['tutor'][number];
type Reference = NonNullable<Message['reference']>;
type Citation = Reference & {
  available: boolean;
  documentId?: string;
  paragraphId?: string;
  annotationId?: string;
};
export type MessageRow = {
  message_id: string | null;
  role: Message['role'];
  body: string;
  kind: 'observation' | null;
  attachment_id: string | null;
  intake_id: string | null;
  request_id: string | null;
  looking_into: string | null;
  capture_origin_id: string | null;
  capture_question_id: string | null;
  reflection_id: string | null;
  deferred_id: string | null;
  reference_thread_id: string | null;
  content: Pick<Message, 'source' | 'sourceLabel' | 'focus' | 'captureKind' | 'captureIntent' | 'captureResolved'> &
    { reference?: Omit<Citation, 'id' | 'threadId'> };
};
type TurnRow = MessageRow & { thread_id: string; message_id: string };
type Detail = { hidden: boolean; jpeg: Buffer | null; savedPieceIds: string[] };

export function message(row: MessageRow) {
  const { reference, ...display } = row.content;
  const target = row.reflection_id ?? row.deferred_id;
  if (!!target !== !!reference) throw new Error('Incomplete citation');
  return {
    ...display, role: row.role, text: row.body,
    ...(row.message_id && { id: row.message_id }),
    ...(row.kind && { kind: row.kind }),
    ...(row.attachment_id && { attachmentId: row.attachment_id }),
    ...(row.intake_id && { wordIntakeId: row.intake_id }),
    ...(row.request_id && { wordRequestId: row.request_id }),
    ...(row.looking_into && { lookingInto: row.looking_into }),
    ...(row.capture_origin_id && { captureOriginId: row.capture_origin_id }),
    ...(row.capture_question_id && { captureQuestionId: row.capture_question_id }),
    ...(reference && target && { reference: { ...reference, id: target,
      ...(row.reference_thread_id && { threadId: row.reference_thread_id }) } }),
  } satisfies Message;
}

// Bytes and board state are useful when reopening history. Neither is
// part of the Tutor's history, so context queries skip these joins.
const detail = `
  exists (select from journal.hidden_items h where h.learner_id=m.learner_id and h.target_id=m.message_id) as hidden,
  a.bytes as jpeg,
  array(select p.piece_id from journal.intake_pieces p join journal.word_intakes i using (learner_id,intake_id)
    where p.learner_id=m.learner_id and p.intake_id=m.intake_id and i.request_id=m.request_id
      and m.role='assistant' order by p.position) as "savedPieceIds"`;
function opened(row: MessageRow & Detail) {
  return { ...message(row), hidden: row.hidden, jpeg: row.jpeg, savedPieceIds: row.savedPieceIds };
}

export function recentTutorMessages(pool: Pool, scope: RequestScope, limit: number) {
  if (!Number.isSafeInteger(limit) || limit < 0) throw new Error('Invalid message count');
  return scoped(pool, scope, async (db, owner) => {
    const result = await db.query<MessageRow & Detail>(`
      select m.*, ${detail} from journal.tutor_messages m
      left join journal.attachments a using (learner_id, attachment_id)
      where m.learner_id=$1 order by m.position desc limit $2`, [owner, limit]);
    return result.rows.reverse().map(opened);
  });
}

async function conversation(db: PoolClient, owner: string, threadId: string) {
  const { rows } = await db.query<{
    title: string; source: string | null; reading_id: string | null; quick_chat_at: Date | null;
    hidden_from_bar: boolean; active: boolean; disposition: 'archived' | 'deleted' | null;
  }>(`
    select t.title,t.source,t.reading_id,t.quick_chat_at,t.hidden_from_bar,g.disposition,
      a.thread_id is not null as active
    from journal.threads t left join journal.active_thread a using (learner_id,thread_id)
    left join journal.board_groups g on g.learner_id=t.learner_id and g.group_id=t.thread_id
    where t.learner_id=$1 and t.thread_id=$2`, [owner, threadId]);
  const t = rows[0];
  if (!t) return null;
  const turns = await db.query<TurnRow & Detail>(`
    select m.*, ${detail} from journal.turns m
    left join journal.attachments a using (learner_id, attachment_id)
    where m.learner_id=$1 and m.thread_id=$2 order by m.position`, [owner, threadId]);
  return { id: threadId, title: t.title, source: t.source,
    reading: t.reading_id ? { id: t.reading_id, available: true } : null,
    quickChatAt: t.quick_chat_at?.toISOString() ?? null, hiddenFromBar: t.hidden_from_bar,
    active: t.active, disposition: t.disposition,
    turns: turns.rows.map(row => ({ ...opened(row), id: row.message_id })) };
}

export function loadConversation(pool: Pool, scope: RequestScope, threadId: string) {
  return scoped(pool, scope, (db, owner) => conversation(db, owner, threadId));
}

export function loadReflection(pool: Pool, scope: RequestScope, reflectionId: string) {
  return scoped(pool, scope, async (db, owner) => {
    const { rows } = await db.query<{ thread_id: string; overview: string; end_position: number }>(`
      select thread_id,overview,end_position from journal.reflections
      where learner_id=$1 and reflection_id=$2`, [owner, reflectionId]);
    const r = rows[0];
    if (!r) return null;
    const thread = await conversation(db, owner, r.thread_id);
    if (!thread) throw new Error('Missing reflection conversation');
    const turns = new Map(thread.turns.map(t => [t.id, t]));
    const items = await db.query<{ turn_id: string; annotation_id: string; quote: string; body: string; hidden: boolean }>(`
      select turn_id,annotation_id,quote,body,
        exists (select from journal.hidden_items h where h.learner_id=t.learner_id and h.target_id=t.annotation_id) as hidden
      from journal.takeaways t
      where learner_id=$1 and reflection_id=$2 order by position`, [owner, reflectionId]);
    return { id: reflectionId, overview: r.overview, end: r.end_position, thread,
      takeaways: items.rows.map(item => {
        const turn = turns.get(item.turn_id);
        if (!turn) throw new Error('Missing quoted turn');
        return { turn, hidden: item.hidden, quote: item.quote, text: item.body, annotationId: item.annotation_id, annotationAvailable: false };
      }) };
  });
}

// Keep hosted resolution metadata out of the local context shape.
function forContext<T extends { reference?: Reference }>(item: T) {
  if (!item.reference) return item;
  const { kind, id, label, quote, threadId } = item.reference;
  return { ...item, reference: { kind, id, label, quote, ...(threadId && { threadId }) } };
}

type Saved = State['saved'][number];
type PieceRow = {
  piece_id: string; saved_at: Date | null; saved_attachment: string | null;
  saved: Omit<Saved, 'id' | 'savedAt' | 'attachmentId'> & { missingDeletion?: string };
};

// An ask may already include an opening. Whole-reading chats use the
// stored snapshot around the current bookmark as their source.
export function loadTutorContext(pool: Pool, scope: RequestScope | WorkerScope, threadId?: string,
  request: { trigger: TurnContext['trigger']; source?: string } = { trigger: 'ask' }) {
  return scoped(pool, scope, async (db, owner) => {
    const chats = await db.query<{ id: string; title: string; active: boolean; reading_id: string | null; source: string | null }>(`
      select t.thread_id as id,t.title,t.reading_id,t.source,a.thread_id is not null as active
      from journal.threads t left join journal.active_thread a using (learner_id,thread_id)
      where t.learner_id=$1 order by t.position`, [owner]);
    const threads: State['threads'] = chats.rows.map(t => ({ id: t.id, title: t.title, turns: [] }));
    const byId = new Map(threads.map(t => [t.id, t]));
    const selected = threadId ?? chats.rows.find(t => t.active)?.id;
    const chat = selected && byId.get(selected);
    if (!chat) return null;
    const turns = await db.query<TurnRow>(
      'select * from journal.turns where learner_id=$1 order by thread_id,position', [owner]);
    for (const row of turns.rows) {
      const thread = byId.get(row.thread_id);
      if (!thread) throw new Error('Missing conversation');
      thread.turns.push({ ...forContext(message(row)), id: row.message_id });
    }
    const messages = await db.query<MessageRow>(
      'select * from journal.tutor_messages where learner_id=$1 order by position', [owner]);
    const pieces = await db.query<PieceRow>(`
      select piece_id,saved_at,saved_attachment,saved from journal.pieces
      where learner_id=$1 and saved is not null order by saved_order`, [owner]);
    const saved = pieces.rows.map(({ piece_id, saved_at, saved_attachment, saved: { missingDeletion, ...item } }) => ({
      ...forContext(item), id: piece_id, ...(saved_at && { savedAt: saved_at.toISOString() }),
      ...(saved_attachment && { attachmentId: saved_attachment }),
    }));
    // A standalone Tutor ask borrows the active chat's history, never its
    // source. Even an explicitly empty source belongs to that new request.
    const thread = chats.rows.find(t => t.id === chat.id)!;
    const source = request.source ?? (thread.reading_id
      ? await readingDiscussion(db, owner, thread.reading_id) : thread.source ?? '');
    return {
      ...conversationContext({ tutor: messages.rows.map(row => forContext(message(row))), threads, saved }, chat),
      source, recentReadings: request.trigger === 'ask' ? await recentReadings(db, owner, source) : undefined,
    };
  });
}
