import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { Pool } from 'pg';
import { provision } from '../storage/admin.ts';
import { database } from './database.ts';
import { image } from './fixture.ts';

const command = 'hosted/recovery/mini.py';

test('Mini names missing tools before contacting Railway', () => {
  const socket = process.env.JOURNAL_TEST_SOCKET!;
  assert.match(socket, /^\/tmp\/journal\.[a-zA-Z0-9]{8}$/);
  const bin = join(socket, 'tools');
  mkdirSync(bin);
  const locate = (name: string) => execFileSync('sh', ['-c', 'command -v "$1"', 'test', name], { encoding: 'utf8' }).trim();
  const missing = (message: RegExp) => {
    const result = spawnSync(locate('python3'), [command, 'save'], { env: { HOME: bin, PATH: bin }, encoding: 'utf8' });
    assert.equal(result.status, 1);
    assert.match(result.stderr, message);
  };
  missing(/pg_restore on PATH/);
  symlinkSync(locate('pg_restore'), join(bin, 'pg_restore'));
  missing(/Railway CLI.*PATH/);
  writeFileSync(join(bin, 'railway'), '#!/usr/bin/env node\n', { mode: 0o700 });
  missing(/node.*PATH/);
});

test('Mini copies survive transfer failures and restore a closed, isolated snapshot', async t => {
  const { name, admin, migrator } = await database(t);
  const socket = process.env.JOURNAL_TEST_SOCKET!;
  const home = join(socket, 'mini');
  mkdirSync(home, { mode: 0o700 });
  const root = join(home, '.mandarin-journal-copies');
  const env = { PATH: home + ':' + process.env.PATH, HOME: home, RAILWAY_TOKEN: 'SECRET-token',
    RAILWAY_PROJECT_ID: 'SECRET-shell', RAILWAY_ENVIRONMENT_ID: 'SECRET-shell', JOURNAL_DB_PASSWORD: 'SECRET-password' };
  const run = (args: string[], fault = '') => {
    writeFileSync(join(home, 'fault'), fault);
    // Limit actual writes to the local file during the transfer.
    const [program, ...prefix] = fault === 'full'
      ? ['bash', '-c', 'ulimit -f 64 && exec python3 "$@"', 'test']
      : ['python3'];
    const result = spawnSync(program, [...prefix, command, ...args], {
      env, encoding: 'utf8',
    });
    assert.doesNotMatch(result.stdout + result.stderr, /SECRET/);
    return result;
  };
  // Run the production remote script, redirecting only the socket and database.
  writeFileSync(join(home, 'railway'), `#!/usr/bin/env bash
set -eo pipefail
echo SECRET >&2
FAULT=$(cat "$HOME/fault")
[[ "$FAULT" != tool-* ]] || { touch "$HOME/railway-ran"; exit 1; }
[[ "$*" != *SECRET* && -z "$RAILWAY_TOKEN" && -z "$JOURNAL_DB_PASSWORD" ]]
if env | grep -qE 'SECRET-(password|domain|shell)'; then exit 1; fi
target=SECRET-caller
if [[ . -ef "$HOME/.config/mandarin-journal" ]]; then target=SECRET-private; fi
if [[ "$1" != ssh ]]; then
  [[ -z "$RAILWAY_PROJECT_ID" && -z "$RAILWAY_ENVIRONMENT_ID" ]]
  case "$*" in
    'environment list --json')
      [[ "$FAULT" != unlinked ]] || exit 1
      linked=true
      [[ "$FAULT" != no-environment ]] || linked=false
      [[ "$FAULT" != environment ]] || target=SECRET-other
      printf '{"environments":[{"id":"%s-env","isLinked":%s}]}' "$target" "$linked" ;;
    'status --json')
      [[ "$FAULT" != project ]] || target=SECRET-other
      printf '{"id":"%s-project"}' "$target" ;;
    *) exit 1 ;;
  esac
  exit 0
fi
touch "$HOME/ssh-ran"
[[ "$*" == 'ssh -s postgres -- bash -s' ]]
[[ "$RAILWAY_PROJECT_ID" == "$target-project" && "$RAILWAY_ENVIRONMENT_ID" == "$target-env" ]]
remote() { sed 's|/var/run/postgresql|${socket}|;s/PGDATABASE=journal/PGDATABASE=${name}/' | bash -s; }
case "$FAULT" in
  denied) exit 255 ;;
  empty) cat >/dev/null ;;
  disconnect) remote; exit 1 ;;
  altered) remote | python3 -c 'import sys; b=sys.stdin.buffer.read(); sys.stdout.buffer.write(b[:100]+bytes([b[100]^1])+b[101:])' ;;
  short) remote | head -c 1000 ;;
  silent-short) remote | python3 -c 'import sys; sys.stdout.buffer.write(sys.stdin.buffer.read()[:1000])' ;;
  damaged) remote | python3 -c 'import sys,hashlib; b=sys.stdin.buffer.read()[:-500]; sys.stdout.buffer.write(b+hashlib.sha256(b).hexdigest().encode()+b"  -\\n")' ;;
  interrupt) kill -TERM "$PPID"; exit 1 ;;
  *) remote ;;
esac
`, { mode: 0o700 });
  const ids = [randomUUID(), randomUUID()];
  await admin.query('truncate dictionary.forms, dictionary.senses; create table public.future(id int, bytes bytea)');
  for (const [i, id] of ids.entries()) {
    await provision(migrator, id, 'UTC', { synthetic: true, account: { issuer: 'test', subject: 'SECRET' + i } });
    await admin.query("insert into journal.images values ($1, 'attachment', encode(sha256($2),'hex'), $2)", [id, image(i)]);
  }
  await admin.query("insert into journal.requests(learner_id,id,method,path,headers) values ($1,$2,'POST','/','{}')",
    [ids[0], randomUUID()]);
  const payload = randomBytes(2 ** 21);
  await admin.query('insert into public.future values(0,$1)', [payload]);
  const saves = () => readdirSync(root).filter(n => /^\d/.test(n)).sort();
  const archive = (n: string) => join(root, n, 'journal.dump');
  const save = () => {
    const result = run(['save']);
    assert.equal(result.status, 0, result.stderr);
    const file = archive(saves().at(-1)!);
    assert.ok(result.stdout.includes(file) && result.stdout.includes('bytes'));
    assert.equal(statSync(file).mode & 0o777, 0o600);
    assert.equal(statSync(root).mode & 0o777, 0o700);
    assert.equal(statSync(join(file, '..')).mode & 0o777, 0o700);
  };
  save(); // No settings. Use the caller's link.
  const folder = join(home, '.config/mandarin-journal');
  const settingsFile = join(folder, 'railway.json');
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  const idsOnly = { projectId: 'SECRET-private-project', environmentId: 'SECRET-private-env' };
  writeFileSync(settingsFile, JSON.stringify(idsOnly), { mode: 0o600 });
  save(); // A different link, with no migrator password.
  const settings = JSON.stringify({ ...idsOnly, domain: 'SECRET-domain', migratorPassword: 'SECRET-password' });
  writeFileSync(settingsFile, settings);
  const unrelated = join(root, 'unrelated.dump');
  writeFileSync(unrelated, 'keep');
  for (let i = 0; i < 5; i++) save();
  const previous = saves();
  assert.equal(previous.length, 5);
  const snapshot = () => ({
    entries: readdirSync(root).sort(),
    copies: saves().map(n => [
      createHash('sha256').update(readFileSync(archive(n))).digest('hex'),
      readFileSync(join(root, n, 'receipt'), 'utf8'),
    ]),
  });
  const before = snapshot();
  const failure = (fault: string, message: RegExp, args = ['save']) => {
    const result = run(args, fault);
    assert.equal(result.status, 1, fault);
    assert.equal(result.stdout, '');
    assert.match(result.stderr, message, fault);
    for (const value of [name, socket, ...ids]) assert.ok(!result.stderr.includes(value), fault);
    assert.deepEqual(snapshot(), before, fault);
  };

  const ssh = join(home, 'ssh-ran');
  unlinkSync(ssh);
  const wrong = /Wrong linked Railway.*~\/\.config\/mandarin-journal/;
  failure('project', wrong);
  failure('environment', wrong);
  failure('unlinked', /railway link in ~\/\.config\/mandarin-journal/);
  failure('no-environment', /railway link in ~\/\.config\/mandarin-journal/);
  chmodSync(folder, 0o755);
  failure('public-folder', /private.*0700/);
  chmodSync(folder, 0o700);
  for (const mode of [0o644, 0]) {
    chmodSync(settingsFile, mode);
    failure('permissions', /owner-only.*0600/);
  }
  unlinkSync(settingsFile);
  symlinkSync('missing', settingsFile);
  failure('dangling', /owner-only/);
  unlinkSync(settingsFile);
  failure('unlinked', /railway link in the current directory/);
  for (const invalid of ['{SECRET', 'null', JSON.stringify({ ...idsOnly, projectId: 1 }), '{}',
    settings.replace('}', ',"volumeSizeMB":NaN}')]) {
    writeFileSync(settingsFile, invalid, { mode: 0o600 });
    failure('invalid', /railway.json.*projectId.*environmentId/);
  }
  writeFileSync(settingsFile, settings);
  assert.ok(!existsSync(ssh));

  const restore = join(home, 'pg_restore');
  writeFileSync(restore, `#!/usr/bin/env bash
echo SECRET >&2
if [[ "$1" == --version ]]; then
  [[ "$(cat "$HOME/fault")" != tool-broken ]] || exit 1
  echo 'pg_restore (PostgreSQL) 17.7'
  exit 0
fi
[[ "$1" == --list || "$1" == -l ]] && exit 0
echo SECRET
exit 1
`, { mode: 0o700 });
  failure('tool-broken', /PostgreSQL 17 pg_restore on PATH/);
  const gzip = /pg_restore cannot read gzip.*gzip-enabled PostgreSQL 17.*PATH/;
  failure('tool-gzip', gzip);
  failure('tool-gzip', gzip, ['load', archive(previous[0]), socket]);
  assert.ok(!existsSync(join(home, 'railway-ran')));
  unlinkSync(restore);

  failure('denied', /Railway SSH or remote dump failed.*login/);
  failure('empty', /No dump received.*Railway SSH/);
  failure('disconnect', /Railway SSH or remote dump failed.*login/);
  failure('short', /Railway SSH or remote dump failed.*login/);
  failure('silent-short', /Incomplete or altered transfer.*retry/);
  failure('altered', /Incomplete or altered transfer.*retry/);
  failure('damaged', /pg_restore could not read the new copy.*PostgreSQL 17/);
  failure('interrupt', /Interrupted/);
  failure('full', /Mini.*free disk space.*permissions/);

  // Hold the dump after snapshot acquisition and commit a multi-row change.
  writeFileSync(join(home, 'fault'), '');
  const locker = await admin.connect();
  await locker.query('begin; lock table public.future in access exclusive mode');
  const child = spawn('python3', [command, 'save'], { env });
  const completed = new Promise(resolve => child.once('exit', resolve));
  try {
    for (let i = 0;; i++) {
      if ((await admin.query(`select from pg_stat_activity where datname=current_database()
          and application_name='pg_dump' and wait_event_type='Lock'`)).rowCount) break;
      assert.ok(i < 150, 'dump did not reach snapshot lock');
      await delay(30);
    }
    assert.match(run(['save']).stderr, /Another save/);
    await locker.query('insert into public.future values(1,null),(2,null); commit');
  } finally {
    locker.release(true);
  }
  assert.equal(await completed, 0);
  assert.deepEqual(saves().slice(0, -1), previous.slice(1));
  assert.equal(readFileSync(unrelated, 'utf8'), 'keep');
  const file = archive(saves().at(-1)!);
  const target = join(socket, 'restore');
  mkdirSync(target, { mode: 0o700 });
  execFileSync('bash', ['-ec', 'source hosted/test/cluster.sh; start_cluster "$1" /dev/null; createdb -h "$1" -U postgres journal', 'test', target]);
  t.after(() => { execFileSync('pg_ctl', ['-D', join(target, 'db'), '-m', 'immediate', '-w', 'stop']); });
  const sql = (text: string, db = 'journal') =>
    execFileSync('psql', ['-XAtw', '-h', target, '-U', 'postgres', '-d', db, '-c', text], { encoding: 'utf8' }).trim();
  const load = () => run(['load', file, target]);
  sql('create table public.mine(i int); insert into public.mine values (4)');
  assert.notEqual(load().status, 0);
  assert.equal(sql('select * from public.mine'), '4');
  sql('drop table public.mine');
  // Fail well into replay, with a valid transport checksum.
  const intact = readFileSync(file);
  const receipt = join(file, '..', 'receipt');
  const original = readFileSync(receipt);
  const damaged = intact.subarray(0, -500);
  writeFileSync(file, damaged);
  assert.notEqual(load().status, 0);
  writeFileSync(receipt, createHash('sha256').update(damaged).digest('hex') + ' 0');
  assert.notEqual(load().status, 0);
  assert.equal(sql("select to_regnamespace('journal'),to_regrole('journal_owner')"), '|');
  writeFileSync(file, intact);
  writeFileSync(receipt, original);
  const result = load();
  assert.equal(result.status, 0, result.stderr);
  const pool = (user: string) => new Pool({ host: target, user, database: 'journal', max: 1 });
  const web = pool('journal_web'), worker = pool('journal_worker'), restored = pool('postgres');
  try {
    for (const client of [web, worker]) await assert.rejects(client.query('select 1'), { code: '42501' });
    sql('grant connect on database journal to public', 'postgres');
    assert.deepEqual((await restored.query('select * from public.future')).rows, [{ id: 0, bytes: payload }]);
    for (const table of ['control.learners', 'control.migrations', 'journal.settings', 'journal.images', 'journal.requests']) {
      const query = 'select * from ' + table + ' order by 1';
      assert.deepEqual((await restored.query(query)).rows, (await admin.query(query)).rows);
    }
    const privileges = `select relname, relowner::regrole::text, relacl::text, relrowsecurity, relforcerowsecurity
      from pg_class where relnamespace = 'journal'::regnamespace and relkind = 'r' order by relname`;
    assert.deepEqual((await restored.query(privileges)).rows, (await admin.query(privileges)).rows);
    assert.equal(sql("select pg_has_role('journal_migrator', 'journal_owner', 'SET')"), 't');
    assert.equal((await worker.query('select * from journal.work_queue()')).rowCount, 2);
    await assert.rejects(web.query('select * from journal.work_queue()'), { code: '42501' });
    for (const client of [worker, web]) {
      await assert.rejects(client.query('select * from control.learners'), { code: '42501' });
      for (const [i, id] of ids.entries()) {
        await client.query("select set_config('journal.learner_id',$1,false)", [id]);
        assert.deepEqual((await client.query('select bytes from journal.images')).rows, [{ bytes: image(i) }]);
      }
    }
  } finally {
    await Promise.all([web.end(), worker.end(), restored.end()]);
  }
});
