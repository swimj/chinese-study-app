import assert from 'node:assert/strict';
import { Pool } from 'pg';

export function database(role: string) {
  assert.equal(role, 'migrator');
  assert.equal(process.env.JOURNAL_DB_PASSWORD, 'private-migrator');
  assert.match(process.env.JOURNAL_TUNNEL_PORT ?? '', /^[1-9]\d*$/);
  return new Pool({ host: '127.0.0.1', port: Number(process.env.JOURNAL_TUNNEL_PORT),
    user: 'journal_migrator', database: 'journal', password: process.env.JOURNAL_DB_PASSWORD });
}
