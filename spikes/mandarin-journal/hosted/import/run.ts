import { isDeepStrictEqual } from 'node:util';
import type { Pool, PoolClient } from 'pg';
import { z } from 'zod';
import { serializeJournal } from '../../practice-storage.ts';
import { hostedRelease } from '../config.ts';
import { inventory, readSource, type Source } from '../source/reader.ts';
import { tables } from '../source/tables.ts';
import { versions } from '../storage/admin.ts';
import { insertSource } from '../storage/records.ts';
import { bind, transaction } from '../storage/transaction.ts';

type Options = { copy: string; manifest: string; learner: string; confirm: string; mode: 'load' | 'compare' };

// A learner's IDs and row order have meaning, including the order of receipts
// relative to a deletion. Preserve them under the new account's composite keys.
function prepare(source: Source) {
  const { rows, state } = source;
  rows.journal[0].body = serializeJournal({
    ...state,
    settings: { ...state.settings, timeZone: source.manifest.timeZone, pictures: 'off' },
    board: { ...state.board, deletedPieces: state.board.deletedPieces.filter(piece => piece.kind !== 'media') },
    media: [], mediaJobs: [], mediaDecisions: [],
  });
  // Copy the pending work itself. Only a process in the destination can own it.
  if (state.practice.pendingRecall?.grader) {
    delete state.practice.pendingRecall.grader;
    rows.practice_state[0].practice = JSON.stringify(state.practice);
  }
  for (const worker of rows.curation_worker) {
    worker.pid = worker.review_pid = null;
    worker.owner = worker.review_owner = null;
  }
  for (const span of rows.activity_spans) {
    if (span.ownerPid !== null && !span.finishedAt) span.outcome ??= 'interrupted';
    span.ownerPid = null;
  }
  for (const shadow of rows.activity_recall_shadows) shadow.ownerPid = null;
}

async function requireEmpty(db: PoolClient, owner: string) {
  const checks = [...tables, 'images', 'lookups', 'lookup_receipts', 'reading_previews', 'catalog'].map(table =>
    `select from journal."${table}" where learner_id=$1`);
  if ((await db.query(checks.join(' union all ') + ' limit 1', [owner])).rowCount)
    throw new Error('Populated destination');
}

// Compare the actual values before commit, independently of the insert path.
// JSON brings integer and real columns back as numbers (SQLite input was
// checked for safe integers). Opaque serialized fields remain exact strings.
async function compare(db: PoolClient, owner: string, source: Source) {
  for (const name of tables) {
    const result = await db.query(`
      select (to_jsonb(r) - 'learner_id' - 'ordinal') || jsonb_build_object('rowid', ordinal) as value
      from journal."${name}" r where learner_id=$1 order by ordinal`, [owner]);
    if (!isDeepStrictEqual(result.rows.map(r => r.value), source.rows[name])) throw new Error('Row comparison failed');
  }
  const { attachments, devNotes, lookups, catalog } = source.sidecars;
  for (const [kind, expected] of [['attachment', attachments], ['developer', devNotes]] as const) {
    const result = await db.query<{ id: string; bytes: Buffer }>(
      'select id, bytes from journal.images where learner_id=$1 and kind=$2', [owner, kind]);
    if (result.rowCount !== expected.size || result.rows.some(row => !expected.get(row.id)?.equals(row.bytes)))
      throw new Error('Image comparison failed');
  }
  if ((await db.query('select from journal.lookup_receipts where learner_id=$1 union all select from journal.reading_previews where learner_id=$1 limit 1', [owner])).rowCount)
    throw new Error('Unexpected hosted transport records');
  const decisions = await db.query<{ id: string; body: string }>(
    'select id, body from journal.lookups where learner_id=$1', [owner]);
  if (decisions.rowCount !== lookups.size || decisions.rows.some(
    row => !isDeepStrictEqual(lookups.get(row.id), JSON.parse(row.body)))) throw new Error('Lookup comparison failed');
  const entries = await db.query<{ body: string }>('select body from journal.catalog where learner_id=$1', [owner]);
  if (!isDeepStrictEqual(entries.rows.map(row => JSON.parse(row.body)), catalog ? [catalog] : []))
    throw new Error('Catalog comparison failed');
}

export async function runImport(pool: Pool, options: Options) {
  const owner = z.uuid().parse(options.learner);
  if (owner !== owner.toLowerCase() || options.confirm !== owner) throw new Error('Unconfirmed learner');
  // Read only the sealed bytes and a disposable duplicate. Validation, WAL
  // recovery and count reporting all happen before taking a database lock.
  const source = readSource(options.copy, options.manifest);
  const release = source.manifest.release;
  if (release.id !== (process.env.JOURNAL_LANGUAGE_RELEASE ?? hostedRelease.id) ||
      (release.id !== 'seed' && !isDeepStrictEqual(release, hostedRelease)))
    throw new Error('Wrong language release');
  const report = inventory(source);
  prepare(source);

  return transaction(pool, async db => {
    await bind(db, owner);
    const lock = await db.query('select current_user, journal.lock_import() as versions');
    if (lock.rows[0].current_user !== 'journal_importer' || !isDeepStrictEqual(lock.rows[0].versions, versions))
      throw new Error('Unexpected importer or migrations');
    const { rows: [account] } = await db.query<{
      operator: boolean; time_zone: string; initialized: boolean; import_digest: string | null;
    }>('select operator, time_zone, initialized, import_digest from journal.settings where learner_id=$1 for update', [owner]);
    if (!account || account.time_zone !== source.manifest.timeZone) throw new Error('Wrong learner time zone');
    if (!account.operator && (source.rows.dev_notes.length || source.sidecars.devNotes.size))
      throw new Error('Developer notes require an operator destination');
    if (account.import_digest !== null) {
      if (!account.initialized || account.import_digest !== source.manifestDigest) throw new Error('Different import');
    } else {
      if (options.mode !== 'load') throw new Error('No completed import');
      if (account.initialized) throw new Error('Populated destination');
      await requireEmpty(db, owner);
      await insertSource(db, owner, source.rows, source.sidecars);
      const receipt = await db.query(`
        update journal.settings set initialized=true, import_digest=$2 where learner_id=$1
        returning initialized, import_digest`, [owner, source.manifestDigest]);
      if (!receipt.rows[0]?.initialized || receipt.rows[0].import_digest !== source.manifestDigest)
        throw new Error('Receipt mismatch');
    }
    await compare(db, owner, source);
    return report;
  });
}
