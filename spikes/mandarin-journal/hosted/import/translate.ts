import type { PoolClient } from 'pg';
import type { RawTables } from '../source/tables.ts';
import type { Sidecars } from '../source/sidecars.ts';
import { fresh, recordNames } from '../storage/journal.ts';
import { insertJournal } from '../storage/records.ts';

// Only the offline adapter knows the legacy split between the journal,
// practice and adjacent files. Row order is material. SQLite addresses aren't.
export function translate(rows: RawTables, sidecars: Sidecars) {
  const db = fresh('UTC');
  for (const name of recordNames) {
    for (const { rowid, ...row } of rows[name]) (db.rows[name] as object[]).push(row);
  }
  db.journal = JSON.parse(rows.journal[0].body);
  db.journalRevision = rows.journal[0].revision;
  const practice = rows.practice_state[0];
  db.practiceRevision = practice.revision;
  db.practice = JSON.parse(practice.practice);
  db.practiceTime = JSON.parse(practice.practice_time);
  db.pending = JSON.parse(practice.pending);
  db.notice = practice.notice;
  db.attempts = rows.practice_attempts.map((a) => JSON.parse(a.body));
  db.rows.curation_worker[0].compared = rows.curation_worker[0]?.compared ?? null;
  for (const key of Object.keys(db.highWater) as (keyof typeof db.highWater)[]) {
    const sequence = rows.sqlite_sequence.find((s) => s.name === key)?.seq ?? 0;
    db.highWater[key] = rows[key].reduce((n, row) => Math.max(n, 'seq' in row ? row.seq : row.id), sequence);
  }
  for (const [id, bytes] of sidecars.attachments) db.images.set('attachment/' + id, bytes);
  for (const [id, bytes] of sidecars.devNotes) db.images.set('developer/' + id, bytes);
  // The local reader treats a missing catalog and a v1 file with no
  // entries or receipts identically. Both produce zero PostgreSQL rows.
  const catalog = sidecars.catalog;
  if (catalog && (catalog.entries.length || catalog.receipts.length)) db.catalog = catalog;
  db.lookups = sidecars.lookups;
  return db;
}

export async function insertSource(client: PoolClient, owner: string, rows: RawTables, sidecars: Sidecars) {
  await insertJournal(client, owner, translate(rows, sidecars));
}
