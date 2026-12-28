// The journal announces its own bound port over IPC. An unrelated listener
// on an occupied port must never make a tunnel believe our journal is ready.
import { fork, spawn, type ChildProcess } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';

const cwd = fileURLToPath(new URL('../../', import.meta.url));
const journal = fork(join(cwd, 'src/server/server.ts'), [], {
  cwd,
  env: { ...process.env, JOURNAL_PROFILE: 'live' },
  execArgv: ['--env-file-if-exists=.env.keys', '--env-file-if-exists=.env'],
});
let tunnel: ChildProcess | undefined;
let stopping = false;

function stopChild(child: ChildProcess | undefined) {
  if (!child?.pid || child.exitCode !== null || child.signalCode !== null) return;
  child.kill('SIGTERM');
  setTimeout(() => {
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
  }, 5000).unref();
}

function stop() {
  if (stopping) return;
  stopping = true;
  stopChild(tunnel);
  stopChild(journal);
}
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) process.on(signal, stop);
journal.on('error', () => console.error('Could not start the journal server.'));
journal.once('close', (code) => {
  process.exitCode = stopping ? 0 : (code ?? 1);
  stop();
});

const controlPlane = z.object({
  schema_version: z.literal(1), component: z.literal('control-plane'), status: z.string(), state: z.string(),
});

async function tunnelStatus(healthFile: string) {
  try {
    const base = readFileSync(healthFile, 'utf8').trim();
    if (!/^http:\/\/127\.0\.0\.1:\d+\/?$/.test(base)) return 'connection unverified';
    // Local /readyz can succeed even with an invalid runtime key.
    const response = await fetch(new URL('/health/control-plane', base), {
      redirect: 'error', signal: AbortSignal.timeout(1500),
    });
    if (!response.ok) {
      await response.body?.cancel();
      return response.status === 404 ? 'connection unverified' : 'disconnected';
    }
    const poll = controlPlane.safeParse(await response.json());
    if (!poll.success) return 'connection unverified';
    if (poll.data.status === 'ok' && poll.data.state !== 'stopped') return 'connected';
    return poll.data.status === 'unknown' ? 'connecting' : 'disconnected';
  } catch {
    // Includes startup before the health address is available.
    return 'disconnected';
  }
}

function startTunnel(port: number) {
  const dir = mkdtempSync(join(tmpdir(), 'journal-tunnel-'));
  const healthFile = join(dir, 'health.url');
  const child = spawn('zsh', ['-f', 'src/server/start-tutor-tunnel.zsh', '--configured', healthFile], {
    cwd,
    // Provider keys from the journal's .env files belong only to the journal.
    env: { ...process.env, JOURNAL_PORT: String(port) },
    stdio: ['ignore', 'inherit', 'inherit'],
  });
  tunnel = child;
  let lastStatus: string | undefined;
  let closed = false;
  async function check() {
    const status = await tunnelStatus(healthFile);
    if (closed || stopping) return;
    if (status !== lastStatus) {
      console.log('Journal ready · ChatGPT ' + status);
      lastStatus = status;
    }
    timer = setTimeout(check, 2000);
  }
  let timer = setTimeout(check, 1000);
  child.on('error', () => console.error('Could not start the ChatGPT tunnel launcher.'));
  child.once('close', () => {
    closed = true;
    clearTimeout(timer);
    rmSync(dir, { recursive: true, force: true });
    if (!stopping) console.log('Journal ready · ChatGPT disconnected');
  });
}

const listening = z.object({ type: z.literal('listening'), profile: z.string(), port: z.number() });
journal.once('message', message => {
  const { profile, port } = listening.parse(message);
  if (stopping || profile !== 'live') return;
  try {
    startTunnel(port);
  } catch {
    console.error('Journal ready · ChatGPT disconnected. Could not start the tunnel.');
  }
});
