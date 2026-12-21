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

// Parse only a small vocabulary of counters and flags. Never forward SSH,
// PostgreSQL, HTTP or pgBackRest messages, even on malformed output.
export function assess(output: string, web: State, now = Date.now()) {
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
  const checks = { backup, archive, storage, web, worker, jobs };
  return {
    healthy: Object.values(checks).every(s => s === 'ok'), checks,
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
  return assess(probe.status === 0 ? probe.stdout : '', await health());
}
