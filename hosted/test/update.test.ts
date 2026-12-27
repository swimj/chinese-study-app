import { strict as assert } from 'node:assert';
import { chmodSync, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { checkPlan, type Services } from '../update/railway.ts';
import { image, repository, updater } from './update-harness.ts';
import { hostedManifest, install, loadEntries } from './update-target/hosted/language.ts';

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
  assert.throws(() => validate(web, worker, worker), /Unsafe/);
  assert.throws(() => validate(web, worker, {}), /Unsafe/);
});

test('updater decisions with a small target, synthetic registry, Railway stand-in and PostgreSQL 17', async t => {
  const repo = repository(t);
  const { main, commit } = repo;
  const nested = join(main, 'spikes/mandarin-journal');
  cpSync('hosted/test/update-target', nested, { recursive: true });
  writeFileSync(join(main, 'package.json'), '{"name":"retired-app"}');
  // The rollback target needs both libraries from the former repository layout.
  for (const dir of ['scripts/lib', 'src/lib']) {
    mkdirSync(join(main, dir), { recursive: true });
    writeFileSync(join(main, dir, 'legacy.ts'), 'export {};');
  }
  const legacy = join(nested, 'hosted/language.ts');
  const original = readFileSync(legacy, 'utf8');
  writeFileSync(legacy, `import '../../../scripts/lib/legacy.ts';
import '../../../src/lib/legacy.ts';
${original}`);
  const adopted = commit('Original', 'fixture/hand-built');
  repo.git('rm', '-r', 'scripts/lib', 'src/lib', 'package.json');
  writeFileSync(legacy, original);
  const selfContained = commit('Move the libraries into the Journal');
  repo.git('mv', join(nested, 'hosted'), join(nested, '.railway'), '.');
  const ordinary = commit('Show the saved word');
  writeFileSync(join(main, 'hosted/storage/999_test.sql'), 'create table control.once_only(id int)');
  const schema = commit('Add the test migration');
  writeFileSync(join(main, 'hosted/storage/999_test_next.sql'), 'alter table control.once_only add column label text');
  const future = commit('Checks still running');
  const { db, file, folder, initial, read, write, invoke, missingRailway, interruptAtPrompt } =
    await updater(t, repo, [adopted, ordinary, selfContained, schema, future], hostedManifest().identity.id);

  // Only the login, history and two indexes that the updater inspects.
  await db.query(`
    create role journal_owner;
    create role journal_migrator login noinherit;
    grant journal_owner to journal_migrator;
    create schema control authorization journal_owner;
    create schema dictionary authorization journal_owner;
    set local role journal_owner;
    create table control.migrations(version text primary key);
    insert into control.migrations values ('000_base');
    create table dictionary.forms(release_digest text primary key, form text);
    create table dictionary.senses(release_digest text primary key, label text);
  `);
  await install(db);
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
    missingRailway();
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
    await interruptAtPrompt();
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

    // Cross the directory move, resume the pinned image, then go back.
    write({ ...initial, web: selfContained.ref, worker: selfContained.ref });
    assert.deepEqual(invoke('apply', [], 'yes\n', false).mutations, ['apply']);
    assert.match(invoke().output, /Resuming.*[\s\S]*Worker ready/);
    assert.equal(read().web, ordinary.ref);
    assert.equal(read().worker, ordinary.ref);
    assert.deepEqual(invoke('', ['--previous']).mutations, ['apply']);
    assert.equal(read().web, selfContained.ref);
    assert.equal(read().worker, selfContained.ref);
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
  await t.test('dictionary alone requires a confirmed stop and installation', async () => {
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
    await loadEntries(db);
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
    write({ ...initial, web: selfContained.ref, worker: selfContained.ref, tags: [schema.commit, ordinary.commit] });
    await db.query('create table control.once_only(id int)');
    assert.deepEqual(invoke('stopping', [schema.commit.slice(0, 9)], 'yes\n', false).mutations,
      ['stop web', 'stop worker']);
    const failed = invoke('', [], 'yes\n', false);
    assert.deepEqual(failed.mutations, ['stop worker', 'migrate']);
    assert.ok(failed.actions.includes('confirmed'));
    assert.match(failed.output, /remain stopped/);
    assert.equal((await db.query("select from control.migrations where version='999_test'")).rowCount, 0);
    assert.match(failed.output, /rerun/);
    assert.deepEqual(read().down, ['web', 'worker']);
    await db.query('drop table control.once_only');
    const committed = invoke('apply', [], 'yes\n', false);
    assert.deepEqual(committed.mutations, ['migrate', 'apply']);
    assert.equal((await db.query("select from control.migrations where version='999_test'")).rowCount, 1);
    assert.match(invoke('', ['--previous'], 'yes\n', false).output, /Cannot go back/);
    assert.equal((await db.query("update dictionary.senses set label=label || '!'")).rowCount, 1);
    const damaged = invoke('', [], 'yes\n', false);
    assert.match(damaged.output, /verify the installed dictionary/);
    assert.deepEqual(damaged.mutations, []);
    await db.query("update dictionary.senses set label=left(label,-1)");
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
