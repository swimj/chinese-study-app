import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { Pool } from 'pg';
import { activate, prepare, lookup } from '../recovery/archive.ts';
import { versions } from '../storage/admin.ts';

const hash = (text: string) => createHash('sha256').update(text).digest('hex');
export function fixture(dir: string, version: number, git = hash('v' + version).slice(0,40)) {
  const store = (path: string, value: string) => {
    mkdirSync(dirname(join(dir,path)), { recursive: true });
    writeFileSync(join(dir,path), value);
    return hash(value);
  };
  const id = 'v' + version;
  const image = (service: string) => {
    const blob = (value: string) => ({ digest: 'sha256:' + store(service + '/' + hash(value), value) });
    const config = blob(JSON.stringify({
      architecture: 'amd64', os: 'linux', config: { Labels: { 'org.opencontainers.image.revision': git } },
    }));
    store(service + '/version', 'Directory Transport Version: 1.1\n');
    return 'sha256:' + store(service + '/manifest.json',
      JSON.stringify({ schemaVersion: 2, config, layers: [blob(service + id)] }));
  };
  const release = 'language-assets/releases/' + id + '/';
  const binaries = Object.fromEntries(['lex.sqlite','catalog.sqlite'].map(file =>
    [file, { sha256: store('language-assets/.cache/' + id + '/releases/' + id + '/' + file, id + file) }]));
  const digest = store(release + 'manifest.json', JSON.stringify({ releaseId: id, binaries }));
  for (const file of [release + 'LICENSE.txt', release + 'NOTICE.md', 'language-assets/releases/seed/manifest.json',
    'language-assets/registry/' + id + '.json', 'language-assets/registry/transitions/seed-to-' + id + '.jsonl',
    'lookup-experiment/sense-catalog.sample.json', '.railway/railway.ts','hosted/deploy/package.json',
    'hosted/deploy/package-lock.json','hosted/storage/bootstrap.sql',
    ...versions.map(v => 'hosted/storage/migrations/' + v + '.sql')]) store(file, id);
  store('Dockerfile', readFileSync('Dockerfile','utf8'));
  store('.env', 'SECRET_NOTE');
  return { language: { id, digest }, git, domain: 'journal.invalid', postgresImage: image('postgres'),
    appImage: 'example.org/journal@' + image('app') };
}

export async function releases(pool: Pool, admin: Pool) {
  const root = mkdtempSync(process.env.JOURNAL_TEST_SOCKET + '/archive-');
  const dir = mkdtempSync(process.env.JOURNAL_TEST_SOCKET + '/build-');
  const one = fixture(dir, 1);
  await assert.rejects(prepare(root, pool, dir, { ...one, git: 'a'.repeat(40) }, dir), /revision/);
  await prepare(root, pool, dir, one, dir);
  const a = await activate(root, pool, one);
  const wrongRoot = mkdtempSync(process.env.JOURNAL_TEST_SOCKET + '/unmounted-');
  await assert.rejects(prepare(wrongRoot, pool, dir, one, dir), /history/);
  const two = { ...fixture(dir, 2), profile: 'trial' as const, domain: 'example.up.railway.app' };
  const pending = await prepare(root, pool, dir, two, dir);
  assert.match((await lookup(root, pending.maintenance)).error!, /pending/);
  await assert.rejects(activate(root, pool, one), /differs/);
  await assert.rejects(activate(root, pool, { ...two, profile: 'standard' }), /differs/);
  const b = await activate(root, pool, two);
  const rows = (await admin.query('select deployment, manifest_sha256 from control.activations order by sequence')).rows;
  assert.deepEqual(rows, [a,b].map(entry => ({ deployment: entry.deployment, manifest_sha256: entry.sha256 })));
  const command = (target: string, ...bounds: string[]) => {
    const result = spawnSync(process.execPath, ['hosted/recovery/cli.ts','lookup',target,...bounds],
      { encoding: 'utf8', env: { JOURNAL_RELEASE_ARCHIVE: root, JOURNAL_DB_PASSWORD: 'SECRET_NOTE' } });
    assert.doesNotMatch(result.stderr + result.stdout, /SECRET_NOTE/);
    return { status: result.status, ...JSON.parse(result.stdout) };
  };
  const range = [a.active!, b.active!];
  for (const [release, entry] of [[one,a],[two,b]] as const) {
    const output = command(entry.active!, ...range);
    assert.equal(output.status, 0);
    assert.deepEqual(output.language, release.language);
    assert.equal(output.git, release.git);
    assert.equal(output.profile, release === one ? 'standard' : 'trial');
    assert.equal(output.manifestSha256, entry.sha256);
    assert.equal(output.appImage, release.appImage);
    assert.doesNotMatch(readFileSync(join(root, entry.deployment,'release.json'),'utf8'), /SECRET_NOTE|\.env/);
  }
  assert.equal(command(b.active!).window, 'unknown');
  assert.equal(command(b.active!).status, 1);
  assert.equal(command(a.active!, b.active!, b.active!).window, 'outside');
  assert.equal(command(a.active!, b.active!, b.active!).status, 1);
  const path = join(root, b.deployment, 'language-assets/.cache/v2/releases/v2/lex.sqlite');
  writeFileSync(path, 'SECRET_NOTE');
  assert.match(command(b.active!, ...range).error, /digest mismatch/);
  assert.equal(command(b.active!, ...range).status, 1);
  unlinkSync(path);
  assert.match(command(b.active!, ...range).error, /Missing/);
  assert.equal(command(b.active!, ...range).status, 1);
  assert.equal(command(a.active!, ...range).status, 0);
}
