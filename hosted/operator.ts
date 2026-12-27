import { randomUUID } from 'node:crypto';
import { database, origin } from './config.ts';
import { migrate, provision, setEnabled } from './storage/admin.ts';
import { createConnection, listConnections, revokeConnection } from './storage/connections.ts';

const [command, ...args] = process.argv.slice(2);
const [id, zone, ...extra] = args;
const pool = await database('migrator');
try {
  if (command === 'migrate' && !id) {
    const { installLanguage } = await import('./language-import.ts');
    await migrate(pool);
    await installLanguage(pool);
  } else if (command === 'connection') {
    const [action, learner, arg] = args;
    if (action === 'create' && args.length === 3 && (arg === 'save_learning_moment' || arg === 'import_article')) {
      const { id, token } = await createConnection(pool, learner, arg);
      console.log('Connection', id);
      process.stdout.write(token + '\n');
    } else if (action === 'list' && args.length === 2) {
      console.log(JSON.stringify(await listConnections(pool, learner), null, 2));
    } else if (action === 'revoke' && args.length === 3) {
      await revokeConnection(pool, learner, arg);
    } else throw new Error('Expected connection create UUID (save_learning_moment or import_article) | list UUID | revoke UUID CONNECTION_UUID');
  } else if ((command === 'invite' || command === 'operator') && /^user_[A-Za-z0-9]+$/.test(id) && zone &&
      new Set(extra).size === extra.length && extra.every(flag => ['--disabled', '--synthetic'].includes(flag))) {
    const account = { issuer: origin('CLERK_ISSUER'), subject: id };
    console.log((await provision(pool, randomUUID(), zone, {
      account, operator: command === 'operator', enabled: !extra.includes('--disabled'), synthetic: extra.includes('--synthetic'),
    })).learnerId);
  } else if ((command === 'disable' || command === 'enable') && id && !zone) {
    await setEnabled(pool, id, command === 'enable');
  } else throw new Error('Expected migrate | invite or operator user_ID timeZone [--disabled] [--synthetic] | disable UUID | enable UUID | connection create/list/revoke UUID ...');
} catch (error) {
  if (error instanceof Error && 'code' in error && error.code === '23505') throw new Error('Already bound');
  if (error instanceof Error && 'code' in error) throw new Error('Journal administration failed. Check the database, account and role.');
  throw error;
} finally {
  await pool.end();
}
