import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { z } from 'zod';
import { origin } from '../config.ts';

const segment = z.string().regex(/^[A-F0-9]{24}$/);
const repository = z.tuple([z.object({
  name: z.literal('main'),
  status: z.object({ code: z.int() }),
  backup: z.array(z.object({
    type: z.enum(['full', 'diff', 'incr']), error: z.boolean(),
    timestamp: z.object({ stop: z.int().positive().max(8e12) }),
  })),
  archive: z.array(z.object({ max: segment.nullable() })),
})]);

function parseRepo(line: string) {
  try { return repository.parse(JSON.parse(line))[0]; }
  catch { return undefined; }
}

type State = 'ok' | 'attention' | 'unknown';
function age(seconds: number, limit: number): State {
  if (!Number.isFinite(seconds) || seconds < 0) return 'unknown';
  return seconds > limit ? 'attention' : 'ok';
}

const listing = z.object({
  Contents: z.array(z.object({ Key: z.string(), Size: z.int().nonnegative() })),
});

// Only completed single PUTs with a corresponding success marker. A LIST
// credential needs no object access. Measure from before the dump, not upload.
function latestCopy(output: string) {
  try {
    const objects = listing.parse(JSON.parse(output)).Contents;
    const sizes = new Map(objects.map(item => [item.Key, item.Size]));
    let latest: { started: number; bytes: number } | undefined;
    for (const { Key, Size } of objects) {
      const match = /^daily\/(\d{10})-([0-9a-f-]{36})-[0-9a-f]{32}\.ok$/.exec(Key);
      if (!match || Size !== 0 || !z.uuid().safeParse(match[2]).success) continue;
      const bytes = sizes.get(Key.slice(0,-3) + '.age');
      const started = Number(match[1]) * 1000;
      if (bytes && (!latest || started > latest.started)) latest = { started, bytes };
    }
    return latest;
  } catch { return undefined; }
}

function listCopies() {
  const { COPY_ENDPOINT, COPY_REGION, COPY_BUCKET } = process.env;
  if (!COPY_ENDPOINT || !COPY_REGION || !COPY_BUCKET ||
      !/^(https:\/\/[a-zA-Z0-9.-]+(:\d+)?\/?|http:\/\/127\.0\.0\.1:\d+)$/.test(COPY_ENDPOINT)) return '';
  const result = spawnSync('aws', ['--endpoint-url', COPY_ENDPOINT, '--region', COPY_REGION,
    's3api','list-objects-v2','--bucket', COPY_BUCKET,'--prefix','daily/','--output','json'], {
    encoding: 'utf8', timeout: 30_000, killSignal: 'SIGKILL', env: { ...process.env, AWS_PAGER: '' },
  });
  return result.status === 0 ? result.stdout : '';
}

// Parse only a small vocabulary of counters and flags. Never forward SSH,
// PostgreSQL, HTTP or pgBackRest messages, even on malformed output.
export function assess(output: string, web: State, now = Date.now(), objects = '') {
  const repo = parseRepo(/^repo (.+)$/m.exec(output)?.[1] ?? '');
  const good = repo?.backup.filter(b => !b.error).sort((a,b) => b.timestamp.stop - a.timestamp.stop);
  const last = good?.[0]?.timestamp.stop;
  const full = good?.find(b => b.type === 'full')?.timestamp.stop;
  const failed = /^full failed$/m.test(output) || (repo && (repo.status.code !== 0 ||
    !repo.backup.length || repo.backup.some(b => b.error)));
  const backup: State = failed || (last && now/1000 - last > 26*3600) ||
    (full && now/1000 - full > 8*86400) ? 'attention'
    : !last || !full || !/^full ok$/m.test(output) || last > now/1000 ? 'unknown' : 'ok';

  const wal = /^wal ([0-9A-F]{24}) (\d+(?:\.\d+)?) (failed|ok)$/m.exec(output);
  const handoff = Number(wal?.[2]);
  const pending = Number(/^pending (\d+(?:\.\d+)?)$/m.exec(output)?.[1]);
  const latest = repo?.archive.length === 1 ? repo.archive[0].max : null;
  const archive: State = /^gap yes$/m.test(output) || wal?.[3] === 'failed' || handoff > 300 || pending > 300 ||
    (wal && latest && latest !== wal[1]) ? 'attention'
    : !wal || !Number.isFinite(pending) || !latest || repo?.status.code !== 0 || !/^gap no$/m.test(output) ? 'unknown' : 'ok';

  const disk = /^disk (\d+) (\d+)$/m.exec(output);
  const total = Number(disk?.[1]), free = Number(disk?.[2]);
  const storage: State = !total || free > total ? 'unknown'
    : free < 1024**2 || free < total * 0.2 ? 'attention' : 'ok';
  const heartbeat = Number(/^worker (\d+(?:\.\d+)?)$/m.exec(output)?.[1]);
  const worker = /^worker missing$/m.test(output) ? 'attention' : age(heartbeat, 60);
  const waiting = Number(/^job (\d+(?:\.\d+)?)$/m.exec(output)?.[1]);
  const empty = /^job empty$/m.test(output);
  const jobs = empty ? 'ok' : age(waiting, 300);
  const copy = latestCopy(objects);
  const seconds = copy ? (now - copy.started)/1000 : NaN;
  const offsite = age(seconds, 26*3600);
  const checks = { backup, archive, storage, web, worker, jobs, offsite };
  return {
    healthy: Object.values(checks).every(s => s === 'ok'), checks,
    offsiteAgeSeconds: offsite === 'unknown' ? 'unknown' : Math.ceil(seconds),
    offsiteBytes: offsite === 'unknown' ? 'unknown' : copy!.bytes,
    lastGoodBackup: last ? new Date(last * 1000).toISOString() : 'unknown',
    archiveDelaySeconds: latest && latest === wal?.[1] && Number.isFinite(pending)
      ? Math.ceil(Math.max(handoff, pending)) : 'unknown',
    lastHandoffSeconds: wal ? Math.ceil(handoff) : 'unknown',
    oldestPendingWalSeconds: Number.isFinite(pending) ? Math.ceil(pending) : 'unknown',
    freeMiB: storage === 'unknown' ? 'unknown' : Math.floor(free/1024),
    totalMiB: storage === 'unknown' ? 'unknown' : Math.floor(total/1024),
    workerPollSeconds: worker === 'unknown' || !Number.isFinite(heartbeat) ? 'unknown' : Math.ceil(heartbeat),
    oldestWaitingSeconds: empty ? null : jobs === 'unknown' ? 'unknown' : Math.ceil(waiting),
  };
}

async function health(): Promise<State> {
  if (!process.env.JOURNAL_ORIGIN) return 'unknown';
  try {
    const response = await fetch(origin('JOURNAL_ORIGIN') + '/health', {
      signal: AbortSignal.timeout(5000), redirect: 'error', cache: 'no-store',
    });
    return response.status === 200 && await response.text() === 'ok' ? 'ok' : 'attention';
  } catch { return 'attention'; }
}

export async function status() {
  const probe = spawnSync('railway', ['ssh', '-s', 'postgres', '--', 'sh', '-s'], {
    input: readFileSync(new URL('./probe.sh', import.meta.url)), encoding: 'utf8',
    timeout: 45_000, killSignal: 'SIGKILL',
  });
  const objects = listCopies();
  return assess(probe.status === 0 ? probe.stdout : '', await health(), Date.now(), objects);
}
