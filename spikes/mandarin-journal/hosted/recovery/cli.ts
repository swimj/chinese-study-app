import { isAbsolute } from 'node:path';
import { appImage, domain } from '../../.railway/target.ts';
import { database, hostedRelease } from '../config.ts';
import { activate, lookup, prepare, RecoveryError, revision } from './archive.ts';
import { status } from './status.ts';

async function run([command, first, second, third, ...extra]: string[]) {
  if (command === 'status' && !first) {
    const report = await status();
    if (!report.healthy) process.exitCode = 1;
    return report;
  }
  const root = process.env.JOURNAL_RELEASE_ARCHIVE;
  if (!root || !isAbsolute(root)) throw new RecoveryError('Set an absolute JOURNAL_RELEASE_ARCHIVE directory');
  if (command === 'lookup' && !extra.length) {
    const result = await lookup(root, first, second, third);
    if (result.window !== 'inside' || result.error) process.exitCode = 1;
    return result;
  }
  if ((command !== 'prepare' && command !== 'activate') || !first || third || (command === 'prepare') !== !!second) {
    throw new RecoveryError('Expected prepare PG_DIGEST IMAGES | activate PG_DIGEST | lookup TIME [FROM THROUGH] | status');
  }
  const input = { git: revision(), domain, appImage, postgresImage: first, language: hostedRelease };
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
