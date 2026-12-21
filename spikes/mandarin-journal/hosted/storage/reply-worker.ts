import type { PoolClient } from 'pg';
import { partnerTurnLimit, tutorTurnLimit, chatTurn, sourceView, tutorTurnView } from '../../history-view.ts';
import { message, type MessageRow } from './conversations.ts';
import { readingDiscussion, recentReadings } from './readings.ts';
import { messageFingerprint, type Target } from './replies.ts';

type Cause = {
  message_id: string; body: string; position: number; version: number;
  thread_id: string | null; piece_id: string | null;
};

async function cause(db: PoolClient, owner: string, jobId: string, fingerprint: Buffer) {
  const { rows: [row] } = await db.query<Cause>(`
    select j.action_id as message_id, j.version, t.thread_id, m.piece_id,
      coalesce(t.body,m.body) as body, coalesce(t.position,m.position) as position
    from journal.jobs j
    left join journal.turns t on t.learner_id=j.learner_id and t.message_id=j.quick_turn and t.role='user'
    left join journal.tutor_messages m on m.learner_id=j.learner_id and m.message_id=j.tutor_question and m.role='user'
    where j.learner_id=$1 and j.job_id=$2 and j.kind='reply'`, [owner,jobId]);
  if (!row || (!row.thread_id && !row.piece_id)) throw new Error('Missing reply source');
  const target: Target = row.thread_id ? { kind: 'quick', threadId: row.thread_id } : { kind: 'tutor', pieceId: row.piece_id! };
  if (!messageFingerprint(target, row.version - 1, row.body).equals(fingerprint)) {
    throw new Error('Message no longer matches receipt');
  }
  return { target, row };
}

type Piece = {
  kind: string; title: string; detail: string; source: string;
  word?: { pinyin: string; meaning: string; example: string; translation: string };
  reference?: { kind: string; label: string; quote: string };
  focus?: { x: number; y: number; width: number; height: number };
};

export async function replyInput(db: PoolClient, owner: string, jobId: string, fingerprint: Buffer) {
  const { target, row } = await cause(db, owner, jobId, fingerprint);
  if (target.kind === 'quick') {
    const { rows: [thread] } = await db.query<{ title: string; source: string | null; reading_id: string | null }>(`
      select title,source,reading_id from journal.threads where learner_id=$1 and thread_id=$2 and quick_chat_at is not null`,
    [owner,target.threadId]);
    if (!thread) throw new Error('Missing quick chat');
    const { rows } = await db.query<MessageRow>(`
      select * from journal.turns where learner_id=$1 and thread_id=$2 and position<$3
      order by position desc limit $4`, [owner,target.threadId,row.position,partnerTurnLimit]);
    const source = thread.reading_id ? await readingDiscussion(db, owner, thread.reading_id) : thread.source || thread.title;
    const recentChatTurns = rows.reverse().map(m => {
      const turn = chatTurn(message(m));
      // Imported turns may name the same document by its hosted ID.
      return turn.source === thread.reading_id ? { ...turn, source: thread.title } : turn;
    });
    return { kind: 'quick' as const, topic: thread.title, source, recentChatTurns, message: row.body };
  }

  const { rows: [item] } = await db.query<{
    saved: Piece | null; note: string | null; jpeg: Buffer | null; topic: string | null;
  }>(`
    select p.saved,o.note,a.bytes as jpeg,
      (select t.title from journal.active_thread c join journal.threads t using (learner_id,thread_id)
       where c.learner_id=$1) as topic
    from journal.pieces p left join journal.originals o using (learner_id,original_id)
    left join journal.attachments a on a.learner_id=p.learner_id
      and a.attachment_id=coalesce(o.attachment_id,p.saved_attachment)
    where p.learner_id=$1 and p.piece_id=$2 and p.hidden_order is null and not p.group_hidden`,
  [owner,target.pieceId]);
  if (!item) throw new Error('Missing Tutor source');
  const { saved, note, jpeg, topic } = item;
  const ref = saved?.reference;
  const piece = saved && {
    kind: saved.kind, title: saved.title, detail: saved.detail, source: sourceView(saved.source),
    word: saved.word, focus: saved.focus, reference: ref && { kind: ref.kind, label: ref.label, quote: ref.quote },
  };
  const { rows } = await db.query<MessageRow>(`
    select * from journal.tutor_messages where learner_id=$1 and position<$2 order by position desc limit $3`,
  [owner,row.position,tutorTurnLimit]);
  return { kind: 'tutor' as const, trigger: 'ask' as const, surface: 'home' as const,
    topic: topic ?? undefined, piece, note, jpeg,
    recentReadings: await recentReadings(db, owner, piece?.source ?? note ?? ''),
    recentTutorTurns: rows.reverse().map(m => tutorTurnView(message(m))), message: row.body };
}

export type ReplyInput = Awaited<ReturnType<typeof replyInput>>;
export type Reply = { reply: string; action: null };

// This transaction owns the unique reply, any future Tutor delivery and
// lease completion. No action or external effect is supported yet.
export async function publishReply(db: PoolClient, owner: string, jobId: string, fingerprint: Buffer, result: Reply) {
  if (result.action !== null || !result.reply.trim()) throw new Error('Invalid reply');
  const { target, row } = await cause(db, owner, jobId, fingerprint);
  const inserted = await db.query(target.kind === 'quick' ? `
    insert into journal.turns(learner_id,thread_id,position,message_id,role,body,content,reply_to)
    select learner_id,thread_id,position+1,gen_random_uuid(),'assistant',$3,content,message_id
    from journal.turns where learner_id=$1 and message_id=$2` : `
    insert into journal.tutor_messages(learner_id,piece_id,position,message_id,role,body,content,reply_to)
    select learner_id,piece_id,(select max(position)+1 from journal.tutor_messages where learner_id=$1),
      gen_random_uuid(),'assistant',$3,content,message_id
    from journal.tutor_messages where learner_id=$1 and message_id=$2`, [owner,row.message_id,result.reply]);
  if (inserted.rowCount !== 1) throw new Error('Missing reply parent');
}
