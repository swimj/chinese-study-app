import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { database } from './database.ts';
import { hasIdentity, openLearner } from '../storage/access.ts';
import { provision, setEnabled } from '../storage/admin.ts';
import { AccessDenied, bind, queue, scoped, transaction } from '../storage/transaction.ts';

const issuer = 'https://clerk.fixture.invalid';
const subject = 'user_New';
const account = { issuer, subject };

test('web can create only an ordinary learner, once, without changing its own scope or any existing binding', async t => {
  const { admin, web, worker, importer, migrator } = await database(t);
  const operator = randomUUID();
  await provision(migrator, operator, 'UTC', { operator: true, account: { issuer, subject: 'user_Owner' } });
  for (const sql of [
    'select * from control.learners', 'insert into control.learners default values',
    "update control.learners set subject='user_New'", "update control.learners set issuer='other'",
    'delete from control.learners', 'update journal.settings set operator=true',
    'update journal.settings set synthetic=true', 'insert into journal.settings(operator) values(true)',
    'select control.operator_issuer()',
  ]) await assert.rejects(web.query(sql), { code: '42501' });
  for (const pool of [worker, importer]) {
    for (const sql of [
      "select journal.has_identity('i','s')", "select journal.open_learner('i','s','UTC')",
      "select * from journal.learner_access('{}')", "select journal.set_learner_access('s',1,false)",
    ]) await assert.rejects(pool.query(sql), { code: '42501' });
  }
  await assert.rejects(web.query("select journal.open_learner(null,null,'UTC')"), /Expected a Clerk identity/);
  assert.equal(await hasIdentity(web, issuer, subject), false);
  const created = await Promise.all(Array.from({ length: 8 }, () => openLearner(web, issuer, subject, 'Asia/Tokyo')));
  assert.equal(created.filter(Boolean).length, 1);
  assert.equal(await hasIdentity(web, issuer, subject), true);
  const state = async () => (await admin.query(`select learner_id,enabled,generation,issuer,subject,operator,synthetic,
    initialized,time_zone from control.learners join journal.settings using(learner_id) where subject=$1`, [subject])).rows;
  const [row] = await state();
  assert.notEqual(row.learner_id, operator);
  assert.deepEqual(await state(), [{ learner_id: row.learner_id, enabled: true, generation: 1, issuer, subject,
    operator: false, synthetic: false, initialized: false, time_zone: 'Asia/Tokyo' }]);
  await transaction(web, async db => {
    await bind(db, operator);
    assert.equal(await openLearner(db, issuer, 'user_Other', 'not/a-zone'), true);
    assert.deepEqual((await db.query('select learner_id from journal.settings')).rows, [{ learner_id: operator }]);
  });
  await setEnabled(migrator, row.learner_id, false);
  const disabled = await state();
  assert.equal(await openLearner(web, issuer, subject, 'UTC'), false);
  assert.equal(await openLearner(web, issuer, 'user_Owner', 'UTC'), false);
  assert.deepEqual(await state(), disabled);
  assert.equal((await web.query('select * from journal.resolve_identity($1,$2)', [issuer, subject])).rowCount, 0);
});

test('access functions stay inside the operator issuer and fence workers without activating imports or changing roles', async t => {
  const { web, worker, migrator } = await database(t);
  const operator = randomUUID(), learner = randomUUID(), reserved = randomUUID();
  await provision(migrator, operator, 'UTC', { operator: true, account: { issuer, subject: 'user_Owner' } });
  await provision(migrator, learner, 'UTC', { account });
  await provision(migrator, reserved, 'UTC', { enabled: false, account: { issuer, subject: 'user_Import' } });
  await provision(migrator, randomUUID(), 'UTC', { synthetic: true, account: { issuer, subject: 'user_Demo' } });
  await provision(migrator, randomUUID(), 'UTC', { account: { issuer: 'https://other.invalid', subject: 'user_Away' } });
  const old = (await queue(worker)).find(scope => scope.learnerId === learner)!;
  assert.equal(await openLearner(web, issuer, 'user_Import', 'UTC'), false);
  const change = (actor: string, target: string, expected: number, enabled: boolean) =>
    transaction(web, async db => {
      await bind(db, actor);
      return (await db.query('select journal.set_learner_access($1,$2,$3) as changed', [target, expected, enabled])).rows[0].changed;
    });
  const list = (actor: string) => transaction(web, async db => {
    await bind(db, actor);
    return (await db.query('select * from journal.learner_access($1) order by subject',
      [[subject, 'user_Import', 'user_Away']])).rows;
  });
  assert.deepEqual(await list(learner), []);
  assert.equal(await change(learner, subject, 1, false), false);
  for (const target of ['user_Owner','user_Away','user_Demo'])
    assert.equal(await change(operator, target, 1, false), false);
  assert.equal(await change(operator, 'user_Import', 1, true), false);
  assert.equal(await change(operator, subject, 1, false), true);
  assert.equal(await change(operator, subject, 1, true), false);
  assert.deepEqual(await list(operator), [
    { subject: 'user_Import', kind: 'reserved', generation: 1, enabled: false },
    { subject, kind: 'learner', generation: 2, enabled: false },
  ]);
  assert.ok(!(await queue(worker)).some(s => s.learnerId === reserved || s.learnerId === learner));
  assert.equal(await change(operator, subject, 2, true), true);
  await assert.rejects(scoped(worker, old, async () => assert.fail()), AccessDenied);
  assert.equal((await queue(worker)).find(s => s.learnerId === learner)?.generation, 3);
  await setEnabled(migrator, operator, false);
  assert.deepEqual(await list(operator), []);
  assert.equal(await change(operator, subject, 3, false), false);
});
