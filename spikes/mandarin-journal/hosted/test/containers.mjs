import { execFileSync, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { until } from './signals.mjs';

const network = process.env.JOURNAL_TEST_NETWORK;
const image = network + ':fixture';
const docker = (...args) => execFileSync('docker', args, { encoding: 'utf8' });

function args(env, net = network) {
  // Pass names only on argv, and never forward the test administrator environment.
  return ['run', '--rm', '--network', net, '--log-driver', 'none',
    ...Object.keys(env).flatMap(key => ['-e', key])];
}

export function run(name, env) {
  const container = network + '-' + randomUUID();
  const observer = fileURLToPath(new URL('./observe.mjs', import.meta.url));
  const child = spawn('docker', [...args(env, 'container:' + network + '-' + name),
    '--label', 'journal-test=' + network, '--name', container, '-i', '-v', observer + ':/observe.mjs:ro',
    image, './node', '--import', '/observe.mjs', 'hosted/' + name + '.ts'], { env: { ...process.env, ...env } });
  // Bridge the existing test-only stage protocol over the attached streams.
  createInterface({ input: child.stdout }).on('line', line => {
    if (line.startsWith('{')) child.emit('message', JSON.parse(line));
  });
  child.send = id => child.stdin.write(id + '\n');
  child.stopContainer = signal => {
    measure(container, name);
    docker('kill', '--signal', signal, container);
  };
  return child;
}

export function attempt(name, env) {
  execFileSync('docker', [...args(env), image, './node', 'hosted/' + name + '.ts'],
    { env: { ...process.env, ...env }, stdio: 'pipe', timeout: 15000 });
}

function measure(container, name) {
  const stats = docker('exec', container, 'cat', '/sys/fs/cgroup/memory.peak', '/sys/fs/cgroup/cpu.stat');
  console.log(name, 'peak MiB', (Number.parseInt(stats) / 2 ** 20).toFixed(1),
    'CPU seconds', (Number(stats.match(/usage_usec (\d+)/)[1]) / 1e6).toFixed(3));
}

export async function restart(outage) {
  const db = network + '-db';
  measure(db, 'postgres');
  docker('stop', db);
  await outage;
  docker('start', db);
  await until('PostgreSQL TCP', () => {
    try { return docker('exec', db, 'pg_isready', '-U', 'postgres', '-h', '127.0.0.1').includes('accepting'); }
    catch { return false; }
  });
}
