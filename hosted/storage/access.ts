import type { Pool, PoolClient } from 'pg';
import { validZone } from '../../src/practice/day.ts';
import { requireSession } from './sessions.ts';
import { AccessDenied, scoped, type RequestScope } from './transaction.ts';

export async function hasIdentity(pool: Pool, issuer: string, subject: string) {
  const { rows } = await pool.query<{ bound: boolean }>(
    'select journal.has_identity($1,$2) as bound', [issuer, subject]);
  return rows[0].bound;
}

// Never update an existing binding, even if it appeared while we were checking
// Clerk. The caller resolves an enabled account again after a racing insert.
export async function openLearner(db: Pool | PoolClient, issuer: string, subject: string, zone?: string) {
  const timeZone = zone && /^[A-Za-z][A-Za-z0-9_+/-]{0,63}$/.test(zone) && validZone(zone) ? zone : 'UTC';
  const { rows } = await db.query<{ created: boolean }>(
    'select journal.open_learner($1,$2,$3) as created', [issuer, subject, timeZone]);
  return rows[0].created;
}

export type Account = {
  subject: string; generation: number; enabled: boolean; kind: 'operator' | 'synthetic' | 'reserved' | 'learner';
};

// Recheck the operator and session under lock after any external calls.
export function operatorAccounts(pool: Pool, scope: RequestScope, sid: string, issuer: string) {
  function asOperator<T>(run: (db: PoolClient) => Promise<T>) {
    return scoped(pool, scope, async (db, id) => {
      await requireSession(db, sid);
      if (!(await db.query('select from journal.settings where learner_id=$1 and operator', [id])).rowCount)
        throw new AccessDenied();
      return run(db);
    });
  }
  return {
    list: (subjects: string[]) => asOperator(async db => {
      const { rows } = await db.query<Account>('select * from journal.learner_access($1)', [subjects]);
      return new Map(rows.map(account => [account.subject, account]));
    }),
    open: (subject: string) => asOperator(db => openLearner(db, issuer, subject)),
    setAccess: (account: Account, enabled: boolean) => asOperator(async db => {
      const { rows } = await db.query<{ changed: boolean }>('select journal.set_learner_access($1,$2,$3) as changed',
        [account.subject, account.generation, enabled]);
      return rows[0].changed;
    }),
  };
}
