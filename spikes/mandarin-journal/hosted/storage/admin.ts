import { readFile } from 'node:fs/promises';
import type { Pool } from 'pg';
import { bind, transaction, type Identity } from './transaction.ts';

const sql = (name: string) => readFile(new URL(name, import.meta.url), 'utf8');

export async function bootstrap(admin: Pool) {
  const setup = await sql('bootstrap.sql');
  await transaction(admin, async client => { await client.query(setup); });
}

export const versions = ['001_capture', '002_browser', '003_lookup', '004_import', '005_board', '006_recovery', '007_conversations', '008_replies', '009_restore', '010_dump', '011_readings', '012_reply_usage'];

export async function migrate(migrator: Pool) {
  await transaction(migrator, async client => {
    await client.query('set local role journal_owner');
    await client.query('lock table control.migrations in exclusive mode');
    const { rows } = await client.query<{ version: string }>(
      'select version from control.migrations order by version');
    if (rows.some(({ version }, i) => version !== versions[i])) throw new Error('Unknown migration history');
    for (const version of versions.slice(rows.length)) {
      await client.query(await sql(`migrations/${version}.sql`));
      await client.query('insert into control.migrations(version) values ($1)', [version]);
    }
  });
}

// Offline operations. No runtime login can assume journal_owner.
export function provision(migrator: Pool, learnerId: string, timeZone: string,
                          account?: { issuer: string; subject: string }): Promise<Identity> {
  new Intl.DateTimeFormat('en', { timeZone });
  return transaction(migrator, async client => {
    await client.query('set local role journal_owner');
    await bind(client, learnerId);
    const { rows } = await client.query<Identity>(`
      insert into control.learners(learner_id, issuer, subject) values ($1, $2, $3)
      returning learner_id as "learnerId", generation`, [learnerId, account?.issuer, account?.subject]);
    await client.query('insert into journal.settings values ($1, $2)', [learnerId, timeZone]);
    return rows[0];
  });
}

export function setEnabled(migrator: Pool, learnerId: string, enabled: boolean): Promise<Identity> {
  return transaction(migrator, async client => {
    await client.query('set local role journal_owner');
    await bind(client, learnerId);
    const { rows } = await client.query<Identity>(`
      update control.learners set enabled = $2, generation = generation + (enabled <> $2)::integer
      where learner_id = $1 returning learner_id as "learnerId", generation`, [learnerId, enabled]);
    if (!rows.length) throw new Error('Unknown learner');
    if (!enabled) {
      await client.query(`
        with stopped as (
          update journal.jobs set status = 'cancelled', lease_token = null, lease_until = null
          where learner_id = $1 and status in ('running','queued')
          returning learner_id, job_id, attempts
        )
        insert into journal.trace(learner_id, job_id, attempt, event)
        select learner_id, job_id, attempts, 'cancelled' from stopped`, [learnerId]);
    }
    return rows[0];
  });
}

export function usageTotals(migrator: Pool) {
  return transaction(migrator, async db => {
    await db.query('set local role journal_owner');
    const { rows: [totals] } = await db.query(`
      select count(*) as calls,
        count(*) filter (where outcome='unknown') as unknown,
        count(*) filter (where estimated_usd is null) as unpriced,
        sum(input_tokens) as input_tokens, sum(output_tokens) as output_tokens,
        sum(estimated_usd) as estimated_usd
      from journal.reply_usage`);
    return totals;
  });
}
