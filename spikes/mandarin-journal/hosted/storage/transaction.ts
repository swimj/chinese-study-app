import type { Pool, PoolClient } from 'pg';

export type Identity = Readonly<{ learnerId: string; generation: number }>;
// A JSON object cannot accidentally satisfy the scope contract.
const source = Symbol('journal scope');
export type RequestScope = Identity & { readonly [source]: 'request'; readonly sessionId?: string };
export type WorkerScope = Identity & { readonly [source]: 'worker' };

export class AccessDenied extends Error {}

// The caller supplies the server's verified binding, never fields from the save body.
// Authorization is checked again under lock for every operation.
export function verifiedRequest(binding: Identity, sessionId?: string): RequestScope {
  return Object.freeze({ [source]: 'request' as const, sessionId, learnerId: binding.learnerId, generation: binding.generation });
}

export async function queue(pool: Pool): Promise<WorkerScope[]> {
  const { rows } = await pool.query<Identity>(
    'select learner_id as "learnerId", generation from journal.work_queue()');
  return rows.map(row => Object.freeze({ ...row, [source]: 'worker' as const }));
}

export async function transaction<T>(pool: Pool, run: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  let reusable = false;
  try {
    await client.query('begin');
    const result = await run(client);
    const end = await client.query('commit');
    if (end.command !== 'COMMIT') throw new Error('Transaction aborted');
    reusable = true;
    return result;
  } catch (error) {
    try {
      await client.query('rollback');
      reusable = true;
    } catch {
      // A broken connection must never be handed to another learner.
    }
    throw error;
  } finally {
    client.release(!reusable);
  }
}

export async function bind(client: PoolClient, learnerId: string) {
  await client.query("select set_config('journal.learner_id', $1, true)", [learnerId]);
}

export function scoped<T>(pool: Pool, scope: RequestScope | WorkerScope,
                          run: (client: PoolClient, learnerId: string) => Promise<T>) {
  if (!scope?.[source]) throw new AccessDenied();
  const { learnerId, generation } = scope;
  if (!learnerId || !Number.isSafeInteger(generation)) throw new AccessDenied();
  return transaction(pool, async client => {
    await bind(client, learnerId);
    const { rows } = await client.query<{ allowed: boolean }>(
      'select journal.authorize($1) as allowed', [generation]);
    if (!rows[0].allowed) throw new AccessDenied();
    if (scope[source] === 'request' && scope.sessionId !== undefined) {
      const session = await client.query<{ open: boolean }>(
        'select journal.session_open($1) as open', [scope.sessionId]);
      if (!session.rows[0].open) throw new AccessDenied();
    }
    return run(client, learnerId);
  });
}
