// Offline operator only. No web app, worker, openJournal or provider.
import { randomUUID } from 'node:crypto';
import { realpathSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import type { Pool } from 'pg';
import { learningDay } from '../../src/practice/day.ts';
import { practiceAdmission, practicePriorities } from '../../src/journal.ts';
import { lookupOutcomes } from '../../src/intake/lookup-admission.ts';
import { collectLookups, readingEvidence } from '../../src/reading/lookup-encounters.ts';
import type { Ranked } from '../../src/practice/priority.ts';
import { database } from '../config.ts';
import { SourceError } from '../source/errors.ts';
import { inside, verifiedFiles } from '../source/manifest.ts';
import { inventory, readSource } from '../source/reader.ts';
import { readDatabase } from '../source/sqlite.ts';
import { provision } from '../storage/admin.ts';
import { hydrate } from '../storage/records.ts';
import { bind, transaction } from '../storage/transaction.ts';
import { executeImport, ImportRefusal } from './run.ts';

class Refusal extends Error {}

// Compare the obligations themselves, before any deck limits or preparation.
// IDs and due dates stay in memory. Equal totals alone can hide substitutions.
function dueWork(states: Ranked[], today: string) {
  const due = new Map<number, { kind: string; day: string | null; event?: string }>();
  for (const { target, stage, life, comparisonRecall } of states) {
    if (stage) {
      if (!life?.due) throw new Refusal('Missing recall due date');
      due.set(target.id, { kind: stage, day: life.due });
    } else if (comparisonRecall && comparisonRecall.due <= today)
      due.set(target.id, { kind: 'comparison', day: comparisonRecall.due, event: comparisonRecall.eventId });
  }
  return due;
}

function check(copy: string, manifest: string) {
  const source = readSource(copy, manifest);
  const { encounters } = collectLookups(source.sidecars.lookups.values(), false);
  return { report: inventory(source), zone: source.manifest.timeZone, digest: source.manifestDigest,
    outcomes: lookupOutcomes(encounters, source.lookupReviews) };
}

function localDue(copy: string, manifest: string, checked: ReturnType<typeof check>, now: Date) {
  const { files, root, manifestDigest } = verifiedFiles(copy, manifest);
  if (manifestDigest !== checked.digest) throw new Refusal('Changed seal');
  return readDatabase(root, files, db => dueWork(
    practicePriorities(db, now, checked.zone, checked.outcomes).states(), learningDay(now, checked.zone)));
}

export async function rehearse(pool: Pool, learner: string, set: string, now = new Date()) {
  const copy = join(set, 'copy'), manifest = join(set, 'manifest.json');
  const checked = check(copy, manifest);
  const expected = localDue(copy, manifest, checked, now);
  const steps = [];
  for (const mode of ['load', 'compare', 'load'] as const) {
    const start = performance.now();
    const result = await executeImport(pool, { mode, copy, manifest, learner, confirm: learner });
    if (result.digest !== checked.digest || !isDeepStrictEqual(result.report, checked.report))
      throw new Refusal('Seal or inventory changed');
    if (steps.length && result.inserted) throw new Refusal('Unexpected repeat write');
    steps.push({ mode, result: result.inserted ? 'imported' : 'verified only', ms: Math.round(performance.now() - start) });
  }

  const actual = await transaction(pool, async client => {
    await bind(client, learner);
    await client.query('select journal.lock_import()');
    const { rows: [settings] } = await client.query(
      'select time_zone, import_digest from journal.settings where learner_id=$1', [learner]);
    if (settings.time_zone !== checked.zone || settings.import_digest !== checked.digest)
      throw new Refusal('Destination changed');
    const workspace = await hydrate(client, learner, settings.time_zone, true);
    const admission = practiceAdmission(workspace.db, readingEvidence(workspace));
    const states = practicePriorities(workspace.db, now, undefined, admission.outcomes).states();
    return dueWork(states, learningDay(now, settings.time_zone));
  });
  if (!isDeepStrictEqual(actual, expected)) throw new Refusal('Due work differs');
  return { steps, inventoriesMatch: true, dueWorkMatches: true, due: actual.size, inventory: checked.report };
}

async function account(pool: Pool) {
  return transaction(pool, async client => {
    await client.query('set local role journal_owner');
    const { rows } = await client.query(`select learner_id, enabled, issuer, subject from control.learners`);
    const [user] = rows;
    if (rows.length !== 1 || user.enabled || user.issuer !== null || user.subject !== null)
      throw new Refusal('Expected one disabled unbound account');
    await bind(client, user.learner_id);
    const { rows: [settings] } = await client.query('select operator, synthetic from journal.settings where learner_id=$1',
      [user.learner_id]);
    if (!settings?.operator || settings.synthetic) throw new Refusal('Expected a non-synthetic operator');
    return String(user.learner_id);
  });
}

function summary(result: Awaited<ReturnType<typeof rehearse>>) {
  const { steps, inventoriesMatch, dueWorkMatches, inventory } = result;
  const present = (group: object) => Object.entries(group)
    .filter(([, count]) => typeof count === 'number' && count > 0).map(([name]) => name);
  return {
    steps, inventoriesMatch, dueWorkMatches,
    unknown: present(inventory.unknown), unreferenced: present(inventory.unreferenced),
    outstanding: present(inventory.outstanding), exclusions: present(inventory.exclusions),
    automaticPictures: present(inventory.exclusions.automaticPictures),
  };
}

async function run([action, value, format]: string[]) {
  const socket = process.env.JOURNAL_SOCKET;
  if (!socket || !/^\/tmp\/journal\.[a-zA-Z0-9]{8}$/.test(socket) || process.env.JOURNAL_DATABASE ||
      (statSync(socket).mode & 0o077)) throw new Refusal('Expected private rehearsal socket');
  const migrator = await database('migrator');
  try {
    const { rows: [server] } = await migrator.query(`select current_setting('listen_addresses') as listeners,
      inet_server_addr() as address`);
    if (server.listeners !== '' || server.address !== null)
      throw new Refusal('Expected socket only');
    if (action === 'create') {
      await provision(migrator, randomUUID(), value, { enabled: false, operator: true, synthetic: false });
    }
    const learner = await account(migrator);
    if (action === 'create') return;
    if (action === 'status') return { postgres: 17, socketOnly: true, disabled: true, operator: true, synthetic: false };
    if (action !== 'verify' || realpathSync(join(socket, 'scratch')) !== realpathSync(process.env.TMPDIR ?? '.') ||
        inside(realpathSync(value), realpathSync(socket))) throw new Refusal('Keep the sealed set separate from the session');
    const importer = await database('importer');
    try {
      const result = await rehearse(importer, learner, value);
      if (await account(migrator) !== learner) throw new Refusal('Account changed');
      return { ...(format === '--summary' ? summary(result) : result), disabled: true };
    } finally { await importer.end(); }
  } finally { await migrator.end(); }
}

if (import.meta.main) {
  try {
    const result = await run(process.argv.slice(2));
    if (result) console.log(JSON.stringify(result, null, 2));
  } catch (error) {
    const safe = error instanceof Refusal || error instanceof SourceError || error instanceof ImportRefusal;
    console.error(JSON.stringify({ refused: safe ? error.message : 'Rehearsal failed' }));
    process.exitCode = 1;
  }
}
