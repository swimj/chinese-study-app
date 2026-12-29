import { readFile } from 'node:fs/promises';
import type { Pool } from 'pg';
import { bind, transaction, type Identity } from './transaction.ts';

const sql = (name: string) => readFile(new URL(name, import.meta.url), 'utf8');

export async function bootstrap(admin: Pool) {
  const setup = await sql('bootstrap.sql');
  await transaction(admin, async client => { await client.query(setup); });
}

export const versions = ['001_journal','002_domain','003_language','004_content','005_connections','006_dev_reports',
  '007_learner_access'];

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
                          options: { account?: { issuer: string; subject: string }; operator?: boolean;
                            enabled?: boolean; synthetic?: boolean } = {}): Promise<Identity> {
  const { account, operator = false, enabled = true, synthetic = false } = options;
  new Intl.DateTimeFormat('en', { timeZone });
  return transaction(migrator, async client => {
    await client.query('set local role journal_owner');
    await bind(client, learnerId);
    const { rows } = await client.query<Identity>(`
      insert into control.learners(learner_id, issuer, subject, enabled) values ($1, $2, $3, $4)
      returning learner_id as "learnerId", generation`, [learnerId, account?.issuer, account?.subject, enabled]);
    await client.query('insert into journal.settings (learner_id,time_zone,operator,synthetic) values ($1, $2, $3, $4)',
      [learnerId, timeZone, operator, synthetic]);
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
    return rows[0];
  });
}

export function collectThrough(pool: Pool, learner: string, through: number, apply: boolean,
                               preview: (count: number) => void) {
  return transaction(pool, async db => {
    await db.query('set local role journal_owner');
    await bind(db, learner);
    const operator = await db.query(`select from control.learners l join journal.settings s using(learner_id)
      where learner_id=$1 and s.operator for update of l`, [learner]);
    if (!operator.rowCount) throw new Error('Expected an operator journal');
    const pending = 'learner_id=$1 and id <= $2 and collected_at is null';
    const { rows } = await db.query<{ count: number }>(
      'select count(*)::int from journal.dev_notes where ' + pending, [learner, through]);
    preview(rows[0].count);
    if (apply) await db.query('update journal.dev_notes set collected_at=now() where ' + pending, [learner, through]);
  });
}
