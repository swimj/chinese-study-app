import type { Pool, PoolClient } from 'pg';
import { AccessDenied, scoped, type RequestScope } from './transaction.ts';

// Serialize each browser check with logout and disablement. A successful
// admission leaves only the learner and generation on the accepted work.
// Check the browser again at delivery, independently of the save commit.
export function checkSession(pool: Pool, scope: RequestScope, sid: string) {
  return scoped(pool, scope, db => requireSession(db, sid));
}

export async function requireSession(db: PoolClient, sid: string) {
  const { rows } = await db.query<{ open: boolean }>('select journal.session_open($1) as open', [sid]);
  if (!rows[0].open) throw new AccessDenied();
}

export function signOut(pool: Pool, scope: RequestScope, sid: string) {
  return scoped(pool, scope, db => db.query('select journal.sign_out($1)', [sid]));
}
