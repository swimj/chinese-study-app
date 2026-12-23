import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import type { PoolClient } from 'pg';
import { createActivity } from '../../activity.ts';
import { initializeCuration } from '../../curation-worker.ts';
import { devNotes } from '../../dev-notes.ts';
import { initializeJournalStorage, storedZone } from '../../journal.ts';
import type { Projection } from '../../journal-storage.ts';
import { createRecordTables } from '../../record.ts';
import { initializeTeaching } from '../../teaching-events.ts';
import type { Sidecars } from '../source/sidecars.ts';
import { classification, type RawTables, type Table } from '../source/tables.ts';

// Only these compile-time descriptors can supply identifiers. Values, even
// source row numbers, always travel as parameters.
const relations = [
  ...classification.map(({ name, columns }) => ({ name, columns, keys: ['ordinal'] })),
  { name: 'images', columns: ['kind', 'id', 'bytes'], keys: ['kind', 'id'] },
  { name: 'lookups', columns: ['id', 'body'], keys: ['id'] },
  { name: 'lookup_receipts', columns: ['id', 'fingerprint', 'status', 'result'], keys: ['id'] },
  { name: 'reading_previews', columns: ['token', 'created_at', 'body'], keys: ['ordinal'] },
  { name: 'catalog', columns: ['body'], keys: [] },
];
type Relation = typeof relations[number];
const quote = (name: string) => '"' + name + '"';
const ordered = (table: Relation) => table.keys[0] === 'ordinal';
const names = (table: Relation) => ordered(table) ? ['ordinal', ...table.columns] : table.columns;
type Row = Record<string, SQLInputValue>;

async function write(client: PoolClient, owner: string, table: Relation, rows: Row[], insertOnly = false) {
  const fields = names(table);
  const conflict = insertOnly ? '' : ` on conflict (${['learner_id', ...table.keys].join()}) do update set ` +
    table.columns.map(key => `${quote(key)}=excluded.${quote(key)}`).join();
  for (let i = 0; i < rows.length; i += 500) {
    const params: SQLInputValue[] = [owner];
    const values = rows.slice(i, i + 500).map(row => '($1,' + fields.map(field => {
      const value = row[field === 'ordinal' ? 'rowid' : field];
      if (value === undefined) throw new Error('Missing column in ' + table.name);
      return '$' + params.push(value);
    }).join() + ')');
    await client.query(`insert into journal.${quote(table.name)} (learner_id,${fields.map(quote).join()})
      values ${values.join()}${conflict}`, params);
  }
}

export async function insertSource(client: PoolClient, owner: string, rows: RawTables, sidecars: Sidecars) {
  for (const table of relations) {
    switch (table.name) {
      case 'images':
        for (const [kind, images] of [['attachment', sidecars.attachments], ['developer', sidecars.devNotes]] as const)
          for (const [id, bytes] of images) await write(client, owner, table, [{ kind, id, bytes }], true);
        break;
      case 'lookups':
        await write(client, owner, table, Array.from(sidecars.lookups, ([id, row]) => ({ id, body: JSON.stringify(row) })), true);
        break;
      case 'reading_previews':
      case 'lookup_receipts': break; // These are hosted transport records.
      case 'catalog':
        if (sidecars.catalog) await write(client, owner, table, [{ body: JSON.stringify(sidecars.catalog) }], true);
        break;
      default:
        await write(client, owner, table, rows[table.name as Table], true);
    }
  }
}

function projectionSchema(db: DatabaseSync, zone: string) {
  // Run only the shared schema installers. Start recovery and model work
  // through openJournal *after* the private projection is complete.
  db.exec('PRAGMA temp_store=MEMORY; PRAGMA recursive_triggers=ON');
  initializeJournalStorage(db, zone);
  createActivity(db);
  devNotes(db);
  createRecordTables(db);
  initializeCuration(db);
  initializeTeaching(db);
  db.exec(`CREATE TABLE lookup_admissions(at TEXT NOT NULL, source TEXT NOT NULL, body_json TEXT NOT NULL);
    CREATE TABLE images(kind TEXT, id TEXT, bytes BLOB NOT NULL, PRIMARY KEY(kind,id));
    CREATE TABLE lookups(id TEXT PRIMARY KEY, body TEXT NOT NULL);
    CREATE TABLE lookup_receipts(id TEXT PRIMARY KEY, fingerprint TEXT, status INTEGER, result TEXT);
    CREATE TABLE reading_previews(token TEXT PRIMARY KEY, created_at TEXT NOT NULL, body TEXT NOT NULL);
    CREATE TABLE catalog(id INTEGER PRIMARY KEY CHECK(id=1), body TEXT NOT NULL);
    CREATE TEMP TABLE changed(relation TEXT, ordinal INTEGER);`);
  const known = new Set(relations.map(r => r.name));
  for (const { name } of db.prepare("select name from sqlite_schema where type='table'").all())
    if (!known.has(String(name))) throw new Error('Unmapped Journal table');
  for (const table of relations) {
    const columns = db.prepare(`pragma table_info(${quote(table.name)})`).all().map(c => c.name);
    if (table.name === 'catalog') columns.shift();
    if (columns.sort().join() !== [...table.columns].sort().join())
      throw new Error('Unmapped Journal column in ' + table.name);
  }
}

export async function hydrate(client: PoolClient, owner: string, zone: string, initialized: boolean): Promise<Projection> {
  const db = new DatabaseSync(':memory:');
  try {
    projectionSchema(db, zone);
    if (initialized) {
      db.exec('BEGIN; PRAGMA defer_foreign_keys=ON; DELETE FROM journal; DELETE FROM practice_state; DELETE FROM curation_worker;');
      for (const table of relations) {
        // SQLite maintains this small counter table while restoring rowids.
        if (table.name === 'sqlite_sequence') db.exec('DELETE FROM sqlite_sequence');
        const fields = names(table);
        const sql = `select ${fields.map(quote).join()} from journal.${quote(table.name)}
          where learner_id=$1 ${ordered(table) ? 'order by ordinal' : ''}`;
        const insert = db.prepare(`insert into ${quote(table.name)} (${fields.map(f => f === 'ordinal' ? 'rowid' : quote(f)).join()})
          values (${fields.map(() => '?').join()})`);
        // Limit temporary pg wire buffers while copying large JPEGs.
        const images = table.name === 'images';
        if (images) await client.query('declare pictures no scroll cursor for ' + sql, [owner]);
        for (;;) {
          const result = images ? await client.query<Row>('fetch forward 8 from pictures')
            : await client.query<Row>(sql, [owner]);
          for (const row of result.rows) insert.run(...fields.map(key =>
            table.name === 'sqlite_sequence' && key === 'seq' ? Number(row[key]) : row[key]));
          if (!images || result.rows.length < 8) break;
        }
        if (images) await client.query('close pictures');
      }
      db.exec('COMMIT');
      if (storedZone(db) !== zone) throw new Error('Inconsistent learning zone');
    }
    // Write tracking belongs to the same transaction as the rule that
    // changed the row. ROLLBACK discards the markers too.
    for (const { name } of relations) {
      if (name === 'sqlite_sequence') continue;
      for (const [event, ref] of [['insert', 'new'], ['update', 'new'], ['delete', 'old']]) {
        db.exec(`create temp trigger track_${name}_${event} after ${event} on ${quote(name)}
          begin insert into changed values ('${name}', ${ref}.rowid); end;`);
      }
      if (!initialized) db.exec(`insert into changed select '${name}', rowid from ${quote(name)}`);
    }
    // No PID from a former owner (including a container with the same PID)
    // can still own work once we hold the PostgreSQL advisory lock.
    db.exec(`UPDATE curation_worker SET pid=NULL,owner=NULL,review_pid=NULL,review_owner=NULL
        WHERE pid IS NOT NULL OR review_pid IS NOT NULL;
      UPDATE activity_spans SET "ownerPid"=NULL,outcome=coalesce(outcome,'interrupted') WHERE "ownerPid" IS NOT NULL;
      UPDATE activity_recall_shadows SET "ownerPid"=NULL WHERE "ownerPid" IS NOT NULL;
      UPDATE practice_state SET practice=json_remove(practice,'$.pendingRecall.grader')
        WHERE json_type(practice,'$.pendingRecall.grader') IS NOT NULL;`);
    return { db, lookupRevision: 0n };
  } catch (error) {
    db.close();
    throw error;
  }
}

// Take a consistent batch synchronously. No JS callback can interleave a
// second action until the batch has detached. A failed PostgreSQL commit
// must discard the entire projection and reopen from the previous commit.
export function detach({ db }: Projection) {
  if (db.isTransaction) throw new Error('Cannot publish an unfinished transaction');
  const touched = new Set(db.prepare('select distinct relation from changed').all().map(row => row.relation));
  if (!touched.size) return;
  const batch: { table: Relation; rows: Row[]; removed: SQLInputValue[] }[] = [];
  for (const table of relations) {
    const name = table.name;
    if (name === 'sqlite_sequence') {
      if (['events','targets','dev_notes','curation_passes'].some(t => touched.has(t)))
        batch.push({ table, rows: db.prepare('select rowid as rowid,* from sqlite_sequence').all(), removed: [] });
      continue;
    }
    if (!touched.has(name)) continue;
    const rows = db.prepare(`select rowid as rowid,* from ${quote(name)}
      where rowid in (select ordinal from changed where relation=?)`).all(name);
    const removed = db.prepare(`select distinct ordinal from changed where relation=?
      and not exists (select 1 from ${quote(name)} where rowid=changed.ordinal)`).all(name).map(row => row.ordinal);
    if (!ordered(table) && removed.length) throw new Error('Unexpected sidecar deletion');
    batch.push({ table, rows, removed });
  }
  db.exec('delete from changed');
  const zone = touched.has('journal') ? storedZone(db) : undefined;
  return async (client: PoolClient, owner: string) => {
    for (const { table, rows, removed } of batch) {
      if (removed.length) await client.query(`delete from journal.${quote(table.name)}
        where learner_id=$1 and ordinal=any($2::bigint[])`, [owner, removed]);
      await write(client, owner, table, rows);
    }
    if (zone) await client.query('update journal.settings set initialized=true, time_zone=$2 where learner_id=$1', [owner, zone]);
  };
}
