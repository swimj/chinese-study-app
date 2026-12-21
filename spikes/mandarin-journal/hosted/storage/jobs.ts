import type { Pool, PoolClient } from 'pg';
import { fingerprint, type Interpretation, type Original } from '../capture.ts';
import { AccessDenied, bind, scoped, transaction, type WorkerScope } from './transaction.ts';
import type { Measurement } from '../provider.ts';
import type { GrowthInput } from '../reader.ts';
import { publishReply, replyInput, type Reply } from './reply-worker.ts';

type Claim = Readonly<{ kind: 'grow' | 'interpret' | 'reply'; scope: WorkerScope; attempt: number; jobId: string; token: string }>;
export const maxAttempts = 3;

async function trace(client: PoolClient, owner: string, job: string, attempt: number, event: string) {
  await client.query('insert into journal.trace(learner_id, job_id, attempt, event) values ($1,$2,$3,$4)',
    [owner, job, attempt, event]);
}

export function claim(pool: Pool, scope: WorkerScope, replies = false): Promise<Claim | null> {
  return scoped(pool, scope, async (client, owner) => {
    // A crash on the last attempt has no surviving caller to record failure.
    await client.query(`
      with exhausted as (
        update journal.jobs set status = 'failed', lease_token = null, lease_until = null
        where learner_id = $1 and generation = $2 and status = 'running'
          and not held and attempts - retry_base >= $3 and lease_until <= clock_timestamp()
        returning learner_id, job_id, attempts
      )
      insert into journal.trace(learner_id, job_id, attempt, event)
      select learner_id, job_id, attempts, 'failed' from exhausted`, [owner, scope.generation, maxAttempts]);

    const { rows } = await client.query<{ jobId: string; token: string; attempts: number; kind: Claim['kind'] }>(`
      with due as (
        select job_id from journal.jobs
        where learner_id = $1 and generation = $2 and not held and attempts - retry_base < $3
          and (kind <> 'reply' or $4)
          and (kind <> 'grow' or version = (
            select min(version) from journal.jobs
            where learner_id = $1 and kind = 'grow' and status in ('queued','running')
          ))
          and ((status = 'queued' and available_at <= clock_timestamp())
            or (status = 'running' and lease_until <= clock_timestamp()))
        order by coalesce(lease_until, available_at), job_id limit 1 for update skip locked
      )
      update journal.jobs j set status = 'running', attempts = attempts + 1,
        lease_token = gen_random_uuid(), lease_until = clock_timestamp() + interval '30 seconds'
      from due where j.learner_id = $1 and j.job_id = due.job_id
      returning j.job_id as "jobId", j.lease_token as token, j.attempts, j.kind`,
      [owner, scope.generation, maxAttempts, replies]);
    if (!rows.length) return null;
    const { jobId, token, attempts, kind } = rows[0];
    await trace(client, owner, jobId, attempts, 'claimed');
    return Object.freeze({ scope, jobId, token, kind, attempt: attempts });
  });
}

const current = `j.learner_id = $1 and j.generation = $2 and j.job_id = $3
  and not j.held and j.status = 'running' and j.lease_token = $4 and j.lease_until > clock_timestamp()`;

export function loadInput(pool: Pool, job: Claim) {
  return scoped(pool, job.scope, async (client, owner) => {
    const { rows } = await client.query<Original & { fingerprint: Buffer }>(`
      select o.note, a.bytes as jpeg, r.fingerprint
      from journal.jobs j join journal.receipts r using (learner_id, action_id)
      join journal.encounters e using (learner_id, encounter_id)
      join journal.pieces p using (learner_id, piece_id)
      join journal.originals o using (learner_id, original_id)
      left join journal.attachments a using (learner_id, attachment_id)
      where ${current} and j.kind = 'interpret'`, [owner, job.scope.generation, job.jobId, job.token]);
    if (!rows.length) return null;
    if (!fingerprint(rows[0]).equals(rows[0].fingerprint)) throw new Error('Capture no longer matches receipt');
    return rows[0];
  });
}

export function loadReply(pool: Pool, job: Claim) {
  return scoped(pool, job.scope, async (db, owner) => {
    const { rows } = await db.query<{ fingerprint: Buffer }>(`
      select r.fingerprint from journal.jobs j join journal.receipts r using (learner_id,action_id)
      where ${current} and j.kind='reply' and r.fingerprint_format='hosted-chat-v1'`,
    [owner,job.scope.generation,job.jobId,job.token]);
    if (!rows.length) return null;
    const { fingerprint } = rows[0];
    const input = await replyInput(db, owner, job.jobId, fingerprint);
    return { fingerprint, input };
  });
}

// Reauthorize after assembling the request. Start the full network budget
// here, without extending a lost claim or holding locks during the POST.
export function reserveCall(pool: Pool, job: Claim, model: string) {
  return scoped(pool, job.scope, async (db, owner) => {
    const reserved = await db.query(`
      with renewed as (
        update journal.jobs j set lease_until = clock_timestamp() + interval '90 seconds'
        where ${current} and j.kind='reply'
        returning learner_id,job_id,attempts
      )
      insert into journal.reply_usage(learner_id,job_id,attempt,model)
      select learner_id,job_id,attempts,$5 from renewed`,
    [owner,job.scope.generation,job.jobId,job.token,model]);
    return reserved.rowCount === 1;
  });
}

export function loadGrowth(pool: Pool, job: Claim) {
  return scoped(pool, job.scope, async (client, owner) => {
    const { rows } = await client.query<GrowthInput & { fingerprint: Buffer }>(`
      select o.note as text, l.span_start as start, l.span_end as "end", l.word,
        l.pinyin, l.meaning, r.fingerprint
      from journal.jobs j join journal.lookups l using (learner_id, job_id, encounter_id)
      join journal.receipts r using (learner_id, action_id)
      join journal.encounters e using (learner_id, encounter_id)
      join journal.pieces p using (learner_id, piece_id)
      join journal.originals o using (learner_id, original_id)
      left join journal.wrong_flags f using (learner_id, lookup_id)
      where ${current} and f.flag_id is null`, [owner, job.scope.generation, job.jobId, job.token]);
    if (!rows.length) return null;
    const row = rows[0];
    if (row.text.slice(row.start, row.end) !== row.word) throw new Error('Lookup source mismatch');
    return row;
  });
}

async function recordGrowth(client: PoolClient, owner: string, jobId: string, label: string) {
  const result = await client.query(`
    insert into journal.growth(learner_id, lookup_id, sense_id, label)
    select l.learner_id, l.lookup_id, coalesce((
      select g.sense_id from journal.growth g join journal.lookups prior using (learner_id, lookup_id)
      left join journal.wrong_flags f using (learner_id, lookup_id)
      where g.learner_id = $1 and g.sense_id = g.lookup_id and f.flag_id is null
        and prior.word = l.word and prior.pinyin = l.pinyin and g.label = $3
    ), l.lookup_id), $3
    from journal.lookups l left join journal.wrong_flags w using (learner_id, lookup_id)
    where l.learner_id = $1 and l.job_id = $2 and w.flag_id is null`, [owner, jobId, label]);
  if (result.rowCount !== 1) throw new Error('Expected one active decision');
}

async function recordUsage(db: PoolClient, job: Claim, measurement: Measurement) {
  const { outcome, duration, usage } = measurement;
  const { rows: [row] } = await db.query<{ recorded: boolean }>(
    'select journal.record_reply_usage($1,$2,$3,$4,$5,$6,$7) as recorded',
    [job.jobId, job.attempt, outcome, duration, usage?.input, usage?.output, usage?.cost]);
  return row.recorded;
}

// The immutable receipt pins the originating input. A late result, including a
// failure, must never modify a successor's lease.
export async function finish(pool: Pool, job: Claim, expected: Buffer, reply: Interpretation | string | Reply | null,
                             measurement?: Measurement) {
  try {
    return await scoped(pool, job.scope, async (client, owner) => {
      if (measurement && !await recordUsage(client, job, measurement)) throw new Error('Missing reserved call');
      const terminal = measurement && !['timeout','transient'].includes(measurement.outcome);
      const { rows } = await client.query<{ attempts: number; status: string }>(`
        update journal.jobs j set
          status = case when $6 then 'done' when $9 or attempts - retry_base >= $7 then 'failed' else 'queued' end,
          available_at = clock_timestamp() + (attempts - retry_base) * interval '1 second',
          lease_token = null, lease_until = null
        from journal.receipts r where ${current}
          and j.kind = $8 and r.learner_id = j.learner_id and r.action_id = j.action_id and r.fingerprint = $5
        returning attempts, status`,
        [owner, job.scope.generation, job.jobId, job.token, expected, reply !== null, maxAttempts, job.kind, !!terminal]);
      if (!rows.length) return false;
      if (reply !== null && job.kind !== (typeof reply === 'string' ? 'grow' : 'reply' in reply ? 'reply' : 'interpret')) {
        throw new Error('Wrong job result');
      }
      if (typeof reply === 'string') {
        await recordGrowth(client, owner, job.jobId, reply);
      } else if (reply && 'reply' in reply) {
        await publishReply(client, owner, job.jobId, expected, reply);
      } else if (reply) {
        await client.query(`
          insert into journal.interpretations(learner_id, job_id, author, result)
          values ($1,$2,$3,$4)`, [owner, job.jobId, reply.author, reply.result]);
      }
      const { attempts, status } = rows[0];
      await trace(client, owner, job.jobId, attempts, reply !== null ? 'published' : status === 'queued' ? 'retry' : 'failed');
      return true;
    });
  } catch (error) {
    if (!(error instanceof AccessDenied)) throw error;
    if (measurement) {
      // No access to the response or any job mutation on this path.
      await transaction(pool, async db => {
        await bind(db, job.scope.learnerId);
        await recordUsage(db, job, measurement);
      });
    }
    return false;
  }
}
