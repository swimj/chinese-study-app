import type { Pool, PoolClient } from 'pg';
import { fingerprint, type Interpretation, type Original } from '../capture.ts';
import { AccessDenied, scoped, type Identity, type WorkerScope } from './transaction.ts';

export async function queue(pool: Pool): Promise<WorkerScope[]> {
  const { rows } = await pool.query<Identity>(
    'select learner_id as "learnerId", generation from journal.work_queue()');
  return rows.map(row => Object.freeze({ ...row, kind: 'worker' as const }));
}

type Claim = Readonly<{ scope: WorkerScope; jobId: string; token: string }>;
const maxAttempts = 3;

async function trace(client: PoolClient, owner: string, job: string, attempt: number, event: string) {
  await client.query('insert into journal.trace(learner_id, job_id, attempt, event) values ($1,$2,$3,$4)',
    [owner, job, attempt, event]);
}

export function claim(pool: Pool, scope: WorkerScope, leaseMs = 30_000): Promise<Claim | null> {
  return scoped(pool, scope, async (client, owner) => {
    // A crash on the last attempt has no surviving caller to record failure.
    await client.query(`
      with exhausted as (
        update journal.jobs set status = 'failed', lease_token = null, lease_until = null
        where learner_id = $1 and generation = $2 and status = 'running'
          and attempts >= $3 and lease_until <= clock_timestamp()
        returning learner_id, job_id, attempts
      )
      insert into journal.trace(learner_id, job_id, attempt, event)
      select learner_id, job_id, attempts, 'failed' from exhausted`, [owner, scope.generation, maxAttempts]);

    const { rows } = await client.query<{ jobId: string; token: string; attempts: number }>(`
      with due as (
        select job_id from journal.jobs
        where learner_id = $1 and generation = $2 and attempts < $3
          and kind = 'interpret' and version = 1
          and ((status = 'queued' and available_at <= clock_timestamp())
            or (status = 'running' and lease_until <= clock_timestamp()))
        order by coalesce(lease_until, available_at), job_id limit 1 for update skip locked
      )
      update journal.jobs j set status = 'running', attempts = attempts + 1,
        lease_token = gen_random_uuid(), lease_until = clock_timestamp() + $4 * interval '1 millisecond'
      from due where j.learner_id = $1 and j.job_id = due.job_id
      returning j.job_id as "jobId", j.lease_token as token, j.attempts`,
      [owner, scope.generation, maxAttempts, leaseMs]);
    if (!rows.length) return null;
    const { jobId, token, attempts } = rows[0];
    await trace(client, owner, jobId, attempts, 'claimed');
    return Object.freeze({ scope, jobId, token });
  });
}

const current = `j.learner_id = $1 and j.generation = $2 and j.job_id = $3
  and j.status = 'running' and j.lease_token = $4 and j.lease_until > clock_timestamp()`;

export function loadInput(pool: Pool, job: Claim) {
  return scoped(pool, job.scope, async (client, owner) => {
    const { rows } = await client.query<Original & { fingerprint: Buffer }>(`
      select o.note, a.bytes as jpeg, r.fingerprint
      from journal.jobs j join journal.receipts r using (learner_id, action_id)
      join journal.encounters e using (learner_id, encounter_id)
      join journal.pieces p using (learner_id, piece_id)
      join journal.originals o using (learner_id, original_id)
      join journal.attachments a using (learner_id, attachment_id)
      where ${current}`, [owner, job.scope.generation, job.jobId, job.token]);
    if (!rows.length) return null;
    if (!fingerprint(rows[0]).equals(rows[0].fingerprint)) throw new Error('Capture no longer matches receipt');
    return rows[0];
  });
}

// The immutable receipt pins both note and bytes. A late reply, including a
// failure, must never modify a successor's lease.
export async function finish(pool: Pool, job: Claim, expected: Buffer, reply: Interpretation | null) {
  try {
    return await scoped(pool, job.scope, async (client, owner) => {
      const { rows } = await client.query<{ attempts: number; status: string }>(`
        update journal.jobs j set
          status = case when $6 then 'done' when attempts >= $7 then 'failed' else 'queued' end,
          available_at = clock_timestamp() + attempts * interval '1 second',
          lease_token = null, lease_until = null
        from journal.receipts r where ${current}
          and r.learner_id = j.learner_id and r.action_id = j.action_id and r.fingerprint = $5
        returning attempts, status`,
        [owner, job.scope.generation, job.jobId, job.token, expected, reply !== null, maxAttempts]);
      if (!rows.length) return false;
      if (reply) {
        await client.query(`
          insert into journal.interpretations(learner_id, job_id, author, result)
          values ($1,$2,$3,$4)`, [owner, job.jobId, reply.author, reply.result]);
      }
      const { attempts, status } = rows[0];
      await trace(client, owner, job.jobId, attempts, reply ? 'published' : status === 'queued' ? 'retry' : 'failed');
      return true;
    });
  } catch (error) {
    if (error instanceof AccessDenied) return false;
    throw error;
  }
}
