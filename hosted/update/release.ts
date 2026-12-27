import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { z } from 'zod';

const repository = 'https://github.com/swimj/chinese-study-app.git';
const published = 'ghcr.io/swimj/mandarin-journal-main';
export const revision = z.string().regex(/^[a-f0-9]{40}$/);
export const pinned = z.string().regex(/^[a-z0-9.-]+\/[a-z0-9._/-]+@sha256:[a-f0-9]{64}$/);
export const release = z.object({ commit: revision, image: pinned });
export type Release = z.infer<typeof release>;

// Only these operator messages can reach the terminal. Child output (including
// Railway errors and plans) can contain credentials or private identifiers.
export class Stop extends Error {}
export function requireThat(ok: unknown, message: string): asserts ok {
  if (!ok) throw new Stop(message);
}

export const interrupted = new AbortController();
export const cleanEnv = {
  HOME: process.env.HOME, PATH: process.env.PATH, SSH_AUTH_SOCK: process.env.SSH_AUTH_SOCK,
  GIT_TERMINAL_PROMPT: '0', NO_COLOR: '1', RAILWAY_NO_AUTO_UPDATE: '1',
};
export function run(cwd: string, file: string, args: string[], failure: string,
                    env: NodeJS.ProcessEnv = cleanEnv, timeout = 120_000, input?: string) {
  return new Promise<string>((resolve, reject) => {
    const child = execFile(file, args, { cwd, env, timeout, signal: interrupted.signal, maxBuffer: 16 * 1024 ** 2 },
      (error, stdout) => {
        if (!error) return resolve(stdout.trim());
        if (error.code === 'ENOENT') return reject(new Stop(`Put ${file} on PATH.`));
        reject(new Stop(failure));
      });
    // Even end('') writes to the pipe and can race a short-lived Git command.
    if (input === undefined) child.stdin?.end();
    else child.stdin?.on('error', () => reject(new Stop(failure))).end(input);
  });
}

const hash = (bytes: Uint8Array) => 'sha256:' + createHash('sha256').update(bytes).digest('hex');
const registryError = 'Cannot read the public Journal image. Check GHCR visibility, the image and your connection.';

async function registry(name: string) {
  requireThat(/^ghcr\.io\/[a-z0-9._-]+(?:\/[a-z0-9._-]+)+$/.test(name),
    'For an image outside GHCR, record its exact digest and build commit as adopted in the private settings.');
  const path = name.slice('ghcr.io/'.length);
  const base = 'https://ghcr.io/v2/' + path + '/';
  const response = await fetch('https://ghcr.io/token?service=ghcr.io&scope=repository:' + path + ':pull',
    { signal: AbortSignal.timeout(20_000) });
  requireThat(response.ok, registryError);
  const { token } = z.object({ token: z.string().min(1) }).parse(await response.json());
  return async (url: string) => {
    requireThat(url.startsWith(base), registryError);
    const result = await fetch(url, {
      headers: { Authorization: 'Bearer ' + token,
        Accept: 'application/vnd.oci.image.manifest.v1+json, application/vnd.docker.distribution.manifest.v2+json, */*' },
      signal: AbortSignal.timeout(30_000),
    });
    requireThat(result.ok, registryError);
    return result;
  };
}

async function tags() {
  const get = await registry(published);
  const tags = new Set<string>();
  let url = 'https://ghcr.io/v2/' + published.slice(8) + '/tags/list?n=100';
  while (url) {
    const response = await get(url);
    const page = z.object({ tags: z.array(z.string()) }).parse(await response.json());
    for (const tag of page.tags) tags.add(tag);
    const link = response.headers.get('link');
    if (!link) break;
    const next = /^<([^>]+)>;\s*rel="next"$/.exec(link);
    requireThat(next, registryError);
    url = new URL(next[1], url).href;
  }
  return tags;
}

// Inspect the single linux/amd64 manifest and its configuration without Docker.
// Hash what we read, so a tag move cannot change what the plan will deploy.
export async function inspectImage(name: string, ref: string): Promise<Release> {
  try {
    const get = await registry(name);
    const base = 'https://ghcr.io/v2/' + name.slice(8) + '/';
    async function read(path: string, expected?: string) {
      const bytes = new Uint8Array(await (await get(base + path)).arrayBuffer());
      const digest = hash(bytes);
      requireThat(!expected || digest === expected, 'Image digest mismatch. Check the published image.');
      return { digest, data: JSON.parse(Buffer.from(bytes).toString()) as unknown };
    }
    const byDigest = ref.startsWith('sha256:');
    const manifest = await read('manifests/' + ref, byDigest ? ref : undefined);
    const { config } = z.object({ config: z.object({ digest: z.string().regex(/^sha256:[a-f0-9]{64}$/) }) })
      .parse(manifest.data);
    const blob = await read('blobs/' + config.digest, config.digest);
    const image = z.object({ os: z.literal('linux'), architecture: z.literal('amd64'),
      config: z.object({ Labels: z.object({ 'org.opencontainers.image.revision': revision }) }) }).parse(blob.data);
    const commit = image.config.Labels['org.opencontainers.image.revision'];
    requireThat(byDigest || commit === ref, 'Published image revision disagrees with its commit tag.');
    return { commit, image: name + '@' + manifest.digest };
  } catch (error) {
    if (error instanceof Stop) throw error;
    throw new Stop('Cannot verify the image platform or revision. Check the label, digest and GHCR access.');
  }
}

export async function history(directory: string) {
  const git = (...args: string[]) => run(directory, 'git', args, 'Cannot read main from GitHub. Check Git and your connection.');
  await git('clone', '--filter=blob:none', '--single-branch', '--branch', 'main', '--no-checkout', repository, '.');
  const commits = (await git('rev-list', '--first-parent', 'HEAD')).split('\n');
  async function select(prefix?: string) {
    const matches = prefix ? commits.filter(c => c.startsWith(prefix)) : commits;
    requireThat(!prefix || matches.length === 1, 'Give a unique commit on main (7 to 40 hex digits).');
    const available = await tags().catch(() => { throw new Stop(registryError); });
    const commit = matches.find(c => available.has(c));
    requireThat(commit, 'No published image yet for ' + (prefix ? 'that commit.' : 'main.') + ' Check Journal PostgreSQL on GitHub.');
    return inspectImage(published, commit);
  }
  async function describe(from: Release, to: Release) {
    const a = commits.indexOf(from.commit), b = commits.indexOf(to.commit);
    requireThat(a >= 0 && b >= 0, 'Cannot match both image revisions to main. Check the adopted build commit.');
    if (a === b) return false;
    const backwards = b > a;
    const range = backwards ? to.commit + '..' + from.commit : from.commit + '..' + to.commit;
    console.log(backwards ? 'Changes to remove' : 'Changes to include');
    const lines = await git('log', '--first-parent', '--format=%h %s', range);
    for (const line of lines.split('\n')) console.log('  ' + line.replace(/[\p{Cc}\p{Cf}]/gu, ''));
    return backwards;
  }
  async function prepare(commit: string) {
    // Inspect the selected tree, not main or the operator's checkout. The
    // retired study app also had a root package.json.
    const nested = 'spikes/mandarin-journal';
    const admin = 'hosted/storage/admin.ts';
    const path = await git('ls-tree', '--name-only', commit, '--', admin, join(nested, admin));
    requireThat(path === admin || path === join(nested, admin),
      'Cannot locate the Journal in the selected commit.');
    const app = path === admin ? directory : join(directory, nested);
    if (path !== admin) {
      // The earliest nested releases also import dictionary and pinyin libraries.
      await git('sparse-checkout', 'set', nested, 'scripts/lib', 'src/lib');
    }
    await git('checkout', '--detach', commit);
    await run(app, 'npm', ['ci', '--ignore-scripts', '--no-fund', '--no-audit'],
      'Could not install the locked release dependencies. Check npm and retry.');
    // Read the release's own contract, including releases predating this updater.
    const result = await run(app, process.execPath, ['--input-type=module', '-e', `
      import { versions } from './hosted/storage/admin.ts';
      import { hostedManifest } from './hosted/language.ts';
      console.log(JSON.stringify({ versions, dictionary: hostedManifest().identity }));
    `], 'Cannot read the migration list and dictionary from the selected commit.');
    const contract = z.object({
      versions: z.array(z.string().min(1)).min(1),
      dictionary: z.object({ id: z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/), digest: z.string().regex(/^[a-f0-9]{64}$/) }),
    }).parse(JSON.parse(result));
    return { app, ...contract };
  }
  return { select, describe, prepare };
}
