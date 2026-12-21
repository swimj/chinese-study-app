import { createHash, randomUUID } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { z } from 'zod';
import { quickChatTitle } from '../../conversation-context.ts';
import { RequestConflict } from '../capture.ts';
import { scoped, type RequestScope } from './transaction.ts';

export type Target = { kind: 'quick'; threadId: string } | { kind: 'tutor'; pieceId: string };
export const sendBody = z.strictObject({
  requestId: z.uuid(), revision: z.int().nonnegative(),
  text: z.string().max(20000).refine(s => !!s.trim() && !/[\0\p{Surrogate}]/u.test(s)),
});
type Send = z.infer<typeof sendBody>;
export class ConversationChanged extends Error {}

export function messageFingerprint(target: Target, revision: number, text: string) {
  return createHash('sha256').update(JSON.stringify([target.kind,
    target.kind === 'quick' ? target.threadId : target.pieceId, revision, text])).digest();
}

async function prior(db: PoolClient, owner: string, requestId: string, fingerprint: Buffer, unavailable = false) {
  const { rows } = await db.query<{ action_id: string; fingerprint: Buffer; fingerprint_format: string }>(`
    select action_id,fingerprint,fingerprint_format from journal.receipts
    where learner_id=$1 and request_id=$2`, [owner,requestId]);
  const saved = rows[0];
  if (!saved) return null;
  if (saved.fingerprint_format !== 'hosted-chat-v1' || !saved.fingerprint.equals(fingerprint)) {
    if (unavailable) return null;
    throw new RequestConflict();
  }
  return saved.action_id;
}

async function record(db: PoolClient, owner: string, requestId: string, fingerprint: Buffer,
                      kind: 'quickStart' | 'quickSend' | 'tutorAsk') {
  const id = randomUUID();
  await db.query(`
    insert into journal.actions(learner_id,action_id,kind,recorded_order)
    select $1::uuid,$2::uuid,$3,coalesce(max(recorded_order),0)+1 from journal.actions where learner_id=$1`,
  [owner,id,kind]);
  await db.query(`
    insert into journal.receipts(learner_id,request_id,action_id,fingerprint,fingerprint_format)
    values ($1,$2,$3,$4,'hosted-chat-v1')`, [owner,requestId,id,fingerprint]);
  return id;
}

export function startQuick(pool: Pool, scope: RequestScope, requestId: string) {
  return scoped(pool, scope, async (db, owner) => {
    const fingerprint = createHash('sha256').update('quickStart').digest();
    const existing = await prior(db, owner, requestId, fingerprint);
    if (existing) return { threadId: existing };
    const threadId = await record(db, owner, requestId, fingerprint, 'quickStart');
    await db.query(`
      insert into journal.threads(learner_id,thread_id,position,title,quick_chat_at,hidden_from_bar)
      select $1::uuid,$2::uuid,coalesce(max(position),-1)+1,'Quick chat',clock_timestamp(),false
      from journal.threads where learner_id=$1`, [owner,threadId]);
    return { threadId };
  });
}

export function listQuick(pool: Pool, scope: RequestScope) {
  return scoped(pool, scope, async (db, owner) => (await db.query<{ threadId: string; title: string }>(`
    select thread_id as "threadId", title from journal.threads
    where learner_id=$1 and quick_chat_at is not null and not hidden_from_bar
    order by quick_chat_at desc, position desc`, [owner])).rows);
}

export function closeQuick(pool: Pool, scope: RequestScope, threadId: string) {
  return scoped(pool, scope, async db => (await db.query<{ closed: boolean }>(
    'select journal.close_quick($1,$2) as closed', [threadId,scope.generation])).rows[0].closed);
}

type Head = { title: string; revision: number; job_id: string | null; status: string | null };
async function head(db: PoolClient, owner: string, target: Target, generation: number) {
  const quick = target.kind === 'quick';
  const parent = quick
    ? "select title from journal.threads where learner_id=$1 and thread_id=$2 and quick_chat_at is not null and not hidden_from_bar"
    : "select 'Tutor' as title from journal.pieces where learner_id=$1 and piece_id=$2 and hidden_order is null and not group_hidden";
  const messages = quick ? 'journal.turns where learner_id=$1 and thread_id=$2'
    : 'journal.tutor_messages where learner_id=$1 and piece_id=$2';
  const { rows } = await db.query<Head>(`
    select p.title, coalesce(m.revision,0) as revision, j.job_id,
      case when j.generation<>$3 and j.status<>'done' then 'cancelled' else j.status end as status
    from (${parent}) p left join (
      select count(*) over ()::int as revision, coalesce(reply_to,message_id) as cause
      from ${messages} order by position desc limit 1
    ) m on true left join journal.jobs j on j.learner_id=$1 and j.action_id=m.cause and j.kind='reply'`,
  [owner,quick ? target.threadId : target.pieceId,generation]);
  return rows[0] ?? null;
}

export function readMessages(pool: Pool, scope: RequestScope, target: Target) {
  return scoped(pool, scope, async (db, owner) => {
    const current = await head(db, owner, target, scope.generation);
    if (!current) return null;
    const { rows } = await db.query<{ id: string; role: 'user' | 'assistant'; text: string; requestId: string | null }>(`
      select m.message_id as id,m.role,m.body as text,r.request_id as "requestId"
      from ${target.kind === 'quick' ? 'journal.turns' : 'journal.tutor_messages'} m
      left join journal.receipts r on r.learner_id=m.learner_id and r.action_id=m.message_id
        and r.fingerprint_format='hosted-chat-v1'
      where m.learner_id=$1 and ${target.kind === 'quick' ? 'm.thread_id' : 'm.piece_id'}=$2 order by m.position`,
    [owner,target.kind === 'quick' ? target.threadId : target.pieceId]);
    const { title, revision, status, job_id } = current;
    return { title, revision, messages: rows, status: !status ? null : status === 'done' ? 'ready' :
      status === 'cancelled' || status === 'failed' ? status : 'pending',
      ...(status === 'failed' && { retryId: job_id }) };
  });
}

export function retryReply(pool: Pool, scope: RequestScope, target: Target, jobId: string) {
  return scoped(pool, scope, async (db, owner) => {
    const current = await head(db, owner, target, scope.generation);
    if (!current || current.job_id !== jobId) return null;
    if (current.status !== 'failed') throw new ConversationChanged();
    const { rows } = await db.query<{ retried: boolean }>('select journal.retry_reply($1,$2) as retried',
      [jobId,scope.generation]);
    if (!rows[0].retried) throw new Error('Expected a failed reply');
    return { retried: true };
  });
}

export function sendQuick(pool: Pool, scope: RequestScope, threadId: string, input: Send) {
  return send(pool, scope, { kind: 'quick', threadId }, input);
}

export function askTutor(pool: Pool, scope: RequestScope, pieceId: string, input: Send) {
  return send(pool, scope, { kind: 'tutor', pieceId }, input);
}

async function send(pool: Pool, scope: RequestScope, target: Target, input: Send) {
  const { requestId, text, revision } = sendBody.parse(input);
  const fingerprint = messageFingerprint(target, revision, text);
  return scoped(pool, scope, async (db, owner) => {
    const current = await head(db, owner, target, scope.generation);
    // Exact replay also works after a close. For any other request an
    // unavailable target is indistinguishable from a nonexistent one.
    const existing = await prior(db, owner, requestId, fingerprint, !current);
    if (existing) return { messageId: existing };
    if (!current) return null;
    if (current.revision !== revision || (current.status && !['done','cancelled'].includes(current.status))) {
      throw new ConversationChanged();
    }
    const quick = target.kind === 'quick';
    const id = await record(db, owner, requestId, fingerprint, quick ? 'quickSend' : 'tutorAsk');
    if (quick) {
      const title = revision ? current.title : quickChatTitle(text);
      await db.query('update journal.threads set title=$3,quick_chat_at=clock_timestamp() where learner_id=$1 and thread_id=$2',
        [owner,target.threadId,title]);
      await db.query(`
        insert into journal.turns(learner_id,thread_id,position,message_id,role,body,content)
        values ($1,$2,$3,$4,'user',$5,$6)`, [owner,target.threadId,revision,id,text,{ source: title }]);
    } else {
      await db.query(`
        insert into journal.tutor_messages(learner_id,piece_id,position,message_id,role,body,content)
        select $1::uuid,$2::uuid,coalesce(max(position),-1)+1,$3::uuid,'user',$4,
          jsonb_build_object('source', (select coalesce(nullif(p.saved->>'title',''),o.note,p.saved->>'source')
            from journal.pieces p left join journal.originals o using (learner_id,original_id)
            where p.learner_id=$1 and p.piece_id=$2))
        from journal.tutor_messages where learner_id=$1`, [owner,target.pieceId,id,text]);
    }
    await db.query(`
      insert into journal.jobs(learner_id,job_id,action_id,kind,quick_turn,tutor_question,version,generation)
      values ($1,gen_random_uuid(),$2,'reply',$3,$4,$5,$6)`,
    [owner,id,quick ? id : null,quick ? null : id,revision+1,scope.generation]);
    return { messageId: id };
  });
}
