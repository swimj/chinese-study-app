import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { database } from './database.ts';
import { provision, migrate, setEnabled } from '../storage/admin.ts';
import { bind, queue, scoped, transaction, AccessDenied } from '../storage/transaction.ts';
import { hydrate, detach } from '../storage/records.ts';

test('every private relation forces row security, with learner-first keys and distinct runtime grants', async t => {
  const { admin, web, worker, migrator, importer } = await database(t);
  await migrate(migrator);
  const { rows } = await admin.query(`select c.relname, c.relrowsecurity, c.relforcerowsecurity,
    pg_get_indexdef(i.indexrelid,1,true) as key from pg_class c left join pg_index i on
    i.indrelid=c.oid and i.indisprimary where c.relnamespace='journal'::regnamespace and c.relkind='r'`);
  assert.ok(rows.length > 30);
  for (const row of rows) {
    assert.ok(row.relrowsecurity && row.relforcerowsecurity, row.relname);
    assert.equal(row.key, 'learner_id', row.relname);
  }
  for (const pool of [web, worker, importer]) {
    for (const sql of ['set role journal_owner', 'select * from control.learners',
      'create table journal.breakout(id int)', 'create table public.breakout(id int)',
      'update journal.settings set operator=true'])
      await assert.rejects(pool.query(sql), { code: '42501' });
  }
  for (const sql of ['select from journal.journal','select * from journal.work_queue()',
    'insert into journal.images values (null,null,null,null)', 'update journal.requests set status=200'])
    await assert.rejects(web.query(sql), { code:'42501' });
  await assert.rejects(worker.query("select * from journal.resolve_identity('a','b')"), { code:'42501' });
  await assert.rejects(importer.query('delete from journal.receipts'), { code:'42501' });
});

test('a reused connection cannot read or write another learner and recovers after rollback and cancellation', async t => {
  const { worker, migrator } = await database(t);
  const a = randomUUID(), b = randomUUID();
  for (const id of [a,b]) await provision(migrator, id, 'UTC');
  const client = await worker.connect();
  const select = () => client.query('select learner_id from journal.journal');
  try {
    for (const id of [a,b]) {
      await client.query('begin');
      await bind(client,id);
      assert.equal((await select()).rowCount, 0);
      await client.query("insert into journal.journal values($1,1,1,0,'{}')", [id]);
      await client.query('commit');
      assert.equal((await select()).rowCount, 0);
    }
    await client.query('begin');
    await bind(client, a);
    assert.deepEqual((await select()).rows, [{ learner_id:a }]);
    assert.equal((await client.query('delete from journal.journal where learner_id=$1', [b])).rowCount, 0);
    await assert.rejects(client.query("insert into journal.journal values($1,2,2,0,'{}')", [b]), {code:'42501'});
    await client.query('rollback');
    assert.equal((await select()).rowCount, 0);
    await client.query('begin');
    await bind(client,b);
    assert.deepEqual((await select()).rows, [{ learner_id:b }]);
    await client.query("set local statement_timeout='10ms'");
    await assert.rejects(client.query('select pg_sleep(1)'), {code:'57014'});
    await client.query('rollback');
    assert.equal((await select()).rowCount, 0);
  } finally { client.release(); }
});

test('a late failure discards the complete journal write and access generations fence old workers', async t => {
  const { worker, migrator } = await database(t);
  const id = randomUUID();
  await provision(migrator, id, 'Asia/Shanghai');
  const [scope] = await queue(worker);
  const view = await scoped(worker, scope, client => hydrate(client, id, 'Asia/Shanghai', false));
  view.db.prepare('insert into receipts values(?,?)').run(randomUUID(), 'fixture');
  const save = detach(view)!;
  view.db.close();
  await assert.rejects(scoped(worker, scope, async client => {
    await save(client, id);
    throw new Error('interrupted');
  }), /interrupted/);
  await scoped(worker, scope, async client => {
    for (const table of ['journal','receipts','practice_state'])
      assert.equal((await client.query('select from journal.' + table)).rowCount, 0);
    assert.equal((await client.query('select initialized from journal.settings')).rows[0].initialized, false);
  });
  await setEnabled(migrator, id, false);
  await setEnabled(migrator, id, true);
  await assert.rejects(scoped(worker, scope, save), AccessDenied);
  await transaction(worker, async client => {
    await bind(client, id);
    assert.equal((await client.query('select from journal.receipts')).rowCount, 0);
  });
});
