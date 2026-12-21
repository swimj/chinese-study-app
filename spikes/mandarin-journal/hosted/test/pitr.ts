// Only postgres.sh creates and tears down the two private clusters.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';
import { once } from 'node:events';
import { bootstrap, migrate, provision } from '../storage/admin.ts';
import { save, reopen } from '../storage/captures.ts';
import { AccessDenied, verifiedRequest } from '../storage/transaction.ts';
import { assess } from '../recovery/status.ts';
import { connect, example } from './fixture.ts';

const dir = process.env.JOURNAL_TEST_SOCKET!;
const admin = connect('postgres', 4, 'journal'), migrator = connect('journal_migrator', 4, 'journal');
const web = connect('journal_web', 4, 'journal');
const config = dir + '/pgbackrest.conf';
const args = ['--config=' + config, '--stanza=main'];
function backrest(...options: string[]) {
  return execFileSync('pgbackrest', [...args, ...options], { encoding: 'utf8', timeout: 90_000 });
}
function probe(data: string) {
  return execFileSync('sh', ['hosted/recovery/probe.sh'], {
    env: { PATH: process.env.PATH, PGHOST: dir, PGUSER: 'postgres', PGDATABASE: 'postgres', PGDATA: data },
    encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
  });
}
function start(cluster: string) {
  execFileSync('pg_ctl', ['-D', cluster, '-l', dir + '/log', '-o',
    "-c listen_addresses='' -k " + dir + ' -p 5432', '-w', 'start']);
}
async function until(check: () => boolean | Promise<boolean>) {
  const deadline = Date.now() + 30_000;
  while (!await check()) {
    assert.ok(Date.now() < deadline, 'Timed out waiting for backup or archive');
    await delay(50);
  }
}

mkdirSync(dir + '/logs');
writeFileSync(config, `[global]
repo1-path=${dir}/repo
repo1-retention-full=4
lock-path=${dir}/lock
log-path=${dir}/logs
spool-path=${dir}/spool
start-fast=y
[main]
pg1-path=${dir}/db
pg1-socket-path=${dir}
pg1-user=postgres
`);
writeFileSync(dir + '/pgbackrest-push', `while test -f ${dir}/hold; do sleep 0.1; done
exec pgbackrest ${args.join(' ')} archive-push "$1"
`);
writeFileSync(dir + '/db/postgresql.conf', `
archive_mode = on
archive_command = 'sh ${dir}/pgbackrest-push %p'
`, { flag: 'a' });
start(dir + '/db');
execFileSync('createdb', ['-h', dir, '-U', 'postgres', 'journal']);
await bootstrap(admin);
backrest('stanza-create');
backrest('check');
const initial = assess(probe(dir + '/db'), 'unknown');
assert.equal(typeof initial.oldestPendingWalSeconds, 'number');
assert.equal(initial.checks.worker, 'unknown');
await migrate(migrator);
const [a,b] = await Promise.all([1,2].map(async () =>
  verifiedRequest(await provision(migrator, randomUUID(), 'Asia/Shanghai'))));

// Hold an actual WAL segment so backup cannot finish the archive check.
writeFileSync(dir + '/hold', '');
await admin.query('create table public.marker(id integer); select pg_switch_wal()');
const full = spawn('pgbackrest', [...args, '--log-level-console=info', '--type=full', 'backup'], { timeout: 60_000 });
const closed = once(full, 'close');
let progress = '';
full.stdout.on('data', chunk => { progress += chunk; });
full.stderr.pipe(process.stderr);
try {
  await until(() => progress.includes('backup start archive') || full.exitCode !== null);
  assert.equal(full.exitCode, null);
  const saved = await save(web, a, example(1).capture);
  assert.deepEqual((await reopen(web, a, saved.pieceId))?.jpeg, example(1).source.screenshot);
  assert.equal(full.exitCode, null);
} finally {
  unlinkSync(dir + '/hold');
  assert.equal((await closed)[0], 0, progress);
}
backrest('--type=diff', 'backup');
const info = backrest('info', '--output=json');
const backups = JSON.parse(info)[0].backup;
const catalog = assess('repo ' + info, 'unknown');
assert.equal(catalog.lastGoodBackup, new Date(backups[1].timestamp.stop * 1000).toISOString());
assert.deepEqual(backups.map((item: {type: string}) => item.type), ['full', 'diff']);
const earlier = await save(web, b, example(2).capture);
await admin.query('select pg_switch_wal()');
const target: string = (await admin.query("select clock_timestamp()::text as t"))
  .rows[0].t;
const later = await save(web, a, { ...example(3).capture, requestId: 'too-late' });
assert.ok(await reopen(web, a, later.pieceId));
const segment = (await admin.query('select pg_walfile_name(pg_switch_wal()) as wal')).rows[0].wal;
await until(() => existsSync(dir + '/db/pg_wal/archive_status/' + segment + '.done'));
await Promise.all([admin.end(), web.end(), migrator.end()]);
execFileSync('pg_ctl', ['-D', dir + '/db', '-m', 'fast', '-w', 'stop']);

// Restore into a new directory without an archive writer. Require promotion
// through the requested target, including the save *after* the differential.
const restored = dir + '/restored';
mkdirSync(restored, { mode: 0o700 });
backrest('restore', '--pg1-path=' + restored, '--set=' + backups[1].label,
  '--archive-mode=off', '--type=time', '--target=' + target, '--target-action=promote');
start(restored);
const owner = connect('postgres', 4, 'journal'), reader = connect('journal_web', 4, 'journal');
const worker = connect('journal_worker', 4, 'journal');
// pg_ctl -w also accepts a server open for read-only hot standby queries.
await until(async () => !(await owner.query('select pg_is_in_recovery() as recovering')).rows[0].recovering);
assert.equal((await owner.query('show archive_mode')).rows[0].archive_mode, 'off');
await assert.rejects(reopen(reader, b, earlier.pieceId), AccessDenied);
const recovered = await owner.query(`select learner_id, piece_id, bytes from journal.pieces
  join journal.originals using (learner_id, original_id) join journal.attachments using (learner_id, attachment_id)
  where piece_id in ($1,$2)`, [earlier.pieceId, later.pieceId]);
assert.deepEqual(recovered.rows, [{ learner_id: b.learnerId, piece_id: earlier.pieceId, bytes: example(2).source.screenshot }]);
for (const role of [reader, worker]) {
  assert.equal((await role.query('select count(*) from journal.originals')).rows[0].count, '0');
  await assert.rejects(role.query('set role journal_owner'), { code: '42501' });
  await assert.rejects(role.query('select * from control.activations'), { code: '42501' });
}
assert.equal((await owner.query(`select bool_and(relrowsecurity and relforcerowsecurity) as forced
  from pg_class where relnamespace='journal'::regnamespace and relkind='r'`)).rows[0].forced, true);
await worker.query('select journal.worker_polled()');
const report = assess(probe(restored), 'unknown');
assert.equal(report.checks.worker, 'attention');
assert.equal(typeof report.oldestWaitingSeconds, 'number');
assert.equal(typeof report.totalMiB, 'number');
assert.equal(typeof report.oldestPendingWalSeconds, 'number');
assert.equal(report.checks.archive, 'unknown');
await Promise.all([owner.end(), reader.end(), worker.end()]);
console.log('PostgreSQL 17 full + differential + WAL, concurrent capture and restored isolation passed');
