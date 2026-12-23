import { execFileSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { copyFile, lstat, mkdir, readFile, readdir, rename, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import type { Pool, PoolClient } from 'pg';
import { z } from 'zod';
import { versions } from '../storage/admin.ts';
import { transaction } from '../storage/transaction.ts';

export class RecoveryError extends Error {}
const digest = z.string().regex(/^[a-f0-9]{64}$/);
const imageDigest = z.string().regex(/^sha256:[a-f0-9]{64}$/);
const descriptor = z.object({ digest: imageDigest });
const image = z.object({ schemaVersion: z.literal(2), config: descriptor, layers: z.array(descriptor).min(1) });
const metadata = z.strictObject({
  // Releases before the trial option always used custom DNS, production Clerk and copy.
  profile: z.enum(['standard', 'trial']).default('standard'),
  git: z.string().regex(/^[a-f0-9]{40}$/),
  domain: z.hostname(),
  appImage: z.string().regex(/^[a-z0-9.-]+\/[a-z0-9._/-]+@sha256:[a-f0-9]{64}$/),
  postgresImage: imageDigest,
  language: z.strictObject({ id: z.string().regex(/^v[1-9]\d*$/), digest }),
});
export type Metadata = z.input<typeof metadata>;
const manifest = metadata.extend({
  postgresVersion: z.int().min(170000).max(179999),
  migrations: z.array(z.string().regex(/^\d{3}_[a-z_]+$/)).min(1),
  baseImages: z.tuple([imageDigest, imageDigest]),
  files: z.record(z.string().regex(/^(?!.*\.\.)(?!\/)[\w./-]+$/), digest),
});
const instant = z.iso.datetime({ precision: 3 });
const history = z.array(z.strictObject({
  deployment: z.uuid(), sha256: digest, maintenance: instant, active: instant.nullable(),
}));
type Timeline = z.infer<typeof history>;

export function revision() {
  const git = (...args: string[]) => execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore','pipe','pipe'] }).trim();
  if (git('status', '--porcelain', '--', '.', ':!.railway/target.ts')) {
    throw new RecoveryError('Use a clean Journal checkout except for .railway/target.ts');
  }
  return git('rev-parse', 'HEAD');
}

async function sha256(path: string) {
  if (!(await lstat(path)).isFile()) throw new RecoveryError('Expected a regular archive file');
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest('hex');
}

async function readTimeline(root: string) {
  try {
    if (!(await readdir(root)).length) return [];
    const entries = history.parse(JSON.parse(await readFile(join(root, 'timeline.json'), 'utf8')));
    for (const [i, entry] of entries.entries()) {
      const previous = entries[i-1]?.active;
      if ((i && (!previous || previous >= entry.maintenance)) ||
          (entry.active && entry.active <= entry.maintenance)) throw new Error();
    }
    return entries;
  } catch { throw new RecoveryError('Missing or invalid release timeline'); }
}

async function publish(root: string, entries: Timeline) {
  const temp = join(root, randomUUID() + '.tmp');
  await writeFile(temp, JSON.stringify(entries, null, 2), { mode: 0o600, flag: 'wx', flush: true });
  await rename(temp, join(root, 'timeline.json'));
}

async function databaseTime(pool: Pool) {
  const { rows: [row] } = await pool.query<{ time: Date; version: number }>(
    "select clock_timestamp() as time, current_setting('server_version_num')::int as version");
  return row;
}

// Before migration the control table can legitimately be absent. During
// activation a lost commit response can leave the last receipt already present.
async function checkReceipts(client: PoolClient, entries: Timeline, activating: boolean) {
  const { rows } = await client.query<{ deployment: string; manifest_sha256: string }>(
    'select deployment, manifest_sha256 from control.activations order by sequence');
  if (rows.length < entries.length - Number(activating) || rows.length > entries.length ||
      rows.some((row, i) => row.deployment !== entries[i].deployment || row.manifest_sha256 !== entries[i].sha256)) {
    throw new RecoveryError('Database activation history differs from archive');
  }
  return rows.length;
}

// Copy only objects referenced from the single-platform image and the
// allowlisted package inputs. Never archive a checkout or an environment dump.
export async function prepare(root: string, pool: Pool, images: string, input: Metadata, checkout = '.') {
  const data = metadata.parse(input);
  const entries = await readTimeline(root);
  const prior = entries.at(-1);
  if (prior && !prior.active) throw new RecoveryError('An activation is already pending');
  await transaction(pool, async client => {
    await client.query('set local role journal_owner');
    const { rows: [row] } = await client.query("select to_regclass('control.activations') is not null as present");
    if (row.present) await checkReceipts(client, entries, false);
    else if (prior) throw new RecoveryError('Missing database activation history');
  });
  // A failed first copy may leave a partial directory. Keep an explicit empty
  // timeline so the operator can retry without deleting any evidence.
  if (!prior) await publish(root, []);
  const deployment = randomUUID();
  const directory = join(root, deployment);
  await mkdir(directory, { mode: 0o700 });
  const files: Record<string,string> = {};
  async function keep(name: string, source = checkout, expected?: string) {
    const from = join(source, name), to = join(directory, name);
    await mkdir(dirname(to), { recursive: true });
    if (!(await lstat(from)).isFile()) throw new RecoveryError('Expected regular release inputs');
    await copyFile(from, to);
    files[name] = await sha256(to);
    if (expected && files[name] !== expected) throw new RecoveryError('Release input digest mismatch');
    return to;
  }
  for (const service of ['app','postgres']) {
    const expected = service === 'app' ? data.appImage.split('@')[1] : data.postgresImage;
    const file = await keep(service + '/manifest.json', images, expected.slice(7));
    const { config, layers } = image.parse(JSON.parse(await readFile(file, 'utf8')));
    for (const { digest } of [config, ...layers]) {
      const hash = digest.slice(7);
      await keep(service + '/' + hash, images, hash);
    }
    const info = JSON.parse(await readFile(join(directory, service, config.digest.slice(7)), 'utf8'));
    if (info.os !== 'linux' || info.architecture !== 'amd64' ||
        (service === 'app' && info.config?.Labels?.['org.opencontainers.image.revision'] !== data.git)) {
      throw new RecoveryError('Wrong image platform or Git revision');
    }
    if (await readFile(await keep(service + '/version', images), 'utf8') !== 'Directory Transport Version: 1.1\n') {
      throw new RecoveryError('Expected Skopeo directory transport');
    }
  }
  const docker = await readFile(await keep('Dockerfile'), 'utf8');
  const baseImages = [...docker.matchAll(/^FROM \S+@(sha256:\w+)/gm)].map(m => m[1]);
  for (const file of ['.railway/railway.ts','hosted/deploy/package.json','hosted/deploy/package-lock.json',
    'hosted/storage/bootstrap.sql', ...versions.map(v => 'hosted/storage/migrations/' + v + '.sql')]) await keep(file);

  const id = data.language.id;
  const release = 'language-assets/releases/' + id + '/';
  const language = JSON.parse(await readFile(await keep(release + 'manifest.json', checkout, data.language.digest), 'utf8'));
  if (language.releaseId !== id) throw new RecoveryError('Wrong language identity');
  for (const binary of ['lex.sqlite','catalog.sqlite']) {
    await keep('language-assets/.cache/' + id + '/releases/' + id + '/' + binary, checkout,
      digest.parse(language.binaries[binary].sha256));
  }
  for (const file of [release + 'LICENSE.txt', release + 'NOTICE.md', 'language-assets/releases/seed/manifest.json',
    'language-assets/registry/' + id + '.json', 'language-assets/registry/transitions/seed-to-' + id + '.jsonl',
    'lookup-experiment/sense-catalog.sample.json']) await keep(file);

  const { version: postgresVersion, time } = await databaseTime(pool);
  const maintenance = time.toISOString();
  if (prior?.active && prior.active >= maintenance) throw new RecoveryError('Database clock did not advance');
  const record = manifest.parse({ ...data, files, baseImages, migrations: versions, postgresVersion });
  const path = join(directory, 'release.json');
  await writeFile(path, JSON.stringify(record, null, 2), { mode: 0o600, flag: 'wx', flush: true });
  entries.push({ deployment, maintenance, sha256: await sha256(path), active: null });
  await publish(root, entries);
  return { deployment, maintenance };
}

async function verify(root: string, entry: Timeline[number]) {
  const directory = join(root, entry.deployment);
  async function check(name: string, expected: string) {
    const path = join(directory, name);
    // Avoid reflecting arbitrary paths from a corrupt file in diagnostics.
    const actual = await sha256(path).catch(() => null);
    if (!actual) throw new RecoveryError('Missing or unreadable archived file: ' + name);
    if (actual !== expected) throw new RecoveryError('Archived file digest mismatch: ' + name);
    return path;
  }
  const path = await check('release.json', entry.sha256);
  const record = manifest.parse(JSON.parse(await readFile(path, 'utf8')));
  for (const [file, expected] of Object.entries(record.files)) await check(file, expected);
  return record;
}

// One offline operator. A failed or ambiguous commit leaves the external
// timeline pending. Retrying the same activation confirms the database receipt.
export async function activate(root: string, pool: Pool, input: Metadata) {
  const entries = await readTimeline(root);
  const entry = entries.at(-1);
  if (!entry || entry.active) throw new RecoveryError('No prepared release');
  const record = await verify(root, entry);
  if (JSON.stringify(metadata.parse(input)) !== JSON.stringify(metadata.strip().parse(record))) {
    throw new RecoveryError('Checkout or target differs from prepared release');
  }
  await transaction(pool, async client => {
    await client.query('set local role journal_owner');
    await client.query('lock table control.activations, control.migrations in exclusive mode');
    const { rows: [db] } = await client.query(`select current_setting('server_version_num')::int as version,
      (select array_agg(version order by version) from control.migrations) as migrations`);
    if (db.version !== record.postgresVersion || JSON.stringify(db.migrations) !== JSON.stringify(record.migrations)) {
      throw new RecoveryError('PostgreSQL or migration mismatch');
    }
    if (await checkReceipts(client, entries, true) < entries.length) {
      await client.query('insert into control.activations(deployment,manifest_sha256) values ($1,$2)',
        [entry.deployment, entry.sha256]);
    }
  });
  // Round up past commit. Never infer which migrations exist inside downtime.
  const { time } = await databaseTime(pool);
  entry.active = new Date(time.getTime()+1).toISOString();
  if (entry.active <= entry.maintenance) throw new RecoveryError('Database clock did not advance');
  await publish(root, entries);
  return entry;
}

export async function lookup(root: string, target: string, from?: string, through?: string) {
  if (![target, from, through].every(t => !t || instant.safeParse(t).success) || !target ||
      (from && through && from > through)) throw new RecoveryError('Use ordered UTC dates YYYY-MM-DDTHH:mm:ss.sssZ');
  const window = !from || !through ? 'unknown' : target < from || target > through ? 'outside' : 'inside';
  const entry = (await readTimeline(root)).findLast(item => item.maintenance <= target);
  if (!entry?.active || target < entry.active) {
    return { window, error: entry ? 'Maintenance or activation pending' : 'No recorded activation' };
  }
  try {
    const { profile, git, domain, language, appImage, postgresImage, postgresVersion, migrations } = await verify(root, entry);
    return { window, deployment: entry.deployment, manifestSha256: entry.sha256, git, language,
      profile, domain, appImage, postgresImage, postgresVersion, migrations, migration: migrations.at(-1) };
  } catch (error) {
    return { window, error: error instanceof RecoveryError ? error.message : 'Invalid release record' };
  }
}

// The sibling may predate later deployments. Only the complete prefix through
// its release belongs in the restored database.
export async function restoredRelease(root: string, db: PoolClient,
    plan: { target: string; from: string; through: string } | { copy: string }, input: Metadata) {
  const entries = await readTimeline(root);
  // Logical dumps identify the active release by its receipt, independently
  // of any continuous WAL history. Both paths verify the entire receipt prefix.
  const active = 'copy' in plan ? entries.find(e => e.deployment === plan.copy)?.active : undefined;
  const result = 'copy' in plan
    ? await lookup(root, active ?? '')
    : await lookup(root, plan.target, plan.from, plan.through);
  if (result.error || !result.deployment) throw new RecoveryError(result.error ?? 'No release');
  if ('copy' in plan ? result.deployment !== plan.copy : result.window !== 'inside') {
    throw new RecoveryError('Restore outside verified release or continuous WAL range');
  }
  const prefix = entries.slice(0, entries.findIndex(e => e.deployment === result.deployment) + 1);
  const entry = prefix.at(-1);
  if (!entry || entry.sha256 !== result.manifestSha256) throw new RecoveryError('Release timeline changed');
  await checkReceipts(db, prefix, false);
  const { rows: [server] } = await db.query(`select current_setting('server_version_num')::int as version,
    (select array_agg(version order by version) from control.migrations) as migrations`);
  if (result.postgresVersion !== server.version || result.postgresImage !== input.postgresImage) {
    throw new RecoveryError('Restored PostgreSQL build mismatch');
  }
  if (result.profile !== (input.profile ?? 'standard')) throw new RecoveryError('Railway profile mismatch');
  if (result.appImage !== input.appImage || result.git !== input.git || result.domain !== input.domain) {
    throw new RecoveryError('Application build, revision or domain mismatch');
  }
  if (result.language.id !== input.language.id || result.language.digest !== input.language.digest) {
    throw new RecoveryError('Language release mismatch');
  }
  if ([result.migrations, server.migrations].some(v => JSON.stringify(v) !== JSON.stringify(versions))) {
    throw new RecoveryError('Migration history mismatch');
  }
  return entry.deployment;
}
