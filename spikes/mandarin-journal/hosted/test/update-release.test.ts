import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cpSync, lstatSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { hostedManifest, loadEntries } from '../language.ts';
import { bootstrap, versions } from '../storage/admin.ts';
import { transaction } from '../storage/transaction.ts';
import { repository, updater } from './update-harness.ts';

test('the updater prepares this checkout and runs its operator, migrations and dictionary verifier on PostgreSQL 17', async t => {
  const repo = repository(t);
  const adopted = repo.commit('Previous release', 'fixture/hand-built');
  // Include tracked files as edited and new TypeScript modules before staging.
  // Leave ignored files and unrelated local data out. Only the updater decides
  // which parts of this repository reach the operator via sparse checkout.
  const root = execFileSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' }).trim();
  const files = (...args: string[]) => execFileSync('git', ['ls-files', '-z', ...args],
    { cwd: root, encoding: 'utf8' }).split('\0').filter(Boolean);
  for (const path of [...files(), ...files('--others', '--exclude-standard', '--', '*.ts')]) {
    const source = join(root, path);
    const stat = lstatSync(source, { throwIfNoEntry: false });
    if (stat?.isFile() || stat?.isSymbolicLink())
      cpSync(source, join(repo.main, path), { recursive: true, verbatimSymlinks: true });
  }
  const release = repo.commit('Current checkout');
  const { identity } = hostedManifest();
  const { db, invoke, read } = await updater(t, repo, [adopted, release], identity.id);

  // Model an existing installation one migration behind, with empty indexes.
  await bootstrap(db);
  await transaction(db, async client => {
    await client.query('set local role journal_owner');
    for (const version of versions.slice(0, -1)) {
      await client.query(readFileSync(`hosted/storage/migrations/${version}.sql`, 'utf8'));
      await client.query('insert into control.migrations(version) values ($1)', [version]);
    }
  });

  // Interrupt after the operator commits so the retry also has to run the
  // selected release's read-only verifier before deploying either service.
  const stopped = invoke('apply', [], 'yes\n', false);
  assert.match(stopped.output, /Pending migrations 1.*dictionary needs installation/);
  assert.deepEqual(stopped.mutations, ['stop web', 'stop worker', 'apply']);
  assert.deepEqual(read().down, ['web', 'worker']);
  assert.deepEqual((await db.query('select version from control.migrations order by version')).rows,
    versions.map(version => ({ version })));
  const { forms, senses } = await loadEntries(db);
  assert.ok(forms.length && senses.length);
  const [sense] = senses;
  const changeLabel = (label: string) => db.query(
    'update dictionary.senses set label=$1 where release_digest=$2 and sense_id=$3',
    [label, identity.digest, sense.senseId]);
  await changeLabel(sense.label + '!');
  const damaged = invoke('', [], 'yes\n', false);
  assert.match(damaged.output, /verify the installed dictionary/);
  assert.deepEqual(damaged.mutations, []);
  await changeLabel(sense.label);

  const resumed = invoke();
  assert.deepEqual(resumed.mutations, ['apply']);
  assert.match(resumed.output, /Resuming.*[\s\S]*Worker ready/);
  assert.equal(read().web, release.ref);
  assert.equal(read().worker, release.ref);
});
