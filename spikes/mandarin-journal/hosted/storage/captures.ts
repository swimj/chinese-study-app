import { randomUUID } from 'node:crypto';
import type { Pool } from 'pg';
import { prepare, RequestConflict, type Capture, type Original } from '../capture.ts';
import { scoped, type RequestScope } from './transaction.ts';

export type OpenedCapture = Original & {
  attachmentId: string | null;
  status: string;
  author: string | null;
  result: string | null;
};

export type Receipt = { actionId: string; pieceId: string; encounterId: string; jobId: string };

export async function save(pool: Pool, scope: RequestScope, input: Capture): Promise<Receipt> {
  const { requestId, note, jpeg, fingerprint } = prepare(input);
  return scoped(pool, scope, async (client, owner) => {
    // Control lock serializes competing requests, including a lost-response retry.
    const prior = await client.query<Receipt & { fingerprint: Buffer }>(`
      select r.fingerprint, r.action_id as "actionId", e.piece_id as "pieceId",
             e.encounter_id as "encounterId", j.job_id as "jobId"
      from journal.receipts r join journal.jobs j using (learner_id, action_id)
      join journal.encounters e using (learner_id, encounter_id)
      where r.learner_id = $1 and r.request_id = $2 and j.kind = 'interpret' and j.version = 1`,
      [owner, requestId]);
    if (prior.rows.length) {
      const { fingerprint: previous, ...receipt } = prior.rows[0];
      if (!previous.equals(fingerprint)) throw new RequestConflict();
      return receipt;
    }

    const attachment = jpeg && randomUUID(), original = randomUUID(), pieceId = randomUUID();
    const encounterId = randomUUID(), actionId = randomUUID(), jobId = randomUUID();
    if (jpeg) await client.query('insert into journal.attachments(learner_id, attachment_id, bytes) values ($1,$2,$3)',
      [owner, attachment, jpeg]);
    await client.query('insert into journal.originals values ($1,$2,$3,$4)', [owner, original, note, attachment]);
    await client.query('insert into journal.pieces values ($1,$2,$3)', [owner, pieceId, original]);
    await client.query('insert into journal.encounters(learner_id, encounter_id, piece_id) values ($1,$2,$3)',
      [owner, encounterId, pieceId]);
    // The same control lock makes this sequence stable and local to the learner.
    await client.query(`
      insert into journal.actions(learner_id, action_id, kind, recorded_order)
      select $1::uuid, $2::uuid, 'capture', coalesce(max(recorded_order), 0) + 1
      from journal.actions where learner_id = $1`, [owner, actionId]);
    await client.query('insert into journal.action_encounters values ($1,$2,$3)', [owner, actionId, encounterId]);
    await client.query('insert into journal.receipts values ($1,$2,$3,$4)', [owner, requestId, actionId, fingerprint]);
    await client.query(`
      insert into journal.jobs(learner_id, job_id, action_id, encounter_id, generation)
      values ($1,$2,$3,$4,$5)`, [owner, jobId, actionId, encounterId, scope.generation]);
    return { actionId, pieceId, encounterId, jobId };
  });
}

export function reopen(pool: Pool, scope: RequestScope, pieceId: string): Promise<OpenedCapture | null> {
  return scoped(pool, scope, async (client, owner) => {
    const { rows } = await client.query<OpenedCapture>(`
      select o.note, a.bytes as jpeg, a.attachment_id as "attachmentId", j.status, i.author, i.result
      from journal.pieces p join journal.originals o using (learner_id, original_id)
      left join journal.attachments a using (learner_id, attachment_id)
      join journal.encounters e using (learner_id, piece_id)
      join journal.jobs j using (learner_id, encounter_id)
      left join journal.interpretations i using (learner_id, job_id)
      where p.learner_id = $1 and p.piece_id = $2 and j.kind = 'interpret' and j.version = 1`, [owner, pieceId]);
    return rows[0] ?? null;
  });
}

export function history(pool: Pool, scope: RequestScope) {
  return scoped(pool, scope, async (client, owner) => {
    const { rows } = await client.query<{ pieceId: string; preview: string; saved: Date }>(`
      select p.piece_id as "pieceId", left(o.note, 100) as preview, a.recorded_at as saved
      from journal.actions a join journal.action_encounters using (learner_id, action_id)
      join journal.encounters using (learner_id, encounter_id)
      join journal.pieces p using (learner_id, piece_id)
      join journal.originals o using (learner_id, original_id)
      where a.learner_id = $1 order by a.recorded_order desc`, [owner]);
    return rows;
  });
}
