import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { Pool } from 'pg';
import { devNotes } from '../../src/server/dev-notes.ts';
import { saveJpeg } from '../../src/storage/attachments.ts';
import { bootstrap, migrate, provision, versions } from '../storage/admin.ts';
import { createConnection } from '../storage/connections.ts';
import { detach, hydrate } from '../storage/records.ts';
import { confirmReports, reports } from '../storage/reports.ts';
import { bind, queue, scoped, transaction } from '../storage/transaction.ts';
import { createJournalDatabase, database } from './database.ts';
import { image } from './fixture.ts';

test('an open worker cannot undo collection or resurrect notes, and uploading the same JPEG protects it again', async t => {
  const { admin, migrator, worker, web } = await database(t);
  const owner = randomUUID();
  await provision(migrator, owner, 'UTC', { operator: true });
  const [scope] = await queue(worker);
  const open = (initialized = true) => scoped(worker, scope,
    db => hydrate(db, owner, 'UTC', initialized, { workingSet: true }));
  const save = (workspace: Awaited<ReturnType<typeof open>>) => scoped(worker, scope, detach(workspace)!);
  const current = await open(false);
  const upload = () => saveJpeg({ db: current.db, kind: 'developer' }, image(4));
  const photo = upload();
  const note = (clientId: string, attachmentId?: string) => ({ clientId, attachmentId, text: clientId, context: {} });
  const editor = devNotes(current.db);
  editor.save(note('expired'));
  editor.save(note('confirmed'));
  editor.save(note('duplicate-image', photo));
  editor.save(note('pending'));
  await save(current);
  await admin.query("update journal.images set uploaded_at=now()-interval '31 days'");
  await admin.query("update journal.dev_notes set collected_at=now()-interval '31 days' where id in (1,3)");
  const { rows: [confirmed] } = await admin.query('select report_id from journal.dev_notes where id=2');
  await transaction(web, async db => {
    await bind(db, owner);
    await confirmReports(db, [confirmed.report_id]);
  });
  assert.equal(upload(), photo);
  await save(current);
  await web.query('select journal.expire_reports()');
  // A replay changes a stale in-memory row. The next worker save also
  // includes a genuinely new note referring to the duplicate upload.
  editor.save(note('expired', photo));
  editor.save(note('confirmed', photo));
  assert.equal(editor.save(note('new', photo)).id, 5);
  await save(current);
  await admin.query("update journal.images set uploaded_at=now()-interval '2 days'");
  await web.query('select journal.expire_reports()');
  const next = await open();
  assert.equal(devNotes(next.db).save(note('after-gap')).id, 6);
  await save(next);
  const reopened = await open();
  assert.deepEqual(devNotes(reopened.db).after(0).notes.map(n => n.id), [2, 4, 5, 6]);
  assert.deepEqual((await admin.query('select id from journal.dev_notes where collected_at is not null')).rows, [{ id: '2' }]);
  assert.deepEqual((await admin.query('select bytes from journal.images')).rows, [{ bytes: image(4) }]);
});

test('restores on either side of migration replay the same reports and keep existing connections', async t => {
  // Build the actual old schema in its own disposable cluster. Restore
  // each backup to a fresh database there so the roles already exist.
  const host = execFileSync('bash', ['-ec', 'source hosted/test/cluster.sh; new_cluster_directory'], { encoding: 'utf8' }).trim();
  execFileSync('bash', ['-ec', 'source hosted/test/cluster.sh; start_cluster "$1" "$1/log"', 'test', host]);
  const admin = await createJournalDatabase(host);
  const pools = [admin];
  t.after(async () => {
    await Promise.all(pools.map(p => p.end()));
    execFileSync('pg_ctl', ['-D', join(host, 'db'), '-m', 'immediate', '-w', 'stop']);
    rmSync(host, { recursive: true, force: true });
  });
  await bootstrap(admin);
  const apply = (pending: string[]) => transaction(admin, async db => {
    await db.query('set local role journal_owner');
    for (const version of pending) {
      await db.query(readFileSync('hosted/storage/migrations/' + version + '.sql', 'utf8'));
      await db.query('insert into control.migrations(version) values ($1)', [version]);
    }
  });
  await apply(['001_journal', '002_domain', '003_language', '004_content', '005_connections']);
  const owner = randomUUID();
  const issuer = 'https://clerk.fixture.invalid';
  await provision(admin, owner, 'UTC', { operator: true, account: { issuer, subject: 'user_Operator' } });
  await provision(admin, randomUUID(), 'Asia/Tokyo', { account: { issuer, subject: 'user_Learner' } });
  const bindings = async (db: Pool) => (await db.query(`select learner_id,subject,generation,operator,time_zone
    from control.learners join journal.settings using(learner_id) where issuer=$1 and enabled order by subject`, [issuer])).rows;
  const accounts = await bindings(admin);
  for (const operation of ['save_learning_moment', 'import_article'] as const)
    await createConnection(admin, owner, operation);
  const connections = async (db: Pool) => (await db.query('select * from control.connections order by id')).rows;
  const before = await connections(admin);
  await admin.query("insert into journal.images values ($1,'developer',encode(sha256($2),'hex'),$2)", [owner,image(8)]);
  const insert = (db: Pool, n: number) => db.query(`insert into journal.dev_notes
    (learner_id,sequence,id,text,created_at,context,attachment_id)
    select learner_id,0,$1,'Observation','2026-01-01T00:00:00Z','{}',id from journal.images`, [n]);
  await insert(admin, 1);
  const args = ['-h', host, '-U', 'postgres'];
  const dump = () => execFileSync('pg_dump', [...args, '-Fc', 'journal']);
  const restore = async (name: string, input: Buffer) => {
    execFileSync('createdb', [...args, name]);
    execFileSync('pg_restore', [...args, '-e', '-d', name], { input });
    const db = new Pool({ host, user: 'postgres', database: name });
    pools.push(db);
    await migrate(db);
    assert.deepEqual(await connections(db), before);
    assert.deepEqual(await bindings(db), accounts);
    assert.deepEqual((await db.query('select journal.schema_versions() as versions')).rows[0].versions, versions);
    return db;
  };
  const read = (pool: Pool) => transaction(pool, async db => {
    await bind(db, owner);
    return JSON.parse(await reports(db, owner)).entries;
  });
  const old = dump();
  await apply(['006_dev_reports']);
  const beforeAccess = dump();
  await migrate(admin);
  const [legacy] = await read(admin);
  assert.equal(legacy.attachments.length, 1);
  assert.deepEqual(await read(await restore('before_access', beforeAccess)), [legacy]);
  await insert(admin, 2);
  const migrated = dump();
  const page = await read(admin);
  await admin.query('update journal.dev_notes set collected_at=now()');
  assert.deepEqual(await read(admin), []);
  assert.deepEqual(await read(await restore('migrated', migrated)), page);
  const earlier = await restore('earlier', old);
  assert.deepEqual(await read(earlier), [legacy]);
  await insert(earlier, 2);
  assert.notEqual((await read(earlier))[1].id, page[1].id);
});
