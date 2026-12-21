import { isDeepStrictEqual } from 'node:util';
import type { PoolClient } from 'pg';
import { sha256 } from '../source/manifest.ts';
import type { boardTables } from './board.ts';
import type { conversationTables } from './conversations.ts';
import type { readingTables } from './readings.ts';
import type { Source } from '../source/reader.ts';

// UUIDv8 with a domain-separated SHA-256 payload. Never normalize local keys.
export function hostedId(owner: string, kind: string, source: string) {
  if (!source || typeof source !== 'string') throw new Error('Missing source key');
  const hex = sha256(Buffer.from(JSON.stringify(['journal/v1', owner, kind, source])));
  const variant = (8 | (parseInt(hex[16], 16) & 3)).toString(16);
  return [hex.slice(0,8), hex.slice(8,12), '8' + hex.slice(13,16),
    variant + hex.slice(17,20), hex.slice(20,32)].join('-');
}

export type Resolve = (kind: string, source: string) => string;
export function mappings(owner: string) {
  const ids = new Map<string, { kind: string; source_id: string; hosted_id: string }>();
  const resolve: Resolve = (kind, source_id) => {
    const hosted_id = hostedId(owner, kind, source_id);
    const prior = ids.get(hosted_id);
    if (prior && (prior.source_id !== source_id || prior.kind !== kind)) throw new Error('ID collision');
    ids.set(hosted_id, { kind, source_id, hosted_id });
    return hosted_id;
  };
  return { ids, resolve };
}

export type Counts = Record<string, number>;
export type Area = (source: Source, resolve: Resolve) => {
  loaded: Counts;
  unknown: Counts;
  load: (client: PoolClient, owner: string) => Promise<void>;
  compare: (client: PoolClient, owner: string) => Promise<void>;
};

// Keying both sides (including composite edge keys) accounts for extras,
// omissions, duplicate keys and rewiring without relying on SQL row order.
export function compareRows<T>(expected: T[], actual: T[], key: (row: T) => string) {
  const index = (rows: T[]) => new Map(rows.map(row => [key(row), row]));
  const left = index(expected), right = index(actual);
  if (left.size !== expected.length || right.size !== actual.length || !isDeepStrictEqual(left, right)) {
    throw new Error('Comparison failed');
  }
}

// Only fixed table names enter SQL. Load complete rows, then read every
// column back independently, including nullable links and ordered arrays.
export function relation<Row extends object>(
  table: typeof boardTables[number] | typeof conversationTables[number] | typeof readingTables[number], rows: Row[], key: (row: Row) => string,
) {
  return {
    async load(db: PoolClient, owner: string) {
      await db.query(`insert into journal.${table}
        select * from jsonb_populate_recordset(null::journal.${table}, $1::jsonb)`,
      [JSON.stringify(rows.map(row => ({ ...row, learner_id: owner })))]);
    },
    async compare(db: PoolClient, owner: string) {
      const actual = await db.query<{ value: Row }>(
        `select to_jsonb(t) - 'learner_id' as value from journal.${table} t where learner_id=$1`, [owner]);
      compareRows(rows, actual.rows.map(r => r.value), key);
    },
  };
}
