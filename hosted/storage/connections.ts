import { randomUUID } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { newConnectionToken, tokenHash } from '../../src/server/connection-token.ts';
import { AccessDenied, bind, transaction, verifiedRequest, type Identity } from './transaction.ts';

export const operatorConnection = 'sm_operator';
export type Operation = 'save_learning_moment' | 'import_article' | typeof operatorConnection;

async function requireOperator(db: PoolClient, learner: string) {
  const result = await db.query('select from journal.settings where learner_id=$1 and operator', [learner]);
  if (!result.rowCount) throw new AccessDenied('Expected an operator journal');
}

export function createConnection(pool: Pool, learner: string, operation: Operation, save?: (token: string) => void) {
  return transaction(pool, async db => {
    await db.query('set local role journal_owner');
    if (operation === operatorConnection) {
      await bind(db, learner);
      await requireOperator(db, learner);
    }
    const id = randomUUID(), token = newConnectionToken();
    const result = await db.query(`
      insert into control.connections (learner_id, id, operation, token_hash)
      select learner_id, $2, $3, $4 from control.learners where learner_id=$1 and enabled`,
      [learner, id, operation, tokenHash(token)]);
    if (!result.rowCount) throw new Error('Expected an enabled learner');
    save?.(token); // Roll back issuance if the private file cannot be created.
    return { id, token };
  });
}

export function listConnections(pool: Pool, learner: string) {
  return transaction(pool, async db => {
    await db.query('set local role journal_owner');
    const { rows } = await db.query<{ id: string; operation: Operation; created_at: Date; revoked_at: Date | null }>(
      'select id, operation, created_at, revoked_at from control.connections where learner_id=$1 order by created_at',
      [learner]);
    return rows;
  });
}

export function revokeConnection(pool: Pool, learner: string, id: string) {
  return transaction(pool, async db => {
    await db.query('set local role journal_owner');
    const result = await db.query(`update control.connections set revoked_at = coalesce(revoked_at, now())
      where learner_id=$1 and id=$2`, [learner, id]);
    if (!result.rowCount) throw new Error('Unknown connection for this learner');
  });
}

export async function resolveConnection(pool: Pool, hash: Buffer, operation: Operation) {
  async function resolve(db: Pool | PoolClient) {
    const { rows } = await db.query<Identity>(
      'select learner_id as "learnerId", generation from journal.resolve_connection($1, $2)', [hash, operation]);
    if (!rows.length) throw new AccessDenied();
    return rows[0];
  }
  const scope = verifiedRequest(await resolve(pool));
  return {
    scope,
    async check(db: PoolClient) {
      const current = await resolve(db);
      if (current.learnerId !== scope.learnerId || current.generation !== scope.generation) throw new AccessDenied();
      if (operation === operatorConnection) await requireOperator(db, scope.learnerId);
    },
  };
}
