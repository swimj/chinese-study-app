import { randomUUID } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import type { LanguageRelease } from '../../reader-language-release.ts';
import { RequestConflict } from '../capture.ts';
import { choose, match, type Card, type Gesture } from '../reader.ts';
import { stage } from '../stages.ts';
import { scoped, type RequestScope } from './transaction.ts';

type Decision = {
  lookupId: string; word: string; start: number; end: number; pinyin: string;
  meaning: string; learned: boolean; flagId: string | null;
};

async function decisions(client: PoolClient, owner: string, piece: string, lookup?: string, flag?: string) {
  const { rows } = await client.query<Decision>(`
    select l.lookup_id as "lookupId", l.word, l.span_start as start, l.span_end as "end",
      l.pinyin, l.meaning, (l.evidence->>'learned')::boolean as learned, f.flag_id as "flagId"
    from journal.lookups l join journal.encounters e using (learner_id, encounter_id)
    left join journal.wrong_flags f using (learner_id, lookup_id)
    where l.learner_id = $1 and e.piece_id = $2
      and ($3::uuid is null or l.lookup_id = $3) and ($4::uuid is null or f.flag_id = $4)
    order by l.decision_order desc`, [owner, piece, lookup, flag]);
  return rows;
}

async function source(client: PoolClient, owner: string, piece: string) {
  const { rows } = await client.query<{ note: string; action: string; encounter: string }>(`
    select o.note, j.action_id as action, e.encounter_id as encounter
    from journal.pieces p join journal.originals o using (learner_id, original_id)
    join journal.encounters e using (learner_id, piece_id)
    join journal.jobs j using (learner_id, encounter_id)
    where p.learner_id = $1 and p.piece_id = $2 and j.kind = 'interpret'`, [owner, piece]);
  return rows[0];
}

export function history(pool: Pool, scope: RequestScope, piece: string, lookup?: string, flag?: string) {
  return scoped(pool, scope, async (client, owner) => {
    if (lookup) return (await decisions(client, owner, piece, lookup, flag))[0] ?? null;
    if (!await source(client, owner, piece)) return null;
    return decisions(client, owner, piece);
  });
}

async function replay(client: PoolClient, owner: string, piece: string, gesture: Gesture) {
  const { rows } = await client.query<{ id: string; same: boolean }>(`
    select lookup_id as id, gesture = $3 and focus_start = $4 and focus_end = $5 as same
    from journal.lookups where learner_id = $1 and request_id = $2`,
    [owner, gesture.requestId, gesture.kind, gesture.start, gesture.end]);
  if (!rows.length) return null;
  const [prior] = await decisions(client, owner, piece, rows[0].id);
  if (!prior || !rows[0].same) throw new RequestConflict();
  return prior;
}

async function overlay(client: PoolClient, owner: string, word: string) {
  const { rows } = await client.query<Card>(`
    select g.sense_id as "senseId", l.pinyin, g.label
    from journal.growth g join journal.lookups l using (learner_id, lookup_id)
    left join journal.wrong_flags f using (learner_id, lookup_id)
    where g.learner_id = $1 and g.lookup_id = g.sense_id and l.word = $2 and f.flag_id is null
    order by l.decision_order`, [owner, word]);
  return rows;
}

export async function lookup(pool: Pool, scope: RequestScope, release: LanguageRelease, piece: string, input: Gesture) {
  for (;;) {
    const snapshot = await scoped(pool, scope, async (client, owner) => {
      const original = await source(client, owner, piece);
      if (!original) return null;
      const prior = await replay(client, owner, piece, input);
      if (prior) return { prior };
      const { occurrence, cards, reason } = match(release, original.note, input);
      const learned = await overlay(client, owner, occurrence.word);
      return { original, occurrence, cards, reason, learned };
    });
    if (!snapshot) return null;
    if (snapshot.prior) return snapshot.prior;
    const { original, occurrence, cards, reason, learned } = snapshot;
    const model = { ...occurrence, cards, learned };
    await stage('lookup.dispatch', scope.learnerId, model);
    const answer = choose(model);
    if (!answer) throw new RequestConflict();
    await stage('lookup.reply', scope.learnerId);
    const result = await scoped(pool, scope, async (client, owner) => {
      const prior = await replay(client, owner, piece, input);
      if (prior) return prior;
      // A flag or growth receipt may have changed this form during dispatch.
      if (JSON.stringify(learned) !== JSON.stringify(await overlay(client, owner, occurrence.word))) return null;
      const job = randomUUID(), id = randomUUID();
      const { rows } = await client.query<{ version: number }>(`
        insert into journal.jobs(learner_id, job_id, action_id, encounter_id, generation, kind, version)
        select $1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::int,'grow',coalesce(max(decision_order),0)+1
        from journal.lookups where learner_id = $1 returning version`,
        [owner, job, original.action, original.encounter, scope.generation]);
      const evidence = { release: release.identity, reason, learned: answer.learned,
        selectedSenseId: answer.selectedSenseId, candidates: [...cards, ...learned].map(c => c.senseId) };
      await client.query(`
        insert into journal.lookups(learner_id, lookup_id, request_id, encounter_id, job_id, decision_order,
          gesture, focus_start, focus_end, span_start, span_end, word, pinyin, meaning, evidence)
        values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)`,
        [owner, id, input.requestId, original.encounter, job, rows[0].version, input.kind, input.start, input.end,
          occurrence.start, occurrence.end, occurrence.word, answer.pinyin, answer.meaning, evidence]);
      return (await decisions(client, owner, piece, id))[0];
    });
    if (result) return result;
  }
}

export function wrong(pool: Pool, scope: RequestScope, piece: string, lookup: string, request: string) {
  return scoped(pool, scope, async (client, owner) => {
    const [decision] = await decisions(client, owner, piece, lookup);
    if (!decision) return null;
    const previous = await client.query('select lookup_id from journal.wrong_flags where learner_id=$1 and request_id=$2',
      [owner, request]);
    if (previous.rows.length && previous.rows[0].lookup_id !== lookup) throw new RequestConflict();
    if (decision.flagId) return decision;
    const flagId = randomUUID();
    await client.query('insert into journal.wrong_flags(learner_id,lookup_id,flag_id,request_id) values ($1,$2,$3,$4)',
      [owner, lookup, flagId, request]);
    return { ...decision, flagId };
  });
}
