// Disposable postgres.sh clusters only. The source is offline during replay.
// Each replay reads a separate local snapshot, with no archive command.
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync, unlinkSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';
import type { Pool } from 'pg';

const dir = process.env.JOURNAL_TEST_SOCKET!;
if (!/^\/tmp\/journal\.[a-zA-Z0-9]{8}$/.test(dir)) throw new Error('Run through postgres.sh');
export const source = dir + '/db', sibling = dir + '/restored', final = dir + '/final';

export async function until(test: () => Promise<boolean>) {
  const deadline = Date.now() + 30000;
  while (!await test()) {
    if (Date.now() > deadline) throw new Error('Timeout');
    await delay(50);
  }
}

function backrest(cluster: string, ...args: string[]) {
  return execFileSync('pgbackrest', ['--stanza=main','--config=' + cluster + '.conf', ...args],
    { timeout: 90000, stdio: 'pipe', encoding: 'utf8' });
}

function configure(cluster: string, repo: string) {
  writeFileSync(cluster + '.conf', `[global]
repo1-path=${repo}
repo1-retention-full=4
lock-path=${dir}/lock
log-path=${dir}/logs
spool-path=${dir}/spool
start-fast=y
[main]
pg1-path=${cluster}
pg1-socket-path=${dir}
pg1-user=postgres
`);
}

export function start(cluster: string) {
  return spawnSync('pg_ctl', ['-D', cluster, '-l', cluster + '.log', '-o',
    "-c listen_addresses='' -c hot_standby=off -k " + dir + ' -p 5432', '-w', 'start'],
    { timeout: 60000, stdio: 'pipe' }).status === 0;
}
export function stop(cluster: string) {
  execFileSync('pg_ctl', ['-D', cluster, '-m', 'fast', '-w', 'stop'], { stdio: 'pipe' });
}

export function writer(cluster: string) {
  configure(cluster, cluster + '-repo');
  // This fixture owns the complete configuration. Discard inherited recovery
  // settings before starting a fresh, independent stream.
  writeFileSync(cluster + '/postgresql.auto.conf', `archive_mode = on
archive_command = 'pgbackrest --stanza=main --config=${cluster}.conf archive-push %p'
`);
  if (!start(cluster)) throw new Error('Writer failed');
  backrest(cluster, 'stanza-create');
  backrest(cluster, 'check');
}

export function backup(cluster: string) {
  backrest(cluster, '--type=full', 'backup');
  const info = JSON.parse(backrest(cluster, 'info', '--output=json'))[0];
  if (info.status.code || info.backup.at(-1)?.type !== 'full') throw new Error('Missing full');
  return info.backup.at(-1).label as string;
}

export async function archive(db: Pool, cluster: string) {
  // After a backup the segment may be empty. Force a real record so
  // pg_switch_wal can't return without handing off a new segment.
  await db.query("select pg_create_restore_point('synthetic')");
  const wal = (await db.query('select pg_walfile_name(pg_switch_wal()) as wal')).rows[0].wal as string;
  await until(async () => (await db.query('select last_archived_wal from pg_stat_archiver')).rows[0].last_archived_wal === wal);
  if (!readdirSync(cluster + '-repo/archive', { recursive: true, encoding: 'utf8' })
    .some(file => file.includes('/' + wal + '-'))) throw new Error('Missing archived segment');
  return wal;
}

export function snapshot(cluster: string) {
  const repo = cluster + '-repo';
  const hash = createHash('sha256');
  for (const path of readdirSync(repo, { recursive: true, withFileTypes: true }).sort((a,b) => (a.parentPath+a.name).localeCompare(b.parentPath+b.name))) {
    if (path.isFile()) hash.update(path.parentPath + '/' + path.name).update(readFileSync(path.parentPath + '/' + path.name));
  }
  return hash.digest('hex');
}

export async function recover(from: string, into: string, label: string, time: string, missing?: string) {
  const replica = into + '-input';
  cpSync(from + '-repo', replica, { recursive: true });
  if (missing) {
    const segment = readdirSync(replica, { recursive: true, encoding: 'utf8' })
      .find(file => file.includes('/' + missing + '-'));
    if (!segment) throw new Error('Missing test WAL');
    unlinkSync(replica + '/' + segment);
  }
  mkdirSync(into, { mode: 0o700 });
  configure(into, replica);
  backrest(into, 'restore', '--set=' + label, '--archive-mode=off', '--type=time',
    '--target=' + time.replace('T',' ').replace('Z','+00'), '--target-action=promote');
  writeFileSync(into + '/postgresql.auto.conf', "\narchive_command = ''\n", { flag: 'a' });
  // pg_ctl -w can report a standby before promotion, even while it
  // refuses SQL. Wait for a writable server or a definitive replay failure.
  if (start(into)) {
    let promoted = false;
    await until(async () => {
      const result = spawnSync('psql', ['-XAtw','-h',dir,'-p','5432','-U','postgres','-d','journal',
        '-c','select not pg_is_in_recovery()'], { encoding: 'utf8', timeout: 3000 });
      promoted = result.status === 0 && result.stdout.trim() === 't';
      return promoted || !existsSync(into + '/postmaster.pid');
    });
    if (promoted) return true;
  }
  if (!readFileSync(into + '.log','utf8').includes('before configured recovery target was reached')) {
    // Fresh disposable service, no client has ever connected. Report
    // startup failures only, never SQL statements or environment.
    const diagnostics = readFileSync(into + '.log','utf8').split('\n')
      .filter(line => /FATAL:|ERROR:|PANIC:/.test(line)).slice(-3);
    console.error('Synthetic PostgreSQL startup', diagnostics);
    throw new Error('Unexpected startup failure');
  }
  return false;
}
