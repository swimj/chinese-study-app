import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import { withDatabase } from './database.ts';
import { apps, onImage, railway, settings, stopped } from './railway.ts';
import { history, inspectImage, interrupted, release, requireThat, Stop, type Release } from './release.ts';

const directory = join(homedir(), '.config', 'mandarin-journal');
const pending = join(directory, 'pending.json'), last = join(directory, 'last.json');
const receipt = z.object({
  projectId: z.string(), environmentId: z.string(), from: release, to: release,
  offline: z.boolean(), restoring: z.boolean(), previous: z.boolean(),
});

function privateFile(path: string): unknown {
  const dir = lstatSync(directory), file = lstatSync(path);
  requireThat(dir.isDirectory() && dir.uid === process.getuid!() && (dir.mode & 0o777) === 0o700 &&
    file.isFile() && file.nlink === 1 && file.uid === dir.uid && (file.mode & 0o777) === 0o600,
    'Use a private settings directory (0700) and owner-only regular files (0600).');
  return JSON.parse(readFileSync(path, 'utf8'));
}

async function ask() {
  interrupted.signal.throwIfAborted();
  const input = createInterface({ input: process.stdin, output: process.stdout });
  interrupted.signal.addEventListener('abort', () => input.close(), { once: true });
  input.on('SIGINT', () => input.close());
  try {
    process.stdout.write('Proceed? [y/N] ');
    for await (const line of input) return /^(y|yes)$/i.test(line.trim());
    return false;
  } finally { input.close(); }
}

async function update(work: string, args: string[]) {
  const preview = args.includes('--preview');
  const [requested, ...extra] = args.filter(a => a !== '--preview');
  const previous = requested === '--previous';
  requireThat(!extra.length && (!requested || previous || /^[0-9a-f]{7,40}$/.test(requested)),
    'Use npm run update:hosted -- [--preview] [COMMIT | --previous]');
  const path = join(directory, 'railway.json');
  requireThat(existsSync(path), 'Set up ~/.config/mandarin-journal/railway.json first. See hosted/UPDATE.md.');
  const parsed = settings.safeParse(privateFile(path));
  requireThat(parsed.success, 'Check the private Railway settings against hosted/UPDATE.md.');
  const target = parsed.data;
  const { projectId, environmentId } = target;
  const rail = railway(directory, target);
  const start = await rail.status('review');
  const prior = existsSync(pending) ? receipt.parse(privateFile(pending)) : undefined;
  const completed = existsSync(last) ? receipt.parse(privateFile(last)) : undefined;
  for (const record of [prior, completed]) if (record) {
    requireThat(record.projectId === projectId && record.environmentId === environmentId,
      'The saved update belongs to another deployment. Check your private settings.');
  }

  async function identify(image: string): Promise<Release> {
    if (target.adopted?.image === image) return target.adopted;
    const [name, digest] = image.split('@');
    return inspectImage(name, digest);
  }

  if (!prior) {
    requireThat(apps.every(name => onImage(start[name], start.web.source.image)),
      'Cannot confirm one running digest for web and worker. Check Railway deployments before updating.');
  }
  const undo = previous && prior && !prior.previous;
  requireThat(!undo || !prior.offline,
    'Cannot go back after starting an offline update. Rerun without --previous to finish the saved commit.');
  const restoring = Boolean(undo || prior?.restoring);
  const from = undo ? prior.to : prior?.from ?? await identify(start.web.source.image);
  const repo = join(work, 'repo');
  mkdirSync(repo);
  const main = await history(repo);
  let to: Release;
  if (prior) {
    requireThat(!requested || previous || prior.to.commit.startsWith(requested),
      'An update is unfinished. Rerun without a commit to finish it first.');
    to = undo ? prior.from : prior.to;
    console.log(restoring ? 'Restoring the last working image.' : 'Resuming the unfinished update.');
  } else if (previous) {
    requireThat(completed && completed.to.image === from.image, 'No previous update recorded for this deployment.');
    to = completed.from;
  } else if (requested && completed?.from.commit.startsWith(requested) && completed.to.image === from.image) {
    to = completed.from;
  } else {
    to = await main.select(requested);
  }
  if (prior || previous || to.image === completed?.from.image) {
    requireThat((await identify(to.image)).commit === to.commit, 'The recorded image revision has changed.');
  }
  for (const name of apps) {
    const s = start[name];
    const active = [from, to].find(r => onImage(s, r.image));
    const failed = ['FAILED', 'CRASHED'].includes(s.latestDeployment?.status ?? '');
    const known = [from.image, to.image].includes(s.source.image);
    const failedRollout = restoring && failed && s.activeDeployments.every(d =>
      [from, to].some(r => d.meta?.imageDigest === r.image.split('@')[1]));
    requireThat(active || (prior && known && (stopped(s) || failedRollout)),
      name + ' has an unexpected or unfinished deployment. Check Railway and retry after it settles.' +
      (prior && !prior.offline ? ' Use --previous for a failed image-only update.' : ''));
    console.log(name + (active ? ' running ' + active.commit.slice(0, 12) : failed ? ' failed to start' : ' stopped'));
  }
  console.log('Target ' + to.commit.slice(0, 12) + ' for web and worker');
  const backwards = await main.describe(from, to);
  const contract = await main.prepare(to.commit);
  const { changes, apply } = await rail.plan(contract.app, start, to.image, join(work, 'plan.json'));
  await withDatabase(rail.env, directory, target.migratorPassword, contract, async db => {
    const before = await db.inspect();
    const offline = before.pending > 0 || before.install;
    requireThat(!((backwards || restoring) && offline) &&
      !(completed?.offline && from.image === completed.to.image && to.image === completed.from.image),
      'Cannot go back across a database or shared dictionary change. Select a compatible newer commit.');
    if (offline) {
      console.log('Pending migrations ' + before.pending + '. Shared dictionary ' +
        (before.install ? 'needs installation.' : 'already installed.'));
      console.log('Web and worker will stop. The Journal will be briefly unavailable. You cannot go back afterwards.');
      console.log('No recent database copy verified. Assume there is no backup. Decline to make a copy first.');
    } else {
      console.log('No database migration or dictionary installation needed.');
      if (prior?.offline) console.log('Database work is complete. Do not start the old version.');
    }
    if (!prior && !offline && from.image === to.image) {
      console.log('Already up to date at ' + to.commit.slice(0, 12) + '.');
      return;
    }
    console.log('Worker settings will stay unchanged. A live worker can immediately make model calls.');
    if (preview || !await ask()) {
      console.log('No changes made.');
      return;
    }

    if (offline) await db.prepare();
    else if (prior?.offline) await db.verifyDictionary();
    const now = await db.inspect();
    requireThat(now.pending === before.pending && now.install === before.install,
      'The database changed during review. Preview again.');
    // Make staging the last remote check before stopping services or applying images.
    const current = await rail.status('review');
    requireThat(isDeepStrictEqual(current, start), 'Deployments changed during review. Preview again.');
    // Write before the first mutation. A restart re-reads actual database
    // and deployment state instead of trusting a local step counter.
    const record = { projectId, environmentId, from, to, offline: offline || prior?.offline || false,
      restoring, previous: previous || prior?.previous || false };
    const next = join(work, 'next.json');
    writeFileSync(next, JSON.stringify(record), { mode: 0o600 });
    renameSync(next, pending);
    if (offline) {
      console.log('Stopping web and worker…');
      await rail.down(current);
      console.log('Both stopped. Updating the database…');
      try { await db.migrate(); }
      catch (error) {
        console.error('Web and worker remain stopped. No new version started. The schema may have advanced.');
        throw error;
      }
      // Config apply can merge staged edits made during the migration.
      if (changes) {
        console.log('Database work complete. Web and worker are stopped. Rechecking Railway before changing images…');
        await rail.status('before-apply');
      }
    }
    console.log('Applying the checked image plan and waiting for both services…');
    await apply();
    await rail.verify(to.image, Boolean(prior) || offline);
    if (restoring) rmSync(pending);
    else renameSync(pending, last);
    console.log('Running ' + to.commit.slice(0, 12) + ' on web and worker. Both digests match. Web /health ok. Worker ready.');
  });
}

process.umask(0o077);
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) {
  process.on(signal, () => interrupted.abort());
}
const work = mkdtempSync(join(tmpdir(), 'journal-update-'));
try {
  await update(work, process.argv.slice(2));
} catch (error) {
  console.error(interrupted.signal.aborted ? 'Update interrupted.' : error instanceof Stop ? error.message :
    'Could not verify the update. Check the private settings, CLI version and connectivity.');
  if (existsSync(pending)) console.error('Update incomplete. Check deployments privately and rerun to resume the saved commit.');
  process.exitCode = 1;
} finally {
  rmSync(work, { recursive: true, force: true });
}
