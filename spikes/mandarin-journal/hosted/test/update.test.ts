import { strict as assert } from 'node:assert';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { createHash } from 'node:crypto';
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync,
  rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { Client } from 'pg';
import { checkPlan, type Services } from '../update/railway.ts';

const packageName = 'swimj/mandarin-journal-main';
const digest = (text: string) => 'sha256:' + createHash('sha256').update(text).digest('hex');
function image(commit: string, name = packageName) {
  const config = JSON.stringify({ os: 'linux', architecture: 'amd64',
    config: { Labels: { 'org.opencontainers.image.revision': commit } } });
  const configDigest = digest(config);
  const manifest = JSON.stringify({ config: { digest: configDigest } });
  return { commit, name, manifest, config, configDigest, digest: digest(manifest),
    ref: 'ghcr.io/' + name + '@' + digest(manifest) };
}

test('only exact image changes on the two existing services are allowed in a pinned plan', () => {
  const before = { type: 'image', image: image('a'.repeat(40)).ref };
  const after = { type: 'image', image: image('b'.repeat(40)).ref };
  const services: Services = {
    web: { serviceName: 'web', source: before, latestDeployment: null, activeDeployments: [] },
    worker: { serviceName: 'worker', source: before, latestDeployment: null, activeDeployments: [] },
  };
  const change = (name: string) => ({ kind: 'resource.update', address: 'service.' + name, field: 'source',
    path: 'resources.service.' + name + '.source', before, after, summary: '', severity: 'safe', deployEffect: 'deploy' });
  const validate = (...changes: unknown[]) => checkPlan({
    kind: 'railway.config.plan', environmentId: 'test', version: 1, configEtag: 'a', destructive: false,
    changeSet: { changes, version: 1, diagnostics: [],
      declared: ['service.web', 'service.worker', 'service.postgres', 'volume.journal-data'] },
  }, 'test', services, after.image);
  const web = change('web'), worker = change('worker');
  assert.equal(validate(web, worker), 2);
  for (const bad of [change('postgres'), { ...web, address: 'volume.journal-data' },
    { ...web, field: 'networking' }, { ...web, kind: 'variable.set' }, { ...web, kind: 'resource.delete' },
    { ...web, after: { ...after, autoUpdates: {} } }, { ...web, after: before }, { ...web, variable: {} },
    { ...web, path: worker.path }, worker]) {
    assert.throws(() => validate(bad, worker), /Unsafe/);
  }
  assert.throws(() => validate(web), /Unsafe/);
  assert.throws(() => validate(web, worker, {}), /Unsafe/);
});

test('operator command with a synthetic registry, local main, Railway stand-in and PostgreSQL 17', async t => {
  assert.match(process.env.JOURNAL_TEST_SOCKET ?? '', /^\/tmp\/journal\.[a-zA-Z0-9]{8}$/);
  const home = mkdtempSync(join(tmpdir(), 'journal-operator-'));
  t.after(() => rmSync(home, { force: true, recursive: true }));
  const folder = join(home, '.config/mandarin-journal'), bin = join(home, 'bin');
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  mkdirSync(bin);
  const fixture = resolve('hosted/test/update-fixture.mjs');
  const entry = resolve('hosted/update/main.ts');
  const shell = (name: string, source: string) => writeFileSync(join(bin, name), '#!/bin/sh\nset -eu\n' + source + '\n', { mode: 0o700 });
  const main = join(home, 'main'), app = join(main, 'spikes/mandarin-journal');
  mkdirSync(app, { recursive: true });
  for (const file of ['.railway', 'package.json', 'hosted/storage', 'hosted/operator.ts', 'hosted/config.ts',
    'hosted/language.ts', 'hosted/language-import.ts', 'language-assets/releases', 'language-assets/registry',
    'lookup-experiment/sense-catalog.sample.json', 'connection-token.ts', 'reader-language.ts', 'reader-language-release.ts'])
    cpSync(file, join(app, file), { recursive: true });
  // Observe entry to the real offline operator, including on SQL failure.
  const operator = join(app, 'hosted/operator.ts');
  writeFileSync(operator, `
    import { appendFileSync } from 'node:fs';
    appendFileSync(process.env.HOME + '/events', 'migrate\\n');
    if (process.env.JOURNAL_DB_PASSWORD !== 'private-migrator') process.exit(2);
  ` + readFileSync(operator, 'utf8'));
  const git = (...args: string[]) => execFileSync('git', args, { cwd: main, encoding: 'utf8' }).trim();
  git('init', '--quiet', '--initial-branch=main');
  git('config', 'user.name', 'Fixture');
  git('config', 'user.email', 'fixture@example.invalid');
  function commit(subject: string, name?: string) {
    git('add', '.');
    git('commit', '--allow-empty', '--quiet', '--no-gpg-sign', '-m', subject);
    return image(git('rev-parse', 'HEAD'), name);
  }
  const adopted = commit('Original', 'fixture/hand-built');
  const ordinary = commit('Show the saved word');
  const admin = join(app, 'hosted/storage/admin.ts');
  writeFileSync(admin, readFileSync(admin, 'utf8') + "\nversions.push('999_test');\n");
  writeFileSync(join(app, 'hosted/storage/migrations/999_test.sql'), 'create table control.once_only(id int)');
  const schema = commit('Add the test migration');
  writeFileSync(admin, readFileSync(admin, 'utf8') + "\nversions.push('999_test_next');\n");
  writeFileSync(join(app, 'hosted/storage/migrations/999_test_next.sql'), 'alter table control.once_only add column label text');
  const future = commit('Checks still running');
  // Exercise the real Git operations. Only the remote and package download are replaced.
  const binary = execFileSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).trim();
  shell('git', `if [ "$1" = clone ]; then exec "${binary}" clone --quiet --no-checkout "$HOME/main" .; fi
exec "${binary}" "$@"`);
  symlinkSync(resolve('node_modules'), join(home, 'modules'));
  symlinkSync(resolve('language-assets/.cache'), join(home, 'cache'));
  shell('npm', 'test "$1" = ci\nln -s "$HOME/modules" node_modules\nln -s "$HOME/cache" language-assets/.cache');
  shell('python3', 'test "$1" = language-assets/tools/fetch_release.py && test "$2" = v1');
  shell('railway', `exec node "${fixture}" "$@"`);

  // A separate cluster keeps schema changes away from the shared test template.
  const socket = execFileSync('bash', ['-ec', 'source hosted/test/cluster.sh; new_cluster_directory'], { encoding: 'utf8' }).trim();
  const db = new Client({ host: socket, port: 5432, user: 'postgres', database: 'journal' });
  t.after(async () => {
    await db.end();
    if (existsSync(join(socket, 'db/postmaster.pid'))) execFileSync('pg_ctl', ['-D', join(socket, 'db'), '-m', 'immediate', '-w', 'stop']);
    rmSync(socket, { recursive: true, force: true });
  });
  execFileSync('bash', ['-ec', 'source hosted/test/cluster.sh; start_cluster "$1" "$1/log"', 'test', socket]);
  execFileSync(process.execPath, ['hosted/test/database.ts', 'v1'], { env: { ...process.env, JOURNAL_TEST_SOCKET: socket } });
  await db.connect();
  const settings = { projectId: 'private-project', environmentId: 'private-environment', profile: 'trial',
    domain: 'private-fixture.up.railway.app', volumeSizeMB: 500, migratorPassword: 'private-migrator' };
  const file = join(folder, 'railway.json');
  writeFileSync(file, JSON.stringify(settings), { mode: 0o600 });
  const staging: { count?: number | string | null; replies?: unknown[] } = { count: null };
  const initial = { ...settings, socket, staging, tags: [ordinary.commit], images: [adopted, ordinary, schema, future],
    web: adopted.ref, worker: adopted.ref, postgres: 'postgres:17', down: [], applied: false, problem: '' };
  const stateFile = join(home, 'service.json'), events = join(home, 'events');
  const read = (): typeof initial => JSON.parse(readFileSync(stateFile, 'utf8'));
  const write = (state: typeof initial) => writeFileSync(stateFile, JSON.stringify(state));
  write(initial);
  writeFileSync(join(main, 'uncommitted'), 'untouched');
  writeFileSync(join(app, '.railway/target.ts'), 'throw new Error("Do not read the private target");');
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
  const record = (environmentStagedChanges: unknown) => ({ data: { environmentStagedChanges } });
  const staged = (patch: unknown) => record({ status: 'STAGED', patch });
  const empty = staged({});
  const edit = staged({ services: { 'synthetic-content': { variables: { PRIVATE_KEY: { value: 'synthetic-content' } } } } });
  const pending = /Railway has staged changes\. Review/;
  const unclear = /Couldn't tell whether changes are staged in Railway\. Check/;
  await t.test('preview, refusal, no image, private settings, wrong link and drift', () => {
    for (const args of [['--preview'], []]) {
      const result = invoke('', args, 'no\n');
      assert.match(result.output, /Show the saved word/);
      assert.doesNotMatch(result.output, /Add the test migration/);
      assert.match(result.output, /No changes made/);
      assert.deepEqual(result.mutations, []);
    }
    chmodSync(file, 0o644);
    assert.match(invoke('', [], '', false).output, /owner-only/);
    chmodSync(file, 0o600);
    const missing = spawnSync(process.execPath, [entry], { env: { ...env, PATH: folder }, encoding: 'utf8' });
    assert.equal(missing.status, 1);
    assert.match(missing.stderr, /railway on PATH/);
    assert.match(invoke('unlinked', [], '', false).output, /railway link in ~\/\.config\/mandarin-journal/);
    for (const [problem, reason] of [['login', 'railway login'], ['project', 'Wrong linked'], ['link', 'Wrong linked'],
      ['drift', 'Unsafe']] as const) {
      const result = invoke(problem, [], 'yes\n', false);
      assert.match(result.output, new RegExp(reason));
      if (problem === 'project' || problem === 'link') assert.ok(result.output.includes('~/.config/mandarin-journal'));
      assert.deepEqual(result.mutations, []);
    }
    assert.match(invoke('', [future.commit], '', false).output, /No published image/);
    assert.deepEqual(readdirSync(folder), ['railway.json']);
    assert.equal(read().web, adopted.ref);
  });
  await t.test('known counts need no fallback, missing and null counts require a clean reply even in preview', () => {
    write({ ...initial, staging: { count: 0 } });
    assert.deepEqual(invoke('query-failed', ['--preview']).actions, ['tunnel', 'closed']);
    write({ ...initial, staging: { count: 1 } });
    const positive = invoke('', [], '', false);
    assert.match(positive.output, pending);
    assert.deepEqual(positive.actions, []);
    for (const count of [null, undefined]) {
      for (const clear of [record(null), empty, staged({ services: {}, sharedVariables: null, volumes: {}, stopServices: [] })]) {
        write({ ...initial, staging: { count, replies: [clear] } });
        const preview = invoke('', ['--preview']);
        assert.deepEqual(preview.actions, ['staging', 'tunnel', 'closed']);
        assert.equal(preview.prompts, 0);
      }
      for (const reply of [edit, staged({ services: { app: { variables: { PRIVATE_KEY: null } } } }),
        staged({ sharedVariables: { PRIVATE_KEY: null } }), staged({ services: {}, volumes: { disk: { isDeleted: true } } }),
        staged({ privateNetworkDisabled: false }), staged({ stopServices: ['synthetic-content'] })]) {
        write({ ...initial, staging: { count, replies: [reply] } });
        const result = invoke('', [], 'yes\n', false);
        assert.match(result.output, pending);
        assert.deepEqual(result.actions, ['staging']);
        assert.equal(result.prompts, 0);
      }
    }
  });
  await t.test('failed, incomplete, applying and unfamiliar answers cannot establish a clean environment', () => {
    for (const count of [-1, 0.5, '0']) {
      write({ ...initial, staging: { count } });
      const result = invoke('', [], '', false);
      assert.match(result.output, unclear);
      assert.deepEqual(result.actions, []);
    }
    write(initial);
    for (const problem of ['query-failed', 'bad-json']) {
      const result = invoke(problem, ['--preview'], '', false);
      assert.match(result.output, unclear);
      assert.deepEqual(result.actions, ['staging']);
    }
    for (const reply of [{ ...record(null), errors: [{ message: 'synthetic-content' }] },
      {}, { data: {} }, record({}), record({ status: 'STAGED' }), record({ patch: {} }),
      record({ status: 'APPLYING', patch: {} }), record({ status: 'FAILED', patch: { services: { app: {} } } }),
      staged(null), staged([]), staged('synthetic-content'), staged({ services: [] }), staged({ unexpected: {} })]) {
      write({ ...initial, staging: { replies: [reply] } });
      const result = invoke('', [], 'yes\n', false);
      assert.match(result.output, unclear);
      assert.doesNotMatch(result.output, pending);
      assert.deepEqual(result.actions, ['staging']);
    }
    assert.deepEqual(readdirSync(folder), ['railway.json']);
  });
  await t.test('staging during review stops the confirmed update before it writes a receipt or stops a service', () => {
    write({ ...initial, tags: [schema.commit], staging: { count: null, replies: [empty, edit] } });
    const result = invoke('', [], 'yes\n', false);
    assert.equal(result.prompts, 1);
    assert.match(result.output, pending);
    assert.deepEqual(result.actions, ['staging', 'tunnel', 'staging', 'closed']);
    assert.deepEqual(readdirSync(folder), ['railway.json']);
  });
  await t.test('interruption at the prompt closes the tunnel without applying', async () => {
    write(initial);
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
    assert.deepEqual(readdirSync(folder), ['railway.json']);
  });
  await t.test('image-only update, no-op and rollback to the hand-built digest', () => {
    write({ ...initial, staging: { count: null, replies: [record(null), empty] } });
    const result = invoke();
    assert.deepEqual(result.mutations, ['apply']);
    assert.deepEqual(result.actions, ['staging', 'tunnel', 'staging', 'apply', 'closed']);
    assert.match(result.output, /Both digests match.*Worker ready/);
    assert.equal(result.output.split('Proceed?').length, 2);
    assert.equal(read().web, ordinary.ref);
    assert.equal(read().worker, ordinary.ref);
    assert.equal(read().postgres, initial.postgres);
    write({ ...read(), staging: {} });
    assert.match(invoke().output, /Already up to date/);
    assert.deepEqual(invoke('apply', ['--previous'], 'yes\n', false).mutations, ['apply']);
    assert.deepEqual(invoke('', ['--previous']).mutations, ['apply']);
    assert.equal(read().web, adopted.ref);
    assert.equal(read().worker, adopted.ref);
  });
  await t.test('a failed service, stale digest, missing ready event or bad health cannot report success', () => {
    for (const [problem, reason] of [['crash', /worker failed/], ['digest', /worker.*digest/],
      ['ready', /readiness/], ['health', /health/]] as const) {
      write(initial);
      const failure = invoke(problem, [], 'y\n', false);
      assert.match(failure.output, reason);
      assert.doesNotMatch(failure.output, /Both digests match/);
      assert.match(invoke().output, /Resuming.*[\s\S]*Worker ready/);
    }
    write(initial);
    invoke('crash', [], 'y\n', false);
    assert.deepEqual(invoke('crash', ['--previous']).mutations, ['apply']);
    assert.equal(read().worker, adopted.ref);
    assert.equal(read().web, adopted.ref);
  });
  await t.test('dictionary alone requires a confirmed stop and the real offline installer', async () => {
    write(initial);
    await db.query('truncate dictionary.forms, dictionary.senses');
    const preview = invoke('', ['--preview']);
    assert.match(preview.output, /dictionary needs installation/);
    assert.match(preview.output, /unavailable.*cannot go back/);
    assert.match(preview.output, /no backup/);
    assert.deepEqual(preview.mutations, []);
    const result = invoke();
    assert.deepEqual(result.mutations, ['stop web', 'stop worker', 'migrate', 'apply']);
    assert.ok(result.actions.includes('confirmed') && result.actions.indexOf('confirmed') < result.actions.indexOf('migrate'));
    assert.equal((await db.query('select count(*)::int as n from dictionary.forms')).rows[0].n, 30000);
  });
  await t.test('an inconclusive check after offline work leaves the images alone and the update resumable', async () => {
    await db.query('truncate dictionary.forms, dictionary.senses');
    const applying = record({ status: 'APPLYING', patch: {} });
    write({ ...initial, staging: { count: null, replies: [empty, empty, applying, edit] } });
    const blocked = invoke('', [], 'yes\n', false);
    assert.deepEqual(blocked.mutations, ['stop web', 'stop worker', 'migrate']);
    assert.match(blocked.output, unclear);
    assert.match(blocked.output, /Database work complete.*web and worker are stopped/i);
    assert.match(blocked.output, /rerun to resume/);
    assert.deepEqual(read().down, ['web', 'worker']);
    assert.ok(existsSync(join(folder, 'pending.json')));
    const retry = invoke('', [], '', false);
    assert.match(retry.output, pending);
    assert.match(retry.output, /Keep web and worker stopped.*Do not deploy the old version/);
    assert.match(retry.output, /rerun to resume/);
    assert.deepEqual(retry.mutations, []);
    const resumed = invoke();
    assert.deepEqual(resumed.mutations, ['apply']);
    assert.match(resumed.output, /Resuming.*[\s\S]*Worker ready/);
  });
  await t.test('interruption during stop, failed SQL, committed migration and source applied without restart', async () => {
    write({ ...read(), tags: [schema.commit, ordinary.commit] });
    await db.query('create table control.once_only(id int)');
    assert.deepEqual(invoke('stopping', [schema.commit.slice(0, 9)], 'yes\n', false).mutations,
      ['stop web', 'stop worker']);
    const failed = invoke('', [], 'yes\n', false);
    assert.deepEqual(failed.mutations, ['stop worker', 'migrate']);
    assert.ok(failed.actions.includes('confirmed'));
    assert.match(failed.output, /remain stopped/);
    assert.match(failed.output, /rerun/);
    assert.deepEqual(read().down, ['web', 'worker']);
    await db.query('drop table control.once_only');
    const committed = invoke('apply', [], 'yes\n', false);
    assert.deepEqual(committed.mutations, ['migrate', 'apply']);
    assert.equal((await db.query("select from control.migrations where version='999_test'")).rowCount, 1);
    assert.match(invoke('', ['--previous'], 'yes\n', false).output, /Cannot go back/);
    await db.query("update dictionary.senses set label=label || '!' where sense_id='clever'");
    const damaged = invoke('', [], 'yes\n', false);
    assert.match(damaged.output, /verify the installed dictionary/);
    assert.deepEqual(damaged.mutations, []);
    await db.query("update dictionary.senses set label=left(label,-1) where sense_id='clever'");
    write({ ...read(), tags: [future.commit, schema.commit, ordinary.commit] });
    assert.deepEqual(invoke('interrupted', [], 'yes\n', false).mutations, ['apply']);
    const resumed = invoke();
    assert.deepEqual(resumed.mutations, ['restart web', 'restart worker']);
    assert.match(resumed.output, /Worker ready/);
    assert.equal(read().worker, schema.ref);
    assert.equal(read().web, schema.ref);
    for (const request of ['--previous', ordinary.commit]) {
      const denied = invoke('', [request], 'yes\n', false);
      assert.match(denied.output, /database is newer/);
      assert.deepEqual(denied.mutations, []);
    }
  });
  await t.test('a missing count throughout a migration is checked before mutations and never during polling', async () => {
    write({ ...read(), staging: {} });
    const result = invoke();
    assert.deepEqual(result.mutations, ['stop web', 'stop worker', 'migrate', 'apply']);
    assert.deepEqual(result.actions.filter(a => a !== 'confirmed'),
      ['staging', 'tunnel', 'staging', 'stop web', 'stop worker', 'migrate', 'staging', 'apply', 'closed']);
    assert.match(result.output, /Both digests match.*Worker ready/);
    assert.equal(read().worker, future.ref);
    assert.equal((await db.query("select from control.migrations where version='999_test_next'")).rowCount, 1);
  });
});
