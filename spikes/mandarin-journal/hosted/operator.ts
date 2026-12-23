import { randomUUID } from 'node:crypto';
import { database, origin } from './config.ts';
import { migrate, provision, setEnabled } from './storage/admin.ts';

const [command, id, zone, ...extra] = process.argv.slice(2);
const pool = await database('migrator');
try {
  if (command === 'migrate' && !id) await migrate(pool);
  else if ((command === 'invite' || command === 'operator') && /^user_[A-Za-z0-9]+$/.test(id) && zone && (!extra.length || (extra.length === 1 && extra[0] === '--disabled'))) {
    const account = { issuer: origin('CLERK_ISSUER'), subject: id };
    console.log((await provision(pool, randomUUID(), zone, account, command === 'operator', !extra.length)).learnerId);
  } else if ((command === 'disable' || command === 'enable') && id && !zone) {
    await setEnabled(pool, id, command === 'enable');
  } else throw new Error('Expected migrate | invite or operator user_ID timeZone [--disabled] | disable UUID | enable UUID');
} catch (error) {
  if (error instanceof Error && 'code' in error && error.code === '23505') throw new Error('Already bound');
  if (error instanceof Error && 'code' in error) throw new Error('Journal administration failed. Check the database, account and role.');
  throw error;
} finally {
  await pool.end();
}
