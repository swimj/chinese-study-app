import { randomUUID } from 'node:crypto';
import { readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { setTimeout as wait } from 'node:timers/promises';
import { parseEnv } from 'node:util';
import type { z } from 'zod';
import { printProbes } from '../lookup-experiment/decision-metrics.ts';
import { bundle, DirtyCheckout, revision } from './build.ts';
import { experiments, manifest, projectName, region, serviceName, type Run } from './experiment.ts';
import { credentials, DeploymentFailed, receipt, resume, runner, setup, Stop, teardown, type Target } from './railway.ts';
import { collect, saveResults } from './results.ts';

const checkUpload = 'Upload unconfirmed. Check one-shot deployments in Railway before starting another paid run.';
const retry = 'Use node experiments/main.ts fetch to retry without new calls.';
const usage = 'Use setup, run lookup|lookup-timing|lookup-candidates, fetch or teardown.';
const destination = '.local/experiments';

export function storage(directory: string) {
  const path = join(directory, 'target.json');
  const settings = join(directory, 'owner.env');
  const workspace = credentials.pick({ WORKSPACE_TOKEN: true });
  function owner<T extends z.ZodObject>(schema: T): z.output<T> {
    const keys = Object.keys(schema.shape).join(', ');
    const values: Record<string, string> = Object.create(null);
    try {
      // parseEnv can consume the next assignment after a whitespace-only value.
      for (const line of readFileSync(settings, 'utf8').split('\n')) Object.assign(values, parseEnv(line));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        throw new Stop(`Missing ${settings}. Create this file with one NAME=value per line for ${keys}.`);
      }
      throw new Stop(`Cannot read ${settings}. Check file access and use one NAME=value per line for ${keys}.`);
    }
    const result = schema.safeParse(values);
    if (!result.success) {
      const invalid = result.error.issues.map(issue => issue.path[0]).join(', ');
      throw new Stop(`Missing or invalid value for ${invalid}. Set a nonblank value without spaces in ${settings}.`);
    }
    return result.data;
  }
  return {
    owner: () => owner(credentials),
    workspaceToken: () => owner(workspace).WORKSPACE_TOKEN,
    load() {
      try {
        return receipt.parse(JSON.parse(readFileSync(path, 'utf8')));
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
        throw new Stop(`Cannot read the project receipt ${path}. Check access or restore the original file.`);
      }
    },
    save(target: Target | null) {
      try {
        if (!target) return unlinkSync(path);
        const tmp = path + '.' + randomUUID();
        writeFileSync(tmp, JSON.stringify(receipt.parse(target)), { flag: 'wx', mode: 0o600 });
        renameSync(tmp, path);
      } catch {
        throw new Stop(`Cannot update ${path}. Check disk space and directory permissions, then check Railway before retrying.`);
      }
    },
  };
}

function currentRevision(getRevision: () => string) {
  try {
    return getRevision();
  } catch (error) {
    if (error instanceof DirtyCheckout) throw new Stop(`Commit or stash these changes before retrying.\n${error.message}`);
    throw new Stop('Cannot read the Git revision. Check that Git is installed and run from a checkout with a commit.');
  }
}

function reason(error: unknown) {
  return error instanceof Stop ? error.message : 'Unexpected local error. Check Node and run npm ci from the repository root.';
}

async function confirm(resuming: boolean) {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    const action = resuming ? 'Resume setup?' : 'Create this project, service and scoped token?';
    return await rl.question(action + ' Type create to continue: ') === 'create';
  } finally {
    rl.close();
  }
}

export async function command(args: string[], store: ReturnType<typeof storage>, ask = confirm,
  pause = () => wait(10_000), getRevision = revision, output = join(import.meta.dirname, '..', destination)) {
  const [action, experiment] = args;
  if (!['setup', 'run', 'fetch', 'teardown'].includes(action) || args.length !== (action === 'run' ? 2 : 1) ||
      (action === 'run' && !manifest.shape.experiment.safeParse(experiment).success)) throw new Stop(usage);
  console.log(`Railway project ${projectName} · production · ${serviceName} · target Singapore (${region})`);
  const t = store.load();
  if (action === 'setup') {
    if (t?.token) throw new Stop('Setup is complete. Use node experiments/main.ts run lookup-timing or node experiments/main.ts teardown.');
    const keys = store.owner();
    console.log(t ? 'Setup stopped partway. Resuming with the saved project.' :
      'New private project, one replica, two provider keys. No volume, domain, schedule or automatic restart.');
    const ready = await setup(keys, () => ask(!!t), store.save, t);
    return console.log(ready ? 'Experiment service ready.' : 'Cancelled.');
  }
  if (action === 'teardown') {
    if (!t) return console.log('No managed project remains here.');
    await teardown(store.workspaceToken(), t);
    store.save(null);
    return console.log('Project deletion scheduled with a 48-hour grace period. Keep local results and revoke the dedicated credentials.');
  }
  if (!t) throw new Stop('No target.json. Run node experiments/main.ts setup or restore your original receipt.');
  if (!t.token) throw new Stop(resume);
  const code = currentRevision(getRevision);
  if (action === 'fetch') {
    if (!t.last) throw new Stop('No saved run. Start one with node experiments/main.ts run lookup-timing.');
    if (!t.last.deploymentId) throw new Stop(checkUpload);
    if (t.last.revision !== code) throw new Stop('Fetch from the Git version that started this run.\n' +
      `git switch --detach ${t.last.revision}\nnpm ci\nnode experiments/main.ts fetch\ngit switch -`);
  }
  const client = await runner(t);
  if (action === 'run') {
    const run = manifest.parse({ experiment, revision: code, nonce: randomUUID() });
    let archive: Buffer;
    try { archive = bundle(run); }
    catch { throw new Stop('Cannot package the worker. Run npm ci, check tar and temporary disk space, then retry run.'); }
    if (currentRevision(getRevision) !== code) throw new Stop('Git revision changed during packaging. Retry run from a stable checkout.');
    try {
      const deploymentId = await client.deploy(archive, () => {
        // Once sending, an unacknowledged upload must never look like the prior run.
        store.save({ ...t, last: run });
        t.last = run;
      });
      const last = { ...run, deploymentId };
      store.save({ ...t, last });
      t.last = last;
    } catch (error) {
      if (t.last === run) throw new Stop(reason(error) + ' ' + checkUpload);
      throw error;
    }
    console.log('Uploaded. Waiting for the experiment to exit and logs to arrive.');
    await pause();
  }
  const last = t.last;
  if (!last?.deploymentId) throw new Stop(checkUpload);
  const { deploymentId, ...run } = last;
  try {
    await retrieve(client, run, deploymentId, pause, output);
  } catch (error) {
    if (error instanceof DeploymentFailed) throw error;
    throw new Stop(reason(error) + ' ' + retry);
  }
}

async function retrieve(client: Awaited<ReturnType<typeof runner>>, run: Run, deploymentId: string,
  pause: () => Promise<void>, output: string) {
  // The build is outside the worker deadline. Never redeploy on a polling failure.
  const polls = Math.ceil((experiments[run.experiment].limits.milliseconds + 9 * 60_000) / 10_000);
  let attempts = 0;
  while (!await client.stopped(deploymentId)) {
    if (++attempts >= polls) throw new Stop('Experiment still running or building. Wait for one-shot to finish.');
    await pause();
  }
  for (let read = 0; read < 4; read++) {
    if (read) await pause();
    const logs = await client.logs(deploymentId);
    let rows;
    try { rows = collect(run, deploymentId, logs); }
    catch { throw new Stop('Incomplete experiment. Invalid records. Check worker logs and Singapore placement in Railway.'); }
    if (!rows) continue;
    let result;
    try { result = saveResults(output, run, rows); }
    catch { throw new Stop(`Cannot validate or save results. Check the panel, disk space and write access to ${output}.`); }
    const errors = rows.filter(r => r.error).length;
    console.log(`Fetched ${rows.length} attempts including ${errors} ${errors === 1 ? 'error' : 'errors'}. Score with`);
    console.log(`node lookup-experiment/decision-metrics.ts ${destination}/${result.name}/*.jsonl`);
    if (run.experiment !== 'lookup') printProbes(result.scored);
    return;
  }
  throw new Stop('Incomplete experiment. Missing attempts or completion record. Check deployment logs in Railway.');
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  const running = args[0] === 'run' || args[0] === 'fetch';
  process.once('SIGINT', () => {
    console.error(running ? 'Stopped waiting locally. Check Railway. ' + retry : 'Interrupted. Check Railway before retrying.');
    process.exit(130);
  });
  try {
    const directory = join(homedir(), '.config', projectName);
    await command(args, storage(directory));
  } catch (error) {
    console.error(reason(error));
    process.exitCode = 1;
  }
}
