import assert from 'node:assert/strict';
import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import { database } from './config.ts';
import { install, loadEntries } from './language.ts';
import { versions } from './storage/admin.ts';

assert.deepEqual(process.argv.slice(2), ['migrate']);
assert.ok(existsSync('downloaded'));
appendFileSync(process.env.HOME + '/events', 'migrate\n');
const pool = database('migrator');
const db = await pool.connect();
try {
  await db.query('begin');
  await db.query('set local role journal_owner');
  const { rows } = await db.query('select version from control.migrations order by version');
  assert.deepEqual(rows.map(row => row.version), versions.slice(0, rows.length));
  for (const version of versions.slice(rows.length)) {
    await db.query(readFileSync(new URL('./storage/' + version + '.sql', import.meta.url), 'utf8'));
    await db.query('insert into control.migrations values ($1)', [version]);
  }
  await install(db);
  await loadEntries(db);
  await db.query('commit');
} finally {
  db.release(true);
  await pool.end();
}
