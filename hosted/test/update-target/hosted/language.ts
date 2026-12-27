import assert from 'node:assert/strict';
import type { Pool, PoolClient } from 'pg';

const identity = { id: 'fixture', digest: 'a'.repeat(64) };
export const hostedManifest = () => ({ identity });

export async function install(db: Pool | PoolClient) {
  await db.query("insert into dictionary.forms values ($1, '字') on conflict do nothing", [identity.digest]);
  await db.query("insert into dictionary.senses values ($1, 'character') on conflict do nothing", [identity.digest]);
}

export async function loadEntries(db: Pool | PoolClient) {
  const args = [identity.digest];
  assert.deepEqual((await db.query('select form from dictionary.forms where release_digest=$1', args)).rows,
    [{ form: '字' }]);
  assert.deepEqual((await db.query('select label from dictionary.senses where release_digest=$1', args)).rows,
    [{ label: 'character' }]);
}
