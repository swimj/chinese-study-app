import { comparisonRetry, comparisonTiming, groupedSubjects, historyAndSenses, scheduledMistake, stockAndRecovery } from '../../test/practice-list.ts';
import { demo, idle } from '../../test/curation.ts';
import { reminder, reminderDeck } from '../../test/legacy-reminders.ts';
import { catalogue } from '../../src/practice/practice.ts';
import { openJournal } from '../../src/journal.ts';
import { upsertTarget } from '../../src/storage/record.ts';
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
  for (const sql of ['select from journal.receipts','select * from journal.work_queue()',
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
  const select = () => client.query('select learner_id from journal.receipts');
  try {
    for (const id of [a,b]) {
      await client.query('begin');
      await bind(client,id);
      assert.equal((await select()).rowCount, 0);
      await client.query("insert into journal.receipts values($1,0,'first','hash')", [id]);
      await client.query('commit');
      assert.equal((await select()).rowCount, 0);
    }
    await client.query('begin');
    await bind(client, a);
    assert.deepEqual((await select()).rows, [{ learner_id:a }]);
    assert.equal((await client.query('delete from journal.receipts where learner_id=$1', [b])).rowCount, 0);
    await assert.rejects(client.query("insert into journal.receipts values($1,1,'second','hash')", [b]), {code:'42501'});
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
  view.db.rows.receipts.push({id:randomUUID(),fingerprint:'fixture'});
  const save = detach(view)!;
  view.db.close();
  await assert.rejects(scoped(worker, scope, async client => {
    await save(client, id);
    throw new Error('interrupted');
  }), /interrupted/);
  await scoped(worker, scope, async client => {
    for (const table of ['journal_head','receipts','practice_session'])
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

test('confirm exactly the preview from each tab across worker replacement without refetching', async t => {
  const { worker, migrator } = await database(t);
  const owner = randomUUID();
  await provision(migrator, owner, 'UTC');
  const [scope] = await queue(worker);
  const { createActivity } = await import('../../src/activity/activity.ts');
  const { extractArticle } = await import('../../src/reading/article.ts');
  const { ImportPreview } = await import('../../src/reading/import-validation.ts');
  let downloads = 0;
  async function open(initialized: boolean) {
    const workspace = await scoped(worker, scope, db => hydrate(db, owner, 'UTC', initialized));
    const journal = openJournal(workspace, {
      mode: 'demo', tutor: async () => ({ reply: '', action: null }), friend: async () => '',
      importReading: async url => extractArticle('<h1>Archive ' + ++downloads + '</h1><p>Please sign in if you want more.</p>', 'text/html', url),
    }, createActivity(workspace.db));
    return { journal, async saveAndClose() {
      const write = detach(workspace);
      if (write) await scoped(worker, scope, write);
      journal.close();
      workspace.db.close();
    } };
  }
  const request = () => ({ id: randomUUID(), type:'importReading' as const, url:'https://example.org/review' });
  const first = await open(false);
  const tokens: string[] = [];
  for (let i=0; i<2; i++) {
    await assert.rejects(first.journal.act(request()), error => {
      assert.ok(error instanceof ImportPreview);
      tokens.push(error.preview.token);
      return true;
    });
  }
  await first.saveAndClose();
  const second = await open(true);
  const actions = tokens.map(acceptPreview => ({ ...request(), acceptPreview }));
  for (const action of actions) await second.journal.act(action);
  await second.saveAndClose();
  const third = await open(true);
  for (const action of actions) await third.journal.act(action);
  assert.deepEqual(third.journal.get().reading.documents.slice(-2).map(doc => doc.title), ['Archive 1', 'Archive 2']);
  assert.equal(downloads, 2);
  await third.saveAndClose();
});

test('a bookmark only rewrites progress, and a stale worker cannot publish over it', async t => {
  const { worker, migrator, admin } = await database(t);
  const id = randomUUID();
  await provision(migrator, id, 'UTC');
  const [scope] = await queue(worker);
  const open = (initialized = true) => scoped(worker, scope, client => hydrate(client,id,'UTC',initialized,{workingSet:true}));
  const save = (view: Awaited<ReturnType<typeof open>>) => scoped(worker,scope,detach(view)!);
  const seed = await open(false);
  seed.db.journal.threads[0].turns.push({id:'greeting',role:'user',text:'你好'});
  seed.db.journal.reading.imports.push({id:'book',title:'Test',kind:'Article',sourceUrl:'https://example.org',
    paragraphs:[{id:'p1',text:'第一段'},{id:'p2',text:'第二段'}]});
  seed.db.journal.reading.positions.book = 'p1';
  await save(seed);
  const versions = async () => (await admin.query(`
    select 'turns' as source,xmin::text as version,ctid from journal.turns
    union all select 'documents',xmin::text,ctid from journal.documents order by source`)).rows;
  const before = await versions();
  assert.equal(before.length,2);
  const first = await open(), second = await open();
  first.db.journal.reading.positions.book = 'p2';
  first.db.journalRevision++;
  await save(first);
  second.db.journal.reading.finished.book = true;
  second.db.rows.receipts.push({id:'stale',fingerprint:'stale'});
  await assert.rejects(save(second),/Stale journal write/);
  const {db} = await open();
  assert.equal(db.journal.reading.positions.book,'p2');
  assert.deepEqual(db.journal.reading.finished,{});
  assert.deepEqual(db.rows.receipts,[]);
  assert.deepEqual(await versions(),before);
});

test('restart retires unanswered reminders and fences a late PostgreSQL writer', async t => {
  const { worker, migrator } = await database(t);
  const id = randomUUID();
  await provision(migrator, id, 'UTC');
  const [scope] = await queue(worker);
  const load = (initialized = true) => scoped(worker, scope, client => hydrate(client, id, 'UTC', initialized, { workingSet: true }));
  const save = (workspace: Awaited<ReturnType<typeof load>>) => scoped(worker, scope, detach(workspace)!);
  const initial = await load(false);
  const { db } = initial;
  const journal = openJournal(initial, demo);
  for (const [form, gloss] of Object.entries({ 车票: 'Ticket', 机场: 'Airport', 出口: 'Exit' }))
    upsertTarget(db, { form, gloss, origin: 'noticed', at: new Date().toISOString() });
  await idle(journal);
  journal.close();
  const [shown, ready, writing] = db.rows.curation_preparations;
  assert.equal(writing.status, 'ready');
  shown.status = 'assigned';
  shown.card = JSON.stringify(reminder('shown', shown.decision));
  ready.card = JSON.stringify(reminder('ready', ready.decision));
  const plan = JSON.parse(writing.plan);
  plan.group.introduction = 'reminder';
  writing.plan = JSON.stringify(plan);
  writing.card = null;
  writing.status = 'selected';
  db.practice = reminderDeck(shown.decision);
  db.pending = [reminder('parked')];
  await save(initial);

  const stale = await load();
  const upgraded = await load();
  const resumed = openJournal(upgraded, demo);
  assert.equal(resumed.get().practice.card?.id, catalogue[0].id);
  assert.equal(resumed.get().practice.session?.ready, 0);
  resumed.close();
  await save(upgraded);
  const late = stale.db.rows.curation_preparations.find(row => row.decision === writing.decision)!;
  late.status = 'ready';
  late.card = JSON.stringify(reminder('late'));
  await assert.rejects(save(stale), /Stale journal write/);

  const again = await load();
  const rows = again.db.rows.curation_preparations;
  assert.deepEqual(rows.map(row => row.status), Array(3).fill('invalidated'));
  const before = structuredClone(rows);
  const reopened = openJournal(again, demo);
  assert.equal(reopened.get().practice.card?.id, catalogue[0].id);
  assert.deepEqual(again.db.rows.events, []);
  assert.deepEqual(again.db.pending, []);
  assert.deepEqual(again.db.practice.cards, [catalogue[0]]);
  assert.deepEqual(rows, before);
  reopened.close();
});

for (const run of [comparisonRetry, comparisonTiming, groupedSubjects, historyAndSenses, scheduledMistake, stockAndRecovery]) {
  test('PostgreSQL practice list · ' + run.name, async t => {
    const { worker, migrator } = await database(t);
    const id = randomUUID();
    await provision(migrator, id, 'UTC');
    const [scope] = await queue(worker);
    const load = (initialized: boolean) => scoped(worker, scope, client => hydrate(client, id, 'UTC', initialized, { workingSet: true }));
    let path = await load(false);
    await run({ db: path.db, path }, async () => {
      const save = detach(path);
      if (save) await scoped(worker, scope, save);
      path = await load(true);
      return { db: path.db, path };
    }, t);
  });
}
