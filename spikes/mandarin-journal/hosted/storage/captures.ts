import { randomUUID } from 'node:crypto';
import type { Pool } from 'pg';
import { prepare, RequestConflict, type Capture } from '../capture.ts';
import { scoped, type RequestScope } from './transaction.ts';

type SavedPiece = {
  title: string; detail: string; source: string;
  word?: { pinyin: string; meaning: string; example: string; translation: string };
  reference?: { kind: string; label: string; quote: string };
};

export type OpenedCapture = {
  note: string | null;
  jpeg: Buffer | null;
  saved: SavedPiece | null;
  media: { caption: string; url: string; credit: string | null; license: string | null }[];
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
    const prior = await client.query<Receipt & { fingerprint: Buffer; format: string }>(`
      select r.fingerprint, r.fingerprint_format as format, r.action_id as "actionId", e.piece_id as "pieceId",
             e.encounter_id as "encounterId", j.job_id as "jobId"
      from journal.receipts r left join journal.jobs j on j.learner_id = r.learner_id and j.action_id = r.action_id
        and j.kind = 'interpret' and j.version = 1
      left join journal.encounters e on e.learner_id = j.learner_id and e.encounter_id = j.encounter_id
      where r.learner_id = $1 and r.request_id = $2`, [owner, requestId]);
    if (prior.rows.length) {
      const { fingerprint: previous, format, ...receipt } = prior.rows[0];
      if (format !== 'hosted-capture-v1' || !previous.equals(fingerprint)) throw new RequestConflict();
      if (!receipt.jobId) throw new Error('Missing capture job');
      return receipt;
    }

    const attachment = jpeg && randomUUID(), original = randomUUID(), pieceId = randomUUID();
    const encounterId = randomUUID(), actionId = randomUUID(), jobId = randomUUID();
    if (jpeg) await client.query('insert into journal.attachments(learner_id, attachment_id, bytes) values ($1,$2,$3)',
      [owner, attachment, jpeg]);
    await client.query('insert into journal.originals(learner_id,original_id,note,attachment_id) values ($1,$2,$3,$4)', [owner, original, note, attachment]);
    await client.query('insert into journal.pieces(learner_id,piece_id,original_id) values ($1,$2,$3)', [owner, pieceId, original]);
    await client.query('insert into journal.encounters(learner_id, encounter_id, piece_id) values ($1,$2,$3)',
      [owner, encounterId, pieceId]);
    // The same control lock makes this sequence stable and local to the learner.
    await client.query(`
      insert into journal.actions(learner_id, action_id, kind, recorded_order)
      select $1::uuid, $2::uuid, 'capture', coalesce(max(recorded_order), 0) + 1
      from journal.actions where learner_id = $1`, [owner, actionId]);
    await client.query('insert into journal.action_encounters values ($1,$2,$3)', [owner, actionId, encounterId]);
    await client.query('insert into journal.receipts(learner_id,request_id,action_id,fingerprint) values ($1,$2,$3,$4)', [owner, requestId, actionId, fingerprint]);
    await client.query(`
      insert into journal.jobs(learner_id, job_id, action_id, encounter_id, generation)
      values ($1,$2,$3,$4,$5)`, [owner, jobId, actionId, encounterId, scope.generation]);
    return { actionId, pieceId, encounterId, jobId };
  });
}

// Only explicit source links establish group membership here. Never
// infer a conversation or reading by matching the title of a saved piece.
const visible = `p.hidden_order is null and not exists (
  select from journal.board_groups g where g.learner_id = p.learner_id
    and g.group_id in ((p.saved->'reference'->>'threadId')::uuid, (p.saved->'reference'->>'documentId')::uuid)
)`;

export function reopen(pool: Pool, scope: RequestScope, pieceId: string): Promise<OpenedCapture | null> {
  return scoped(pool, scope, async (client, owner) => {
    const { rows } = await client.query<OpenedCapture>(`
      select o.note, p.saved, a.bytes as jpeg,
        coalesce((select jsonb_agg(jsonb_build_object('caption', m.caption, 'url', m.page_url,
          'credit', m.credit->>'text', 'license', m.license->>'code') order by m.position)
          from journal.media m
          where m.learner_id = p.learner_id and m.anchor_kind = 'word' and m.anchor_id = p.piece_id
            and not exists (select from journal.hidden_items h
              where h.learner_id = m.learner_id and h.target_id = m.media_id)), '[]') as media,
        a.attachment_id as "attachmentId", coalesce(j.status, 'unrequested') as status, i.author, i.result
      from journal.pieces p left join journal.originals o using (learner_id, original_id)
      join journal.encounters e using (learner_id, piece_id)
      left join journal.attachments a on a.learner_id = p.learner_id
        and a.attachment_id = coalesce(o.attachment_id, p.saved_attachment)
      left join journal.jobs j on j.learner_id = e.learner_id and j.encounter_id = e.encounter_id
        and j.kind = 'interpret' and j.version = 1
      left join journal.interpretations i on i.learner_id = j.learner_id and i.job_id = j.job_id
      where p.learner_id = $1 and p.piece_id = $2 and ${visible}`, [owner, pieceId]);
    return rows[0] ?? null;
  });
}

export function history(pool: Pool, scope: RequestScope) {
  return scoped(pool, scope, async (client, owner) => {
    const { rows } = await client.query<{ pieceId: string; preview: string; saved: Date | null }>(`
      select p.piece_id as "pieceId", left(coalesce(nullif(p.saved->>'title',''), nullif(o.note,''),
             nullif(p.saved->>'detail',''), nullif(p.saved->>'source',''), 'Saved piece'), 100) as preview,
             case when p.saved_order is null then a.recorded_at else p.saved_at end as saved
      from journal.pieces p left join journal.originals o using (learner_id, original_id)
      join journal.encounters e using (learner_id, piece_id)
      left join journal.action_encounters l on l.learner_id = e.learner_id and l.encounter_id = e.encounter_id
        and p.saved_order is null
      left join journal.actions a on a.learner_id = l.learner_id and a.action_id = l.action_id
      where p.learner_id = $1 and ${visible}
      order by a.recorded_order desc nulls last, p.saved_order desc`, [owner]);
    return rows;
  });
}
