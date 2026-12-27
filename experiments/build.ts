import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { buildSync } from 'esbuild-wasm';
import type { Run } from './experiment.ts';

const root = resolve(import.meta.dirname, '..');
const options = { cwd: root, env: { PATH: process.env.PATH, COPYFILE_DISABLE: '1' }, stdio: 'pipe' } as const;

export class DirtyCheckout extends Error {}

export function revision() {
  const changes = execFileSync('git', ['-c', 'core.quotePath=false', 'status', '--porcelain', '-uall', '--', '.'], options);
  if (changes.length) throw new DirtyCheckout(changes.toString().trimEnd());
  return execFileSync('git', ['rev-parse', 'HEAD'], options).toString().trim();
}

// The build context is a fresh directory. No checkout tarball, .env, results,
// journal files, package install or registry credentials go to Railway.
export function stage(directory: string, run: Run) {
  buildSync({
    absWorkingDir: root, entryPoints: ['experiments/worker.ts'], outfile: join(directory, 'worker.mjs'),
    bundle: true, platform: 'node', format: 'esm', target: 'node24', logLevel: 'silent',
  });
  for (const file of ['Dockerfile', 'railway.json']) copyFileSync(join(import.meta.dirname, file), join(directory, file));
  const sample = 'sense-catalog.sample.json';
  copyFileSync(join(root, 'lookup-experiment', sample), join(directory, sample));
  writeFileSync(join(directory, 'run.json'), JSON.stringify(run));
}

export function bundle(run: Run) {
  const directory = mkdtempSync(join(tmpdir(), 'experiment-'));
  try {
    stage(directory, run);
    return execFileSync('tar', ['-czf', '-', '-C', directory, 'Dockerfile', 'railway.json',
      'run.json', 'worker.mjs', 'sense-catalog.sample.json'], options);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}
