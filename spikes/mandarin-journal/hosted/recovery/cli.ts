import { readFile } from 'node:fs/promises';
import { openLanguageRelease } from '../../reader-language-release.ts';
import { decide, point, restore, review } from './restore.ts';
import { isAbsolute } from 'node:path';
import { appImage, domain, profile } from '../../.railway/target.ts';
import { checkLanguageRelease, database, hostedRelease } from '../config.ts';
import { activate, lookup, prepare, RecoveryError, revision } from './archive.ts';
import { status } from './status.ts';

async function run([command, first, second, third, ...extra]: string[]) {
  if (command === 'status' && !first) {
    const report = await status();
    if (!report.healthy) process.exitCode = 1;
    return report;
  }
  if (command === 'review' && first && !second) {
    const input = review.parse(JSON.parse(await readFile(first, 'utf8')));
    const pool = await database('restore');
    try { return await decide(pool, input); }
    finally { await pool.end(); }
  }
  const root = process.env.JOURNAL_RELEASE_ARCHIVE;
  if (!root || !isAbsolute(root)) throw new RecoveryError('Set an absolute JOURNAL_RELEASE_ARCHIVE directory');
  if (command === 'lookup' && !extra.length) {
    const result = await lookup(root, first, second, third);
    if (result.window !== 'inside' || result.error) process.exitCode = 1;
    return result;
  }
  if (profile === 'bootstrap') throw new RecoveryError('Select a release profile after database bootstrap');
  if (command === 'check' || command === 'open') {
    if (!first || (command === 'check' && second)) throw new RecoveryError('Supply a private restore plan file');
    const plan = point.parse(JSON.parse(await readFile(first, 'utf8')));
    try {
      checkLanguageRelease();
      const release = openLanguageRelease(hostedRelease.id);
      release.close();
      if (release.identity.digest !== hostedRelease.digest) throw new Error();
    } catch { throw new RecoveryError('Missing or mismatched language data'); }
    const build = { git: revision(), profile, domain, appImage: appImage || plan.web, postgresImage: plan.postgres, language: hostedRelease };
    const pool = await database('restore');
    try {
      return await restore(pool, root, plan, build, command === 'open' ? [second,third,...extra] : undefined);
    } finally { await pool.end(); }
  }
  if ((command !== 'prepare' && command !== 'activate') || !first || third || (command === 'prepare') !== !!second) {
    throw new RecoveryError('Expected prepare PG_DIGEST IMAGES | activate PG_DIGEST | lookup TIME [FROM THROUGH] | status | check PLAN | open PLAN FLAGS | review FILE');
  }
  const input = { git: revision(), profile, domain, appImage, postgresImage: first, language: hostedRelease };
  const pool = await database('migrator');
  try {
    return command === 'prepare' ? await prepare(root, pool, second, input) : await activate(root, pool, input);
  } finally { await pool.end(); }
}

try {
  console.log(JSON.stringify(await run(process.argv.slice(2))));
} catch (error) {
  console.error(error instanceof RecoveryError ? error.message : 'Recovery command failed. Check archive, images, configuration and database access.');
  process.exitCode = 1;
}
