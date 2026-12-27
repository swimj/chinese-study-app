import { strict as assert } from 'node:assert';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync,
  rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import type { TestContext } from 'node:test';
import type { Pool } from 'pg';
import { createJournalDatabase } from './database.ts';

const packageName = 'swimj/mandarin-journal-main';
const digest = (text: string) => 'sha256:' + createHash('sha256').update(text).digest('hex');
export function image(commit: string, name = packageName) {
  const config = JSON.stringify({ os: 'linux', architecture: 'amd64',
    config: { Labels: { 'org.opencontainers.image.revision': commit } } });
  const configDigest = digest(config);
  const manifest = JSON.stringify({ config: { digest: configDigest } });
  return { commit, name, manifest, config, configDigest, digest: digest(manifest),
    ref: 'ghcr.io/' + name + '@' + digest(manifest) };
}

const fixture = resolve('hosted/test/update-fixture.mjs');
const entry = resolve('hosted/update/main.ts');

export function repository(t: TestContext) {
  assert.match(process.env.JOURNAL_TEST_SOCKET ?? '', /^\/tmp\/journal\.[a-zA-Z0-9]{8}$/);
  const home = mkdtempSync(join(tmpdir(), 'journal-operator-'));
  t.after(() => rmSync(home, { force: true, recursive: true }));
  const main = join(home, 'main');
  const prefix = execFileSync('git', ['rev-parse', '--show-prefix'], { encoding: 'utf8' }).trim();
  const app = join(main, prefix);
  mkdirSync(app, { recursive: true });
  const git = (...args: string[]) => execFileSync('git', args, { cwd: main, encoding: 'utf8' }).trim();
  git('init', '--quiet', '--initial-branch=main');
  git('config', 'user.name', 'Fixture');
  git('config', 'user.email', 'fixture@example.invalid');
  function commit(subject: string, name?: string) {
    git('add', '--force', '.');
    git('commit', '--allow-empty', '--quiet', '--no-gpg-sign', '-m', subject);
    return image(git('rev-parse', 'HEAD'), name);
  }
  return { home, main, app, git, commit };
}

type Image = ReturnType<typeof image>;

export async function updater(t: TestContext, { home, main, app, git }: ReturnType<typeof repository>,
                              [adopted, ordinary, ...later]: [Image, Image, ...Image[]], dictionary: string) {
  const folder = join(home, '.config/mandarin-journal'), bin = join(home, 'bin');
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  mkdirSync(bin);
  const shell = (name: string, source: string) => writeFileSync(join(bin, name), '#!/bin/sh\nset -eu\n' + source + '\n', { mode: 0o700 });
  // Exercise the real Git operations. Only the remote and package download are replaced.
  const binary = execFileSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).trim();
  shell('git', `if [ "$1" = clone ]; then exec "${binary}" clone --quiet --no-checkout "$HOME/main" .; fi
exec "${binary}" "$@"`);
  symlinkSync(resolve('node_modules'), join(home, 'modules'));
  shell('npm', `test "$1" = ci
case " $* " in *" --ignore-scripts "*) ;; *) exit 1 ;; esac
ln -s "$HOME/modules" node_modules`);
  // Keep the selected commit's assets offline. A wrong or missing download must fail migration.
  if (existsSync(join(app, 'language-assets'))) symlinkSync(resolve('language-assets/.cache'), join(home, 'cache'));
  shell('python3', `test "$#" = 2
test "$1" = language-assets/tools/fetch_release.py
test "$2" = "${dictionary}"
if [ -d "$HOME/cache" ]; then
  test -f "$1"
  ln -s "$HOME/cache" language-assets/.cache
else
  touch downloaded
fi`);
  shell('railway', `exec node "${fixture}" "$@"`);

  // A separate cluster keeps schema changes away from the shared test template.
  const socket = execFileSync('bash', ['-ec', 'source hosted/test/cluster.sh; new_cluster_directory'], { encoding: 'utf8' }).trim();
  let db: Pool | undefined;
  t.after(async () => {
    await db?.end();
    if (existsSync(join(socket, 'db/postmaster.pid'))) execFileSync('pg_ctl', ['-D', join(socket, 'db'), '-m', 'immediate', '-w', 'stop']);
    rmSync(socket, { recursive: true, force: true });
  });
  execFileSync('bash', ['-ec', 'source hosted/test/cluster.sh; start_cluster "$1" "$1/log"', 'test', socket]);
  db = await createJournalDatabase(socket);

  const settings = { projectId: 'private-project', environmentId: 'private-environment', profile: 'trial',
    domain: 'private-fixture.up.railway.app', volumeSizeMB: 500, migratorPassword: 'private-migrator' };
  const file = join(folder, 'railway.json');
  writeFileSync(file, JSON.stringify(settings), { mode: 0o600 });
  const staging: { count?: number | string | null; replies?: unknown[] } = { count: null };
  const initial = { ...settings, socket, staging, tags: [ordinary.commit], images: [adopted, ordinary, ...later],
    web: adopted.ref, worker: adopted.ref, postgres: 'postgres:17', down: [], applied: false, problem: '' };
  const stateFile = join(home, 'service.json'), events = join(home, 'events');
  const read = (): typeof initial => JSON.parse(readFileSync(stateFile, 'utf8'));
  const write = (state: typeof initial) => writeFileSync(stateFile, JSON.stringify(state));
  write(initial);
  writeFileSync(join(main, 'uncommitted'), 'untouched', { flag: 'wx' });
  const target = join(app, '.railway/target.ts');
  rmSync(target, { force: true });
  writeFileSync(target, 'throw new Error("Do not read the private target");', { flag: 'wx' });
  const dirty = () => git('status', '--porcelain');
  const original = dirty();
  const env = { HOME: home, PATH: bin + ':' + process.env.PATH, TMPDIR: home, OPENAI_API_KEY: 'dummy',
    RAILWAY_TOKEN: 'dummy', RAILWAY_PROJECT_ID: 'other', RAILWAY_ENVIRONMENT_ID: 'other' };
  function invoke(problem = '', args: string[] = [], input = 'yes\n', success = true) {
    write({ ...read(), problem });
    writeFileSync(events, '');
    const result = spawnSync(process.execPath, ['--import', fixture, entry, ...args], {
      cwd: main, input, encoding: 'utf8', timeout: 45_000, env,
    });
    const output = result.stdout + result.stderr;
    const actions = readFileSync(events, 'utf8').trim().split('\n').filter(Boolean);
    assert.equal(result.status, success ? 0 : 1, output + '\n' + actions.join());
    assert.doesNotMatch(output, /private-project|private-environment|private-fixture|private-migrator|synthetic-content|fixture-token|PRIVATE_KEY/);
    assert.ok(!actions.includes('leak'));
    assert.equal(actions.includes('tunnel'), actions.includes('closed'));
    const prompts = output.split('Proceed?').length - 1;
    const mutations = actions.filter(a => !['staging', 'confirmed', 'tunnel', 'closed'].includes(a));
    assert.ok(prompts <= 1);
    if (mutations.length) assert.equal(prompts, 1);
    assert.equal(dirty(), original);
    assert.equal(readFileSync(join(main, 'uncommitted'), 'utf8'), 'untouched');
    return { output, mutations, actions, prompts };
  }
  function missingRailway() {
    const missing = spawnSync(process.execPath, [entry], { env: { ...env, PATH: folder }, encoding: 'utf8' });
    assert.equal(missing.status, 1);
    assert.match(missing.stderr, /railway on PATH/);
  }
  async function interruptAtPrompt() {
    writeFileSync(events, '');
    const child = spawn(process.execPath, ['--import', fixture, entry], { cwd: main, env, timeout: 30_000 });
    let text = '';
    child.stdout.on('data', chunk => {
      text += chunk;
      if (text.includes('Proceed?')) child.kill('SIGTERM');
    });
    await once(child, 'close');
    assert.match(text, /Proceed\?/);
    assert.equal(readFileSync(events, 'utf8'), 'staging\ntunnel\nclosed\n');
  }
  return { db, file, folder, initial, read, write, invoke, missingRailway, interruptAtPrompt };
}
