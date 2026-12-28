import { isDeepStrictEqual } from 'node:util';
import type { Pool, PoolClient } from 'pg';
import { z } from 'zod';
import { serializeJournal } from '../../src/storage/practice-storage.ts';
import { hostedRelease } from '../config.ts';
import { inventory, readSource, type Source } from '../source/reader.ts';
import { names } from '../storage/relations.ts';
import { versions } from '../storage/admin.ts';
import { hydrate } from '../storage/records.ts';
import { insertSource, translate } from './translate.ts';
import { bind, transaction } from '../storage/transaction.ts';

// Only fixed messages and schema-owned collection names may cross the
// rehearsal boundary. Driver errors and record validation errors stay private.
export class ImportRefusal extends Error {}

type Options = { copy: string; manifest: string; learner: string; confirm: string; mode: 'load' | 'compare' };

// A learner's IDs and row order have meaning, including the order of receipts
// relative to a deletion. Preserve them under the new account's composite keys.
function prepare(source: Source) {
  const { rows, state } = source;
  rows.journal[0].body = serializeJournal({
    ...state,
    settings: { ...state.settings, timeZone: source.manifest.timeZone },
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
  const checks = [...names, 'images', 'lookup_receipts'].map(
    (table) => `select from journal."${table}" where learner_id=$1`,
  );
  if ((await db.query(checks.join(' union all ') + ' limit 1', [owner])).rowCount)
    throw new ImportRefusal('Populated destination');
}

// Re-read using the application decoder. Compare every logical collection
// (including empty ones) and each byte of both sets of images before commit.
async function compare(client: PoolClient, owner: string, source: Source) {
  const expected = translate(source.rows, source.sidecars);
  const { db } = await hydrate(client, owner, source.manifest.timeZone, true);
  for (const name of Object.keys(expected.rows) as (keyof typeof expected.rows)[]) {
    if (!isDeepStrictEqual(db.rows[name], expected.rows[name])) throw new ImportRefusal('Evidence comparison failed: ' + name);
  }
  for (const key of Object.keys(expected) as (keyof typeof expected)[]) {
    if (key === 'dirty' || key === 'isOpen' || key === 'rows') continue;
    if (!isDeepStrictEqual(expected[key], db[key]))
      throw new ImportRefusal(key === 'lookups' ? 'Lookup comparison failed' : 'Journal comparison failed: ' + key);
  }
}

export async function runImport(pool: Pool, options: Options) {
  return (await executeImport(pool, options)).report;
}

export async function executeImport(pool: Pool, options: Options) {
  const owner = z.uuid().parse(options.learner);
  if (owner !== owner.toLowerCase() || options.confirm !== owner) throw new ImportRefusal('Unconfirmed learner');
  // Read only the sealed bytes and a disposable duplicate. Validation, WAL
  // recovery and count reporting all happen before taking a database lock.
  const source = readSource(options.copy, options.manifest);
  const release = source.manifest.release;
  if (
    release.id !== (process.env.JOURNAL_LANGUAGE_RELEASE ?? hostedRelease.id) ||
    (release.id !== 'seed' && !isDeepStrictEqual(release, hostedRelease))
  )
    throw new ImportRefusal('Wrong language release');
  const report = inventory(source);
  prepare(source);

  return transaction(pool, async (db) => {
    await bind(db, owner);
    const lock = await db.query('select current_user, journal.lock_import() as versions');
    if (lock.rows[0].current_user !== 'journal_importer' || !isDeepStrictEqual(lock.rows[0].versions, versions))
      throw new ImportRefusal('Unexpected importer or migrations');
    const {
      rows: [account],
    } = await db.query<{
      operator: boolean;
      time_zone: string;
      initialized: boolean;
      import_digest: string | null;
    }>('select operator, time_zone, initialized, import_digest from journal.settings where learner_id=$1 for update', [
      owner,
    ]);
    if (!account || account.time_zone !== source.manifest.timeZone) throw new ImportRefusal('Wrong learner time zone');
    if (!account.operator && (source.rows.dev_notes.length || source.sidecars.devNotes.size))
      throw new ImportRefusal('Developer notes require an operator destination');
    if (account.import_digest !== null) {
      if (!account.initialized || account.import_digest !== source.manifestDigest) throw new ImportRefusal('Different import');
    } else {
      if (options.mode !== 'load') throw new ImportRefusal('No completed import');
      if (account.initialized) throw new ImportRefusal('Populated destination');
      await requireEmpty(db, owner);
      await insertSource(db, owner, source.rows, source.sidecars);
      const receipt = await db.query(
        `
        update journal.settings set initialized=true, import_digest=$2 where learner_id=$1
        returning initialized, import_digest`,
        [owner, source.manifestDigest],
      );
      if (!receipt.rows[0]?.initialized || receipt.rows[0].import_digest !== source.manifestDigest)
        throw new ImportRefusal('Receipt mismatch');
    }
    await compare(db, owner, source);
    return { report, digest: source.manifestDigest, inserted: account.import_digest === null };
  });
}
