import { isDeepStrictEqual } from 'node:util';
import type { Pool, PoolClient } from 'pg';
import { z } from 'zod';
import { checkLanguageRelease, hostedRelease } from '../config.ts';
import { inventory, readSource, type Source } from '../source/reader.ts';
import { versions } from '../storage/admin.ts';
import { bind, transaction } from '../storage/transaction.ts';
import { compareRows, mappings, type Area, type Counts } from './area.ts';
import { foundation } from './foundation.ts';
import { conversations, conversationTables } from './conversations.ts';
import { board, boardTables } from './board.ts';
import { readings, readingTables } from './readings.ts';

const converter = 'readings-v4';
const areas: Area[] = [foundation, board, readings, conversations];
const deferredTables = ['reading_previews','jobs','interpretations','trace','lookups','wrong_flags','growth'];
const loadedTables = [...readingTables, ...conversationTables, ...boardTables, 'attachments','originals','pieces','encounters','actions','action_encounters','receipts','import_ids'];

export const destinationTables = [...loadedTables, ...deferredTables, 'imports', 'settings'];

async function requireEmpty(db: PoolClient, owner: string, tables: string[]) {
  for (const table of tables) {
    const result = await db.query(`select learner_id from journal.${table} where learner_id=$1 limit 1`, [owner]);
    if (result.rowCount) throw new Error('Populated destination');
  }
}

function report(source: Source, plans: ReturnType<Area>[]) {
  const { journal, tables, sidecars, outstanding, unknown: historical, exclusions, unreferenced } = inventory(source);
  const loaded: Counts = {}, unknown: Counts = { ...historical };
  for (const plan of plans) {
    Object.assign(loaded, plan.loaded);
    Object.assign(unknown, plan.unknown);
  }
  // Physical table counts overlap the logical collections in the journal blob.
  const physical: Counts = { receipts: loaded.receipts, reading_import_receipts: loaded.readingReceipts };
  const waitingTables = Object.fromEntries(Object.entries(tables)
    .filter(([, t]) => t.category !== 'rebuildable')
    .map(([name, t]) => [name, t.rows - (physical[name] ?? 0)]));
  const remaining = Object.fromEntries(Object.entries(journal).filter(([name, total]) => {
    const converted = name === 'hiddenPieces' ? loaded.hiddenPieces + loaded.hiddenItems : loaded[name];
    if (converted === undefined) return true;
    if (converted !== total) throw new Error('Incomplete journal area');
    return false;
  }));
  return {
    foundation: plans[0].loaded, board: plans[1].loaded, readings: plans[2].loaded, conversations: plans[3].loaded,
    held: outstanding, unknown, exclusions, unreferenced,
    waiting: {
      tables: waitingTables,
      journal: remaining,
      sidecars: { ...sidecars, attachments: sidecars.attachments - loaded.attachments },
    },
  };
}

type Options = { copy: string; manifest: string; learner: string; confirm: string; mode: 'load' | 'compare' };

export async function runImport(pool: Pool, options: Options) {
  const owner = z.uuid().parse(options.learner);
  if (owner !== owner.toLowerCase() || options.confirm !== owner) throw new Error('Unconfirmed learner');
  checkLanguageRelease();
  const source = readSource(options.copy, options.manifest);
  if (!isDeepStrictEqual(source.manifest.release, hostedRelease)) throw new Error('Wrong language release');

  const { ids, resolve } = mappings(owner);
  const plans = areas.map(area => area(source, resolve));
  const counts = report(source, plans);
  const binding = { manifest_digest: source.manifestDigest, converter, migrations: versions,
    language_release: hostedRelease, report: counts };

  return transaction(pool, async db => {
    await bind(db, owner);
    const lock = await db.query('select current_user, journal.lock_import() as versions');
    if (lock.rows[0].current_user !== 'journal_importer' || !isDeepStrictEqual(lock.rows[0].versions, versions)) {
      throw new Error('Unexpected importer or migrations');
    }
    const receipt = async () => (await db.query(`
      select manifest_digest,converter,migrations,language_release,report from journal.imports where learner_id=$1`,
    [owner])).rows[0];
    const prior = await receipt();
    if (prior) {
      if (!isDeepStrictEqual(prior, binding)) throw new Error('Different import');
    } else {
      if (options.mode !== 'load') throw new Error('No completed import');
      await requireEmpty(db, owner, [...loadedTables, ...deferredTables]);
      for (const entry of ids.values()) {
        await db.query('insert into journal.import_ids values ($1,$2,$3,$4)',
          [owner, entry.kind, entry.source_id, entry.hosted_id]);
      }
      for (const plan of plans) await plan.load(db, owner);
    }

    const actual = await db.query('select kind,source_id,hosted_id from journal.import_ids where learner_id=$1', [owner]);
    compareRows([...ids.values()], actual.rows, row => row.hosted_id);
    for (const plan of plans) await plan.compare(db, owner);
    await requireEmpty(db, owner, deferredTables);
    if (!prior) {
      await db.query('insert into journal.imports values ($1,$2,$3,$4,$5,$6)',
        [owner, binding.manifest_digest, converter, versions, hostedRelease, counts]);
      if (!isDeepStrictEqual(await receipt(), binding)) throw new Error('Receipt mismatch');
    }
    return counts;
  });
}
