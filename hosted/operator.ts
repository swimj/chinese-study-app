import { randomUUID } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import { database, origin } from './config.ts';
import { collectThrough, migrate, provision, setEnabled } from './storage/admin.ts';
import { createConnection, listConnections, operatorConnection, revokeConnection } from './storage/connections.ts';

const [command, ...args] = process.argv.slice(2);
const [id, zone, ...extra] = args;
const pool = await database('migrator');
try {
  if (command === 'migrate' && !id) {
    const { installLanguage } = await import('./language-import.ts');
    await migrate(pool);
    await installLanguage(pool);
  } else if (command === 'collect-through') {
    const [learner, through] = args;
    const apply = extra.length === 1 && extra[0] === '--apply';
    if (!/^\d+$/.test(through) || !Number.isSafeInteger(Number(through)) || (extra.length && !apply))
      throw new Error('Expected collect-through UUID NOTE_NUMBER [--apply]');
    await collectThrough(pool, learner, Number(through), apply, count => {
      console.log(`Journal ${learner} through note #${through} would mark ${count} notes collected.`);
    });
    console.log(apply ? 'Done.' : 'Preview only. Repeat with --apply to mark these notes.');
  } else if (command === 'connection') {
    const [action, learner, arg, file] = args;
    if (action === 'create' && arg === operatorConnection && args.length === 4 && isAbsolute(file)) {
      const { id } = await createConnection(pool, learner, arg, token => {
        try {
          writeFileSync(file, `journal_operator = "${token}"\n`, { flag: 'wx', mode: 0o600, flush: true });
        } catch { throw new Error('Choose a new file in a private, writable directory. Existing files are never replaced.'); }
      });
      console.log('Connection', id);
    } else if (action === 'create' && args.length === 3 && (arg === 'save_learning_moment' || arg === 'import_article')) {
      const { id, token } = await createConnection(pool, learner, arg);
      console.log('Connection', id);
      process.stdout.write(token + '\n');
    } else if (action === 'list' && args.length === 2) {
      console.log(JSON.stringify(await listConnections(pool, learner), null, 2));
    } else if (action === 'revoke' && args.length === 3) {
      await revokeConnection(pool, learner, arg);
    } else throw new Error('Expected connection create UUID (sm_operator /NEW_FILE | save_learning_moment | import_article) | list UUID | revoke UUID CONNECTION_UUID');
  } else if ((command === 'invite' || command === 'operator') && /^user_[A-Za-z0-9]+$/.test(id) && zone &&
      new Set(extra).size === extra.length && extra.every(flag => ['--disabled', '--synthetic'].includes(flag))) {
    const account = { issuer: origin('CLERK_ISSUER'), subject: id };
    console.log((await provision(pool, randomUUID(), zone, {
      account, operator: command === 'operator', enabled: !extra.includes('--disabled'), synthetic: extra.includes('--synthetic'),
    })).learnerId);
  } else if ((command === 'disable' || command === 'enable') && id && !zone) {
    await setEnabled(pool, id, command === 'enable');
  } else throw new Error('Expected migrate | invite or operator user_ID timeZone [--disabled] [--synthetic] | disable UUID | enable UUID | connection create/list/revoke UUID ... | collect-through UUID NOTE_NUMBER [--apply]');
} catch (error) {
  if (error instanceof Error && 'code' in error && error.code === '23505') throw new Error('Already bound');
  if (error instanceof Error && 'code' in error) throw new Error('Journal administration failed. Check the database, account and role.');
  throw error;
} finally {
  await pool.end();
}
