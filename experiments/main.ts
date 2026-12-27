import { randomUUID } from 'node:crypto';
import { existsSync, lstatSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { setTimeout as wait } from 'node:timers/promises';
import { parseEnv } from 'node:util';
import { printProbes } from '../lookup-experiment/decision-metrics.ts';
import { bundle, revision } from './build.ts';
import { experiments, manifest, projectName, region, serviceName } from './experiment.ts';
import { credentials, receipt, runner, setup, Stop, teardown, type Target } from './railway.ts';
import { collect, saveResults } from './results.ts';

const incomplete = 'Incomplete experiment. No result published. Check Railway and use fetch to retry without new calls.';
const usage = 'Use setup, run lookup|lookup-timing|lookup-candidates, fetch or teardown.';
const destination = '.local/experiments';

export function storage(directory: string) {
  const path = join(directory, 'target.json');
  function read(file: string) {
    const stat = lstatSync(file);
    if (!stat.isFile() || stat.nlink !== 1 || stat.uid !== process.getuid!() || (stat.mode & 0o777) !== 0o600) {
      throw new Stop('Use a private, owner-only file (chmod 600).');
    }
    return readFileSync(file, 'utf8');
  }
  return {
    owner: () => parseEnv(read(join(directory, 'owner.env'))),
    load: () => existsSync(path) ? receipt.parse(JSON.parse(read(path))) : null,
    save(target: Target | null) {
      if (!target) return unlinkSync(path);
      const tmp = path + '.' + randomUUID();
      writeFileSync(tmp, JSON.stringify(receipt.parse(target)), { flag: 'wx', mode: 0o600 });
      renameSync(tmp, path);
    },
  };
}

async function confirm() {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    return await rl.question('Create this project, service and scoped token? Type create to continue: ') === 'create';
  } finally {
    rl.close();
  }
}

export async function command(args: string[], store: ReturnType<typeof storage>, ask = confirm,
  pause = () => wait(10_000), getRevision = revision, output = join(import.meta.dirname, '..', destination)) {
  const [action, experiment] = args;
  if (!['setup', 'run', 'fetch', 'teardown'].includes(action) || args.length !== (action === 'run' ? 2 : 1) ||
      (action === 'run' && !manifest.shape.experiment.safeParse(experiment).success)) throw new Stop(usage);
  console.log(`Railway project ${projectName} · production · ${serviceName} · Singapore (${region})`);
  const t = store.load();
  if (action === 'setup') {
    if (t) throw new Stop('Already have an experiment project receipt. Use run or teardown.');
    console.log('New private project, one replica, two provider keys. No volume, domain, schedule or automatic restart.');
    await setup(credentials.parse(store.owner()), ask, store.save);
    console.log(store.load() ? 'Experiment service ready.' : 'Cancelled.');
    return;
  }
  if (action === 'teardown') {
    if (!t) return console.log('No managed project remains here.');
    const owner = credentials.pick({ WORKSPACE_TOKEN: true }).parse(store.owner());
    await teardown(owner.WORKSPACE_TOKEN, t);
    store.save(null);
    return console.log('Project deletion scheduled. Keep local results and revoke the dedicated credentials.');
  }
  if (!t?.token) throw new Stop('Complete setup first.');
  let code: string;
  try { code = getRevision(); }
  catch { throw new Stop('Use a clean Git checkout of the experiment revision.'); }
  const client = await runner(t);
  if (action === 'run') {
    const run = manifest.parse({ experiment, revision: code, nonce: randomUUID() });
    const archive = bundle(run);
    if (getRevision() !== code) throw new Stop('Checkout changed during packaging.');
    const deploymentId = await client.deploy(archive, () => {
      // Leave the previous fetch pointer alone on preflight refusal. Once
      // sending, an unacknowledged upload must never look like that prior run.
      t.last = run;
      store.save(t);
    });
    t.last = { ...run, deploymentId };
    store.save(t);
    console.log('Uploaded. Waiting for the experiment to exit and logs to arrive.');
    await pause();
  }
  const last = t.last;
  if (!last?.deploymentId) throw new Stop('Incomplete or missing upload. Check Railway before starting a new run.');
  if (last.revision !== code) throw new Stop('Use a clean checkout at the run revision ' + last.revision + ' to fetch.');
  const { deploymentId, ...run } = last;
  // The build is outside the worker deadline. Never redeploy on a polling failure.
  const polls = Math.ceil((experiments[run.experiment].limits.milliseconds + 9 * 60_000) / 10_000);
  for (let attempt = 0; attempt < polls; attempt++) {
    if (await client.stopped(deploymentId)) {
      for (let read = 0; read < 4; read++) {
        const rows = collect(run, deploymentId, await client.logs(deploymentId));
        if (rows) {
          const { name, scored } = saveResults(output, run, rows);
          const errors = rows.filter(r => r.error).length;
          console.log(`Fetched ${rows.length} attempts including ${errors} errors. Score with`);
          console.log(`node lookup-experiment/decision-metrics.ts ${destination}/${name}/*.jsonl`);
          if (run.experiment !== 'lookup') printProbes(scored);
          return;
        }
        await pause();
      }
      break;
    }
    await pause();
  }
  throw new Stop(incomplete);
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  const running = args[0] === 'run' || args[0] === 'fetch';
  process.once('SIGINT', () => {
    console.error(running ? incomplete : 'Interrupted. Check Railway before retrying.');
    process.exit(130);
  });
  try {
    const directory = join(homedir(), '.config', projectName);
    await command(args, storage(directory));
  } catch (error) {
    // CLI, schema, filesystem and API errors can include private identifiers or values.
    if (error instanceof Stop) console.error(error.message);
    else console.error(running ? incomplete : 'Check private configuration, permissions and Railway state before retrying.');
    process.exitCode = 1;
  }
}
