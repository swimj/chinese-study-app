import { channel } from 'node:diagnostics_channel';
import { setTimeout as delay } from 'node:timers/promises';
import { fakeProvider, provider, settings as providerSettings, syntheticKey } from './fake-provider.ts';
import assert from 'node:assert/strict';
import { fork, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { after, before, test } from 'node:test';
import { prepare, RequestConflict, type Interpretation } from '../capture.ts';
import { bootstrap, migrate, provision, setEnabled, usageTotals } from '../storage/admin.ts';
import { history, save, reopen } from '../storage/captures.ts';
import { checkSession, signOut } from '../storage/sessions.ts';
import { claim, finish, loadInput } from '../storage/jobs.ts';
import { bind, transaction, AccessDenied, queue, scoped, verifiedRequest, type RequestScope } from '../storage/transaction.ts';
import { loadConversation, loadReflection, loadTutorContext, recentTutorMessages } from '../storage/conversations.ts';
import { documentsFor, readingSummary, recentReadingSources, readingSource } from '../../reading.ts';
import { library, openReading, savePosition } from '../storage/readings.ts';
import { conversationContext } from '../../conversation-context.ts';
import * as chat from '../storage/replies.ts';
import type { ReplyInput } from '../storage/reply-worker.ts';
import { runWorker, stub, workOnce, replyStub } from '../worker.ts';
import { settings } from '../import/records.ts';
import { hostedId } from '../import/area.ts';
import { destinationTables, runImport } from '../import/run.ts';
import { readSource } from '../source/reader.ts';
import { sealedJournal } from './sealed.ts';
import { integrity } from '../recovery/integrity.ts';
import { releases } from './releases.ts';
import { connect, example, image, storageDatabase } from './fixture.ts';

const importer = connect('journal_importer', 1);
const admin = connect('postgres');
const migrator = connect('journal_migrator');
const web = connect('journal_web');
const single = connect('journal_web', 1);
const worker = connect('journal_worker');

before(async () => {
  assert.match((await admin.query('show server_version')).rows[0].server_version, /^17\./);
  await bootstrap(admin);
  const setup = connect('journal_migrator');
  try {
    await migrate(setup);
    await migrate(setup);
  } finally { await setup.end(); }
  assert.deepEqual(await transaction(admin, integrity), []);
  // Copy the pristine schema before provisioning any learners. The roles
  // are cluster-wide. The second database also exercises the actual CLI.
  await admin.query('create database journal template ' + storageDatabase);
  // CREATE DATABASE copies the schema but leaves database grants at defaults.
  await admin.query('revoke create, temporary on database journal from public');
});
after(async () => {
  await Promise.all([admin, migrator, web, single, worker, importer].map(pool => pool.end()));
});

async function learner() {
  return verifiedRequest(await provision(migrator, randomUUID(), 'Asia/Shanghai'));
}

async function workerFor(scope: RequestScope) {
  const found = (await queue(worker)).find(item => item.learnerId === scope.learnerId);
  assert.ok(found);
  return found;
}

const conversationTables = ['threads','active_thread','reflections','takeaways','tutor_messages','turns'];
const boardTables = ['board_groups','hidden_items','intake_pieces','media','media_decisions','media_work','word_intakes'];
const readingTables = ['readings','reading_paragraphs','reading_progress','reading_imports'];
const importedTables = [...boardTables, ...conversationTables, ...readingTables];
const tables = [...importedTables, 'action_encounters', 'actions', 'attachments', 'encounters', 'growth', 'import_ids', 'imports', 'interpretations',
  'jobs', 'lookups', 'originals', 'pieces', 'receipts', 'settings', 'trace','reply_usage', 'wrong_flags'].sort();

test('restore checks reject excess grants, unclassified data and drifted receipts', async () => {
  const scope = await learner();
  const { pieceId } = await save(web,scope,example(81).capture);
  const owner = await workerFor(scope);
  assert.ok(await workOnce(worker,owner));
  const { threadId } = await chat.startQuick(web,scope,randomUUID());
  assert.ok(await chat.sendQuick(web,scope,threadId,{ requestId:randomUUID(),revision:0,text:'Question' }));
  assert.ok(await chat.askTutor(web,scope,pieceId,{ requestId:randomUUID(),revision:0,text:'Follow-up' }));
  assert.deepEqual(await transaction(admin,integrity), [{ kind:'reply',count:2 }]);
  assert.ok(await workOnce(worker,owner, stub, replyStub));
  assert.ok(await workOnce(worker,owner, stub, replyStub));
  assert.deepEqual(await transaction(admin, integrity), []);
  for (const [statement, reason] of [
    ['alter role journal_web bypassrls', /Unsafe Journal/],
    ['grant update on control.restore to journal_dump', /schema or grants/],
    ['revoke select on journal.reading_paragraphs from journal_dump', /schema or grants/],
    ['grant update on journal.reading_progress to journal_dump', /schema or grants/],
    ['grant update on control.restore to journal_web', /schema or grants/],
    ['grant update (held) on journal.jobs to journal_worker', /schema or grants/],
    ['create table public.unclassified (x int)', /Unexpected relation/],
    ["update journal.originals set note='altered'", /fingerprint/],
    ["update journal.attachments set bytes=bytes || decode('00','hex')", /fingerprint/],
    ["update journal.turns set body='altered' where role='user'", /reply link or fingerprint/],
    ["delete from journal.tutor_messages where role='assistant'", /reply link or fingerprint/],
    [`insert into journal.reply_usage(learner_id,job_id,attempt,model)
      select learner_id,job_id,1,'fixture' from journal.jobs where kind='interpret'`, /reply usage reservation/],
    [`insert into journal.reply_usage(learner_id,job_id,attempt,model)
      select learner_id,job_id,attempts+1,'fixture' from journal.jobs where kind='reply'`, /reply usage reservation/],
    ['delete from journal.interpretations', /publication receipt/],
    ["delete from journal.trace where event='published'", /publication receipt/],
  ] as const) {
    await assert.rejects(transaction(admin, async db => {
      await db.query(statement);
      await integrity(db);
    }), reason);
  }
});

test('all learner relations have forced RLS, a primary key and learner-first indexes and references', async () => {
  const { rows } = await admin.query(`
    select n.nspname || '.' || c.relname as name,
      c.relrowsecurity and c.relforcerowsecurity as forced,
      exists (select from pg_index where indrelid = c.oid and indisprimary) as pk,
      not exists (select from pg_index where indrelid = c.oid and indkey[0] <> a.attnum
          and indexrelid <> 'control.unique_identity'::regclass) as indexes,
      not exists (
        select from pg_constraint f
        where f.conrelid = c.oid and f.contype = 'f' and
          (f.conkey[1] <> a.attnum or f.confkey[1] <>
            (select attnum from pg_attribute where attrelid = f.confrelid and attname = 'learner_id'))
      ) as refs
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
    left join pg_attribute a on a.attrelid = c.oid and a.attname = 'learner_id'
    where n.nspname in ('control','journal','public') and c.relkind in ('r','v','m','p','f')
      and c.oid <> 'control.migrations'::regclass and a.attnum is not null`);
  assert.deepEqual(rows.map(row => row.name).sort(), ['control.learners', 'control.signed_out', ...tables.map(t => 'journal.' + t)]);
  for (const row of rows) assert.ok(row.forced && row.pk && row.indexes && row.refs, row.name);
  const inventory = await admin.query(`
    select relname from pg_class where relnamespace = 'journal'::regnamespace and relkind in ('r','v','m','p','f')`);
  assert.deepEqual(inventory.rows.map(row => row.relname).sort(), tables);
  assert.deepEqual([...destinationTables].sort(), tables);
});

test('runtime roles cannot administer, assume the owner, see control data or change schema', async () => {
  for (const pool of [web, worker]) {
    const { rows } = await pool.query(`
      select rolsuper or rolbypassrls or rolcreaterole or rolcreatedb or rolreplication or
        has_database_privilege(current_database(), 'CREATE,TEMP') or
        has_schema_privilege('journal','CREATE') or has_schema_privilege('public','CREATE') or
        exists (select from pg_auth_members where member = r.oid) or
        exists (select from pg_class where relowner = r.oid) as elevated
      from pg_roles r where rolname = current_user`);
    assert.equal(rows[0].elevated, false);
    await assert.rejects(pool.query('set row_security=off; select * from journal.originals'), { code: '42501' });
    for (const query of ['select * from control.activations', 'select * from control.worker_health',
      'update control.restore set opened_timeline=null', 'update control.learners set reviewed=true',
      'update journal.jobs set held=false',
      'select * from control.signed_out', 'select * from control.learners', 'set role journal_owner',
      ...boardTables.filter(table => table !== 'intake_pieces' || pool === worker).map(table => 'select * from journal.' + table),
      'select * from journal.reflections', 'select * from journal.takeaways',
      'select pictures from journal.settings', 'set role journal_importer', 'select journal.lock_import()', 'select * from journal.imports',
      'select * from journal.import_ids',
      'create role unexpected', 'create schema unexpected', 'set role journal_migrator',
      pool === web ? 'set role journal_worker' : 'set role journal_web',
      'truncate journal.jobs', 'alter table journal.pieces disable row level security']) {
      await assert.rejects(pool.query(query), { code: '42501' });
    }
  }
  for (const table of [...boardTables, 'reflections', 'takeaways']) {
    await assert.rejects(worker.query('select learner_id from journal.' + table), { code: '42501' });
  }
  for (const table of importedTables) {
    for (const pool of [web, worker]) {
      await assert.rejects(pool.query('delete from journal.' + table), { code: '42501' });
      await assert.rejects(pool.query('insert into journal.' + table + ' default values'), { code: '42501' });
    }
  }
  await assert.rejects(web.query('select journal.worker_polled()'), { code: '42501' });
  await assert.rejects(web.query('select * from journal.work_queue()'), { code: '42501' });
  await assert.rejects(web.query('select lease_token from journal.jobs'), { code: '42501' });
  await assert.rejects(web.query('select learner_id from journal.reply_usage'), { code: '42501' });
  await assert.rejects(web.query('select * from journal.trace'), { code: '42501' });
  await assert.rejects(worker.query('delete from journal.originals'), { code: '42501' });
});

test('concurrent learners, shared request and note, distinct then identical screenshots, reopen and publish', async () => {
  const scopes = await Promise.all([learner(), learner()]);
  for (const markers of [[1, 2], [3, 3]]) {
    const samples = markers.map(example);
    const receipts = await Promise.all(scopes.map((scope, i) =>
      save(web, scope, { ...samples[i].capture, requestId: 'same-' + markers[0] })));
    assert.notEqual(receipts[0].jobId, receipts[1].jobId);
    const reader = connect('journal_web', 1);
    const ids = new Set<string>();
    try {
      for (const [i, scope] of scopes.entries()) {
        const { pieceId } = receipts[i];
        assert.equal(await reopen(reader, scope, receipts[1-i].pieceId), null);
        const opened = await reopen(reader, scope, pieceId);
        assert.ok(opened);
        assert.ok(opened.attachmentId);
        ids.add(opened.attachmentId);
        assert.equal(opened.result, null);
        assert.deepEqual(opened.jpeg, samples[i].source.screenshot);
        const mapped = await scoped(reader, scope, (client, owner) => client.query(`
          select note, encode(digest,'hex') as digest, size_bytes as size, media_type as media
          from journal.originals join journal.attachments using (learner_id, attachment_id)
          where learner_id = $1 and attachment_id = $2`, [owner, opened.attachmentId]));
        assert.deepEqual(mapped.rows, [samples[i].expected]);
      }
    } finally { await reader.end(); }
    assert.equal(ids.size, 2);

    for (const scope of scopes) {
      const history = await scoped(web, scope, (client, owner) => client.query(`
        select recorded_order::int as position from journal.actions
        where learner_id = $1 order by recorded_order`, [owner]));
      assert.deepEqual(history.rows.map(row => row.position), markers[0] === 1 ? [1] : [1, 2]);
    }
    const stop = new AbortController();
    const running = runWorker(worker, stop.signal);
    try {
      for (const [i, scope] of scopes.entries()) {
        const { pieceId } = receipts[i];
        let opened;
        for (let poll = 0; poll < 100; poll++) {
          opened = await reopen(web, scope, pieceId);
          if (opened?.result) break;
          await new Promise(resolve => setTimeout(resolve, 20));
        }
        assert.equal(opened?.author, 'journal-stub/v1');
        assert.deepEqual(JSON.parse(opened.result!), {
          note: samples[i].source.text, imageSha256: samples[i].expected.digest,
        });
      }
    } finally { stop.abort(); await running; }
  }
});

test('one backend alternates after commit, rollback and query cancellation. Foreign writes fail', async () => {
  const a = await learner(), b = await learner();
  const [one, two] = await Promise.all([save(web, a, example(1).capture), save(web, b, example(2).capture)]);
  const pid = async () => (await single.query('select pg_backend_pid() as pid')).rows[0].pid;
  // Even a serialized copy of a valid scope is untrusted request data.
  await assert.rejects(save(single, JSON.parse(JSON.stringify(a)), example(1).capture), AccessDenied);
  const backend = await pid();
  const all = 'select piece_id from journal.pieces';
  async function check(scope: RequestScope, id: string) {
    assert.deepEqual((await single.query(all)).rows, []);
    assert.deepEqual((await scoped(single, scope, client => client.query(all))).rows, [{ piece_id: id }]);
    assert.equal(await pid(), backend);
  }
  await check(a, one.pieceId);
  await assert.rejects(scoped(single, b, client => client.query('select 1/0')), { code: '22012' });
  await check(a, one.pieceId);
  await assert.rejects(scoped(single, a, async client => {
    await client.query("set local statement_timeout = '25ms'");
    await client.query('select pg_sleep(2)');
  }), { code: '57014' });
  await check(b, two.pieceId);
  await assert.rejects(scoped(single, a, client => client.query(
    "insert into journal.actions(learner_id, action_id, kind, recorded_order) values ($1,gen_random_uuid(),'capture',42)",
    [b.learnerId])), { code: '42501' });
  await assert.rejects(scoped(single, a, client => client.query(
    'insert into journal.action_encounters values ($1,$2,$3)', [a.learnerId, one.actionId, two.encounterId])),
    { code: '23503' });
  const workerA = await workerFor(a);
  const changed = await scoped(worker, workerA, client => client.query(
    "update journal.jobs set status = 'failed' where job_id = $1", [two.jobId]));
  assert.equal(changed.rowCount, 0);
  await assert.rejects(scoped(worker, workerA, client => client.query(
    'update journal.jobs set learner_id = $1', [b.learnerId])), { code: '42501' });
  await check(a, one.pieceId);
});

test('late save failure rolls back every row. Concurrent replay has one effect and changed content conflicts', async () => {
  const a = await learner();
  const { capture } = example(5);
  const counts = async () => {
    const result: Record<string, number> = {};
    for (const name of tables) {
      const { rows } = await admin.query('select count(*)::int as n from journal.' + name + ' where learner_id=$1',
        [a.learnerId]);
      result[name] = rows[0].n;
    }
    return result;
  };
  const before = await counts();
  await admin.query('revoke insert (learner_id, job_id, action_id, encounter_id, generation) on journal.jobs from journal_web');
  try { await assert.rejects(save(web, a, capture), { code: '42501' }); }
  finally { await admin.query('grant insert (learner_id, job_id, action_id, encounter_id, generation) on journal.jobs to journal_web'); }
  assert.deepEqual(await counts(), before);
  const first = await Promise.all([save(web, a, capture), save(web, a, capture)]);
  assert.deepEqual(first[0], first[1]);
  assert.deepEqual(await save(web, a, capture), first[0]);
  await assert.rejects(save(web, a, { ...capture, jpeg: image(6) }), RequestConflict);
  await assert.rejects(save(web, a, { ...capture, note: 'different' }), RequestConflict);
  const saved = await counts();
  for (const name of tables) assert.equal(saved[name], [...importedTables,'import_ids','imports','interpretations','trace','reply_usage','growth','lookups','wrong_flags'].includes(name) ? 0 : 1, name);
});

test('strict body, existing JPEG structure and size checks plus bounds on both dimensions', () => {
  const { capture } = example(5);
  assert.throws(() => prepare({ ...capture, ...{ learnerId: randomUUID() } }));
  for (const jpeg of [Buffer.alloc(1048577), capture.jpeg.subarray(0, -1)]) {
    assert.throws(() => prepare({ ...capture, jpeg }));
  }
  for (const offset of [5, 7]) {
    const jpeg = image(1);
    jpeg.writeUInt16BE(8193, jpeg.indexOf(Buffer.from([255,192])) + offset);
    assert.throws(() => prepare({ ...capture, jpeg }), { status: 413 });
  }
});

async function expire(scope: RequestScope) {
  const { rowCount } = await admin.query(`
    update journal.jobs set lease_until = clock_timestamp() - interval '1 second'
    where learner_id = $1 and status = 'running'`, [scope.learnerId]);
  assert.equal(rowCount, 1);
}

async function state(scope: RequestScope) {
  const { rows } = await admin.query(`
    select status, attempts, lease_token is null as released,
      (select count(*)::int from journal.interpretations i where i.learner_id = j.learner_id and i.job_id = j.job_id) as effects,
      (select count(*)::int from journal.trace t where t.learner_id = j.learner_id and t.job_id = j.job_id and event = 'published') as published
    from journal.jobs j where learner_id = $1 order by available_at`, [scope.learnerId]);
  return rows;
}

const done = (attempts: number) => ({ status: 'done', attempts, released: true, effects: 1, published: 1 });

async function killAt(scope: RequestScope, phase: string, port?: number) {
  const child = fork(new URL('crash-worker.ts', import.meta.url), [scope.learnerId, phase, port?.toString() ?? '']);
  const exit = once(child, 'exit');
  try {
    const message = await Promise.race([once(child, 'message'), exit]);
    assert.equal(message[0], phase);
  } finally {
    child.kill('SIGKILL');
    assert.equal((await exit)[1], 'SIGKILL');
  }
}

for (const phase of ['claimed', 'replied', 'committed']) {
  test('SIGKILL after ' + phase + ' leaves one effect after restart', { timeout: 15000 }, async () => {
    const scope = await learner();
    await save(web, scope, example(5).capture);
    await killAt(scope, phase);
    if (phase !== 'committed') await expire(scope);
    const next = await workerFor(scope);
    assert.equal(await workOnce(worker, next), phase !== 'committed');
    assert.equal(await workOnce(worker, next), false);
    assert.deepEqual(await state(scope), [done(phase === 'committed' ? 1 : 2)]);
  });
}

test('two workers race to reclaim an expired lease. Late success and failure cannot replace the winner', async () => {
  const scope = await learner();
  await save(web, scope, example(1).capture);
  const owner = await workerFor(scope);
  const old = await claim(worker, owner);
  assert.ok(old);
  const input = await loadInput(worker, old);
  assert.ok(input);
  await expire(scope);
  const reply = await stub(input);
  assert.equal(await finish(worker, old, input.fingerprint, reply), false);
  const claims = await Promise.all([claim(worker, owner), claim(worker, owner)]);
  const [winner] = claims.filter(job => job !== null);
  assert.equal(claims.filter(Boolean).length, 1);
  assert.notEqual(winner.token, old.token);
  assert.equal(await loadInput(worker, old), null);
  assert.equal(await finish(worker, old, input.fingerprint, null), false);
  assert.equal(await finish(worker, old, input.fingerprint, reply), false);
  assert.equal(await finish(worker, winner, Buffer.alloc(32), reply), false);
  assert.equal(await finish(worker, winner, input.fingerprint, reply), true);
  assert.equal(await finish(worker, winner, input.fingerprint, reply), false);
  assert.deepEqual(await state(scope), [done(2)]);
});

test('a disabled learner loses queued work, held replies and old access even across re-enable', async () => {
  const a = await learner(), b = await learner();
  const { capture } = example(1);
  await save(web, a, capture);
  await save(web, a, { ...capture, requestId: 'queued' });
  const owner = await workerFor(a);
  const held = await claim(worker, owner);
  assert.ok(held);
  const input = await loadInput(worker, held);
  assert.ok(input);
  await setEnabled(migrator, a.learnerId, false);
  await assert.rejects(save(web, a, capture), AccessDenied);
  await assert.rejects(save(web, a, { ...capture, requestId: 'new' }), AccessDenied);
  assert.ok(!(await queue(worker)).some(row => row.learnerId === a.learnerId));
  await save(web, b, capture);
  assert.ok(await workOnce(worker, await workerFor(b)));
  const fresh = verifiedRequest(await setEnabled(migrator, a.learnerId, true));
  await assert.rejects(save(web, a, capture), AccessDenied);
  assert.equal(await finish(worker, held, input.fingerprint, await stub(input)), false);
  assert.equal(await workOnce(worker, await workerFor(fresh)), false);
  const cancelled = await state(a);
  assert.equal(cancelled.length, 2);
  for (const job of cancelled) {
    assert.equal(job.status, 'cancelled');
    assert.ok(job.released && !job.effects);
  }
  await save(web, fresh, { ...capture, requestId: 'new' });
  assert.ok(await workOnce(worker, await workerFor(fresh)));
});

test('dispatch releases the transaction and rejects a reply after an access change', async () => {
  const scope = await learner();
  const { capture } = example(7);
  const receipt = await save(web, scope, capture);
  let replay;
  const result = await workOnce(worker, await workerFor(scope), async input => {
    // This round trip must be possible before the worker returns its reply.
    await setEnabled(migrator, scope.learnerId, false);
    const fresh = verifiedRequest(await setEnabled(migrator, scope.learnerId, true));
    replay = await save(web, fresh, capture);
    return stub(input);
  });
  assert.deepEqual(replay, receipt);
  assert.equal(result, false);
  assert.deepEqual(await state(scope), [
    { status: 'cancelled', attempts: 1, released: true, effects: 0, published: 0 },
  ]);
});

test('failed dispatch backs off and stops after three tries, even on a final crash', async () => {
  for (const crash of [false, true]) {
    const scope = await learner();
    await save(web, scope, example(1).capture);
    const owner = await workerFor(scope);
    for (let i = 1; i <= 3; i++) {
      if (i === 3 && crash) {
        assert.ok(await claim(worker, owner));
        await expire(scope);
      } else {
        assert.ok(await workOnce(worker, owner, async () => { throw new Error('synthetic failure'); }));
        assert.equal(await claim(worker, owner), null);
        await admin.query(`
          update journal.jobs set available_at = now() where learner_id = $1 and status = 'queued'`,
          [scope.learnerId]);
      }
    }
    assert.equal(await claim(worker, owner), null);
    assert.deepEqual(await state(scope), [{ status: 'failed', attempts: 3, released: true, effects: 0, published: 0 }]);
  }
});

test('a note alone has no attachment and uses the same one-result and retry rules', async () => {
  const scope = await learner();
  const input = { note: '  怎么说？\n', requestId: 'text', jpeg: null };
  const first = await save(web, scope, input);
  assert.deepEqual(await save(web, scope, input), first);
  await assert.rejects(save(web, scope, { ...input, jpeg: image(8) }), RequestConflict);
  assert.ok(await workOnce(worker, await workerFor(scope)));
  const [entry] = await history(web, scope);
  assert.equal(entry.pieceId, first.pieceId);
  assert.equal(entry.preview, input.note);
  const opened = await reopen(web, scope, first.pieceId);
  assert.equal(opened?.attachmentId, null);
  assert.equal(opened.jpeg, null);
  assert.equal(opened.status, 'done');
  assert.deepEqual(JSON.parse(opened.result!), { note: input.note, imageSha256: null });
  assert.equal(await workOnce(worker, await workerFor(scope)), false);
});

test('sign-out after admission blocks delivery and new work but leaves accepted work intact', async () => {
  const scope = await learner();
  const sid = 'sess_accepted';
  await checkSession(web, scope, sid);
  await signOut(web, scope, sid);
  const receipt = await save(web, scope, example(42).capture);
  await assert.rejects(checkSession(web, scope, sid), AccessDenied);
  await checkSession(web, scope, 'sess_returned');
  assert.ok(await workOnce(worker, await workerFor(scope)));
  assert.equal((await reopen(web, scope, receipt.pieceId))?.status, 'done');
  assert.equal(await workOnce(worker, await workerFor(scope)), false);
});

test('a publication error and a stuck interpretation cannot strand the next learner',
  { timeout: 15000 }, async () => {
    const scopes = await Promise.all([learner(), learner(), learner()]);
    const [broken, stuck, healthy] = scopes.sort((a, b) => a.learnerId.localeCompare(b.learnerId));
    for (const [scope, note] of [[broken, 'broken'], [stuck, 'stuck'], [healthy, 'healthy']] as const) {
      await save(web, scope, { requestId: 'resilience', note, jpeg: null });
    }
    const stop = new AbortController();
    let release!: (reply: Interpretation) => void;
    const delayed = new Promise<Interpretation>(resolve => { release = resolve; });
    let cancelled = false;
    const seen: string[] = [];
    const running = runWorker(worker, stop.signal, async (input, signal) => {
      if (['broken', 'stuck', 'healthy'].includes(input.note)) seen.push(input.note);
      // PostgreSQL rejects the result during publication, outside the call.
      if (input.note === 'broken') return { author: 'test', result: '\0' };
      if (input.note === 'stuck') {
        signal.addEventListener('abort', () => { cancelled = true; });
        return delayed;
      }
      if (input.note === 'healthy') stop.abort();
      return stub(input);
    });
    try {
      await running;
      assert.deepEqual(seen.sort(), ['broken', 'healthy', 'stuck']);
      assert.ok(cancelled);
      assert.deepEqual(await state(healthy), [done(1)]);
      assert.equal((await state(broken))[0].status, 'running');
      assert.equal((await state(stuck))[0].status, 'queued');
      await expire(broken);
      await admin.query('update journal.jobs set available_at = now() where learner_id = $1', [stuck.learnerId]);
      for (const scope of [broken, stuck]) assert.ok(await workOnce(worker, await workerFor(scope)));
      release({ author: 'late', result: 'obsolete' });
      await new Promise(resolve => setImmediate(resolve));
      for (const scope of [broken, stuck]) assert.deepEqual(await state(scope), [done(2)]);
    } finally {
      stop.abort();
      release({ author: 'late', result: 'obsolete' });
    }
  });

test('independent ownership probes detect a removed application filter and a removed policy', async () => {
  const a = await learner(), b = await learner();
  const one = await save(web, a, example(1).capture);
  const two = await save(web, b, example(2).capture);
  // Bypass RLS only on this disposable cluster's admin connection so the
  // actual repository query has to enforce ownership on its own.
  const app = async (read: typeof reopen) => {
    assert.ok(await read(admin, a, one.pieceId));
    assert.equal(await read(admin, a, two.pieceId), null, 'application exposed a foreign original');
  };
  await app(reopen);
  const { registerHooks } = await import('node:module');
  const url = new URL('../storage/captures.ts?mutant', import.meta.url).href;
  const hooks = registerHooks({
    load(specifier, context, next) {
      const loaded = next(specifier, context);
      if (specifier !== url) return loaded;
      const source = String(loaded.source).replace('p.learner_id = $1 and p.piece_id', '$1::uuid is not null and p.piece_id');
      return { ...loaded, source };
    },
  });
  try {
    await assert.rejects(app((await import(url)).reopen), /application exposed a foreign original/);
  } finally { hooks.deregister(); }

  const policy = async () => {
    const { rows } = await scoped(single, a, client => client.query('select piece_id from journal.pieces'));
    assert.deepEqual(rows, [{ piece_id: one.pieceId }], 'policy must return exactly the owner');
  };
  await policy();
  // A missing permissive policy denies even the owner. Check the positive
  // control too, then simulate a fail-open replacement.
  await admin.query('drop policy bound_learner on journal.pieces');
  try {
    await assert.rejects(policy(), /policy must return exactly the owner/);
    await admin.query('create policy open_access on journal.pieces using (true)');
    await assert.rejects(policy(), /policy must return exactly the owner/);
  } finally {
    await admin.query(`drop policy if exists open_access on journal.pieces;
      create policy bound_learner on journal.pieces
      using (learner_id = nullif(current_setting('journal.learner_id', true), '')::uuid)
      with check (learner_id = nullif(current_setting('journal.learner_id', true), '')::uuid)`);
  }
  await policy();
});

test('lookup, flag and learned records remain bound on a reused connection, including nested references', async () => {
  const [a,b] = await Promise.all([learner(), learner()]);
  const { lookup, wrong, history: decisions } = await import('../storage/lookups.ts');
  const { readerExample } = await import('./fixture.ts');
  const samples = [readerExample('A'), readerExample('B')];
  const unexpected = (): never => { throw new Error('Unexpected release call'); };
  const release: import('../../reader-language-release.ts').LanguageRelease = {
    identity: { id: 'fixture', digest: '0'.repeat(64) }, close() {},
    generated: {
      dictionary: { byForm: new Map(), hasForm: word => word === '行', maxLength: 1 },
      sensesFor: () => samples.map(({ decision: { result: { answer } } }) => ({
        wordId: answer.pinyin, senseId: answer.pinyin, label: answer.gloss, pinyin: answer.pinyin,
      })),
      lexDigest: '', wordCount: 2, senseCount: 2, senseById: unexpected,
      readingsForSenses: unexpected, resolveHistorical: unexpected, search: unexpected,
    },
  };
  const requestId = randomUUID();
  const records = await Promise.all([a,b].map(async (scope, i) => {
    const { text, ...focus } = samples[i].decision.input;
    const { pieceId } = await save(single, scope, { note: text, requestId, jpeg: null });
    const row = await lookup(single, scope, release, pieceId, { ...focus, requestId });
    assert.ok(row);
    assert.equal(row.pinyin, samples[i].decision.result.answer.pinyin);
    const owner = await workerFor(scope);
    assert.ok(await workOnce(worker, owner));
    assert.ok(await workOnce(worker, owner));
    return { row, pieceId };
  }));
  const [one,two] = records;
  assert.equal(await wrong(single, a, one.pieceId, two.row.lookupId, requestId), null);
  await assert.rejects(scoped(single, a, client => client.query(
    'insert into journal.wrong_flags values ($1,$2,gen_random_uuid(),gen_random_uuid())',
    [a.learnerId, two.row.lookupId])), { code: '23503' });
  await assert.rejects(scoped(single, a, client => client.query(
    'insert into journal.wrong_flags values ($1,$2,gen_random_uuid(),gen_random_uuid())',
    [b.learnerId, two.row.lookupId])), { code: '42501' });
  const flag = await wrong(single, a, one.pieceId, one.row.lookupId, requestId);
  assert.ok(flag?.flagId);
  for (const [scope, { row, pieceId }] of [[b,two], [a,one], [b,two]] as const) {
    for (const table of ['lookups', 'growth', 'wrong_flags']) {
      const sql = 'select lookup_id from journal.' + table;
      assert.deepEqual((await single.query(sql)).rows, []);
      const visible = await scoped(single, scope, client => client.query(sql));
      assert.deepEqual(visible.rows, scope === b && table === 'wrong_flags' ? [] : [{ lookup_id: row.lookupId }]);
    }
    assert.deepEqual(await decisions(single, scope, pieceId), [scope === a ? flag : row]);
  }
  const { text, ...focus } = samples[0].decision.input;
  const next = await lookup(single, a, release, one.pieceId, { ...focus, requestId: randomUUID() });
  assert.equal(next?.learned, false, 'late flag retires the published sense');
});

async function snapshot(owner: string) {
  return Promise.all(tables.map(async table => (await admin.query(
    `select xmin::text, * from journal.${table} where learner_id=$1 order by ctid`, [owner])).rows));
}

test('a missing legacy picture setting has the local default, invalid values fail', () => {
  assert.equal(settings.parse({}).pictures, 'normal');
  assert.throws(() => settings.parse({ pictures: 'unknown' }));
});

test('offline saved pieces, board and conversation rehearsal, two databases, no partial writes or replay writes', async t => {
  const f = await sealedJournal(), other = await sealedJournal(), wrong = await sealedJournal('seed');
  t.after(() => { f.cleanup(); other.cleanup(); wrong.cleanup(); });
  const source = readSource(f.copy, f.manifest);
  const a = await learner(), b = await learner();
  const owner = a.learnerId;
  const options = { copy: f.copy, manifest: f.manifest, mode: 'load' as const, learner: owner, confirm: owner };
  const load = () => runImport(importer, options);
  const compare = () => runImport(importer, { ...options, mode: 'compare' });
  await assert.rejects(load, /disabled learner/);
  await assert.rejects(transaction(importer, async db => {
    await bind(db, owner);
    await db.query("update journal.settings set time_zone='UTC'");
  }), /disabled learner/);
  for (const sql of ['set role journal_owner','select * from control.learners','select lease_token from journal.jobs',
    'delete from journal.imports','update journal.pieces set hidden_order=null']) {
    await assert.rejects(importer.query(sql), { code: '42501' });
  }
  await setEnabled(migrator, owner, false);
  await assert.rejects(compare, /No completed/);
  await assert.rejects(runImport(importer, { ...options, confirm: '' }), /Unconfirmed/);
  await assert.rejects(runImport(importer, { ...options, learner: b.learnerId }), /Unconfirmed/);
  const absent = randomUUID();
  await assert.rejects(runImport(importer, { ...options, learner: absent, confirm: absent }), /disabled learner/);
  await assert.rejects(runImport(importer, { ...options, ...wrong }), /language release/);
  await admin.query("insert into control.migrations(version) values ('012_unknown')");
  try { await assert.rejects(load, /migrations/); }
  finally { await admin.query("delete from control.migrations where version='012_unknown'"); }

  await setEnabled(migrator, b.learnerId, false);
  await runImport(importer, { ...options, learner: b.learnerId, confirm: b.learnerId });
  await assert.rejects(transaction(importer, async db => {
    await bind(db, owner);
    await db.query("insert into journal.import_ids values ($1,'piece','foreign',gen_random_uuid())", [b.learnerId]);
  }), { code: '42501' });
  const bBefore = await snapshot(b.learnerId);
  const empty = await snapshot(owner);
  for (const table of ['originals','encounters','intake_pieces','media_work','tutor_messages','takeaways',...readingTables,'imports']) {
    await admin.query('revoke insert on journal.' + table + ' from journal_importer');
    try { await assert.rejects(load, { code: '42501' }); }
    finally { await admin.query('grant insert on journal.' + table + ' to journal_importer'); }
    assert.deepEqual(await snapshot(owner), empty);
  }
  // A successful INSERT is insufficient. Damage introduced by the database
  // must abort publication before an import receipt becomes visible.
  await admin.query(`
    create function journal.damage_note() returns trigger language plpgsql as $$
    begin new.note := 'altered'; return new; end $$;
    create trigger damage_note before insert on journal.originals for each row execute function journal.damage_note()`);
  try { await assert.rejects(load, /Comparison failed/); }
  finally { await admin.query('drop function journal.damage_note() cascade'); }
  assert.deepEqual(await snapshot(owner), empty);
  const counts = await load();
  assert.deepEqual(counts.foundation, { settings: 1, attachments: 2, originals: 3, saved: 6,
    hiddenPieces: 1, hiddenByGroup: 1, encounters: 6, actions: 5, receipts: 5, actionEncounters: 3 });
  assert.deepEqual(counts.board, { archivedGroups: 1, deletedGroups: 1, hiddenItems: 3, intakes: 3, intakePieces: 2,
    media: 2, mediaDecisions: 2, mediaJobs: 1, pictures: 1 });
  assert.deepEqual(counts.conversations, { threads: 6, activeThread: 1, hiddenThreads: 1, quickChats: 2, turns: 6,
    hiddenTurns: 1, reflections: 1, takeaways: 1, tutorMessages: 8, hiddenObservations: 1 });
  assert.deepEqual(counts.readings, { readingImports: 4, readingBlocks: 19, builtins: 2, readingReceipts: 1,
    bookmarks: 2, positions: 4, sittingStarts: 2, finishes: 1 });
  assert.equal(counts.unknown.visitTimes, 2);
  assert.equal(counts.unknown.sittingStarts, 2);
  assert.equal(counts.waiting.tables.reading_import_receipts, 0);
  for (const key of ['readingNotes','savedPassages','passageDiscussions']) assert.equal(counts.waiting.journal[key], 1);
  assert.equal(counts.held.tutorDeliveries, 1);
  assert.equal(counts.unknown.tutorMessageIds, 1);
  assert.equal(counts.waiting.sidecars.attachments, 0);
  assert.equal(counts.held.externalReviews, 1);
  assert.equal(counts.held.wordPreparation, 1);
  assert.equal(counts.held.clarifications, 1);
  assert.equal(counts.held.media, 1);
  for (const name of ['saved','hiddenPieces','archivedGroups','deletedGroups','settings','intakes','media','mediaDecisions','mediaJobs',
    'readingImports','readingBlocks','bookmarks','positions','sittingStarts','finishes',
    'tutorMessages','threads','turns','hiddenThreads','reflections','takeaways']) {
    assert.ok(!(name in counts.waiting.journal), name);
  }
  for (const name of ['activity','attempts','annotations','withdrawnWords']) {
    assert.ok(name in counts.waiting.journal, name);
  }
  assert.ok('dev_notes' in counts.waiting.tables && 'decisions' in counts.waiting.sidecars);
  assert.equal(counts.unknown.missingOriginals, 3);
  assert.equal(counts.unknown.actionTimes, 4);
  assert.equal(counts.unknown.missingReceipts, 5);
  const historical = await admin.query(`
    select p.original_id,p.saved_at,p.saved->'triage'->>'requestId' as request,e.occurred_at
    from journal.pieces p join journal.encounters e using(learner_id,piece_id)
    where learner_id=$1 and piece_id=$2`, [owner, hostedId(owner,'piece',f.legacy)]);
  assert.deepEqual(historical.rows, [{ original_id: null, saved_at: null, occurred_at: null,
    request: hostedId(owner,'request',f.pending) }]);
  const linked = await admin.query(`
    select i.content->'history' as history, i.first_clarification_id, r.piece_id, o.note
    from journal.word_intakes i join journal.intake_pieces r using (learner_id,intake_id)
    join journal.pieces p on p.learner_id=i.learner_id and p.piece_id=i.external_note_id
    join journal.originals o on o.learner_id=p.learner_id and o.original_id=p.original_id
    where i.learner_id=$1 and i.intake_id=(p.saved->'triage'->'words'->0->>'intakeId')::uuid order by r.position`, [owner]);
  assert.deepEqual(linked.rows, [f.word, f.legacy].map(key => ({ note: f.quote, piece_id: hostedId(owner,'piece',key),
    history: source.state.wordIntakes[0].history, first_clarification_id: hostedId(owner,'request',f.reply) })));
  const before = await snapshot(owner);
  assert.deepEqual(await load(), counts);
  assert.deepEqual(await compare(), counts);
  await assert.rejects(runImport(importer, { ...options, ...other }), /Different import/);
  assert.deepEqual(await snapshot(owner), before);
  assert.deepEqual(await snapshot(b.learnerId), bBefore);

  const second = connect('journal_migrator', 1, 'journal');
  try {
    await provision(second, owner, 'UTC');
    await setEnabled(second, owner, false);
  } finally { await second.end(); }
  for (const args of [[], ['--confirm-learner', b.learnerId], ['--confirm-learner', owner]]) {
    const cli = spawnSync(process.execPath, ['hosted/import/cli.ts', 'load', f.copy, f.manifest, owner, ...args],
      { encoding: 'utf8', env: { JOURNAL_SOCKET: process.env.JOURNAL_TEST_SOCKET, JOURNAL_DB_PASSWORD: 'fixture' } });
    assert.doesNotMatch(cli.stdout + cli.stderr, /PRIVATE_SYNTHETIC|sealed-|[0-9a-f]{32}/);
    if (args[1] !== owner) {
      assert.equal(cli.status, 1);
      assert.deepEqual(JSON.parse(cli.stderr), { refused: 1 });
    } else {
      assert.equal(cli.status, 0, cli.stderr);
      assert.deepEqual(JSON.parse(cli.stdout), counts);
    }
  }
  const verifier = connect('journal_importer', 1, 'journal');
  try { assert.deepEqual(await runImport(verifier, { ...options, mode: 'compare' }), counts); }
  finally { await verifier.end(); }

  // This copy contains a readings-v4 import, including an intake with a
  // receipt but no saved result. Historical work must stay out of the queue.
  const restored = connect('postgres', 1, 'journal');
  try {
    assert.deepEqual(await transaction(restored, integrity), []);
    for (const [sql, reason] of [
      ['delete from journal.intake_pieces', /Invalid import receipt/],
      ['delete from journal.takeaways', /Invalid import receipt/],
      ['delete from journal.reading_imports', /action receipt/],
      ['delete from journal.reading_progress', /reading snapshot/],
      ['update journal.reading_paragraphs set position=99 where position=0', /reading snapshot/],
      ["update journal.imports set report=jsonb_set(report,'{readings,readingBlocks}','0')", /Invalid import receipt/],
    ] as const) {
      await assert.rejects(transaction(restored, async db => {
        await db.query(sql);
        await integrity(db);
      }), reason);
    }
  } finally { await restored.end(); }
  assert.equal(readSource(f.copy, f.manifest).manifestDigest, source.manifestDigest);

  const piece = (learner: string) => hostedId(learner, 'piece', f.visible);
  assert.notEqual(piece(owner), piece(b.learnerId));
  for (const [own, foreign] of [[owner,b.learnerId],[b.learnerId,owner]]) {
    await transaction(importer, async db => {
      await bind(db, own);
      for (const table of tables) {
        const result = await db.query('select distinct learner_id from journal.' + table);
        assert.deepEqual(result.rows, ['jobs','growth','interpretations','trace','reply_usage','wrong_flags','lookups'].includes(table)
          ? [] : [{ learner_id: own }]);
      }
    });
    const active = verifiedRequest(await setEnabled(migrator, own, true));
    const list = await history(web, active);
    const visible = [f.word, f.external, f.legacy, f.visible];
    assert.deepEqual(list.map(r => r.pieceId), visible.map(key => hostedId(own,'piece',key)));
    for (const key of visible) {
      assert.equal(await reopen(web, active, hostedId(foreign,'piece',key)), null);
    }
    const word = await reopen(web, active, list[0].pieceId);
    assert.equal(word?.note, null);
    assert.deepEqual(word.saved?.word, source.state.saved.find(item => item.id === f.word)?.word);
    assert.deepEqual(word.media, [{ caption: '伞', url: 'https://example.test/source',
      credit: 'Example photographer', license: 'CC0' }]);
    const external = await reopen(web, active, list[1].pieceId);
    assert.equal(external?.note, f.quote);
    assert.equal(external.saved?.detail, 'Later explanation');
    const legacy = await reopen(web, active, list[2].pieceId);
    assert.equal(legacy?.note, null);
    assert.deepEqual(legacy.jpeg, f.jpeg);
    assert.equal(list[2].saved, null);
    // The passage citation remains queryable even though the document
    // group is gone. The local board filed this note in Loose ends.
    assert.deepEqual(legacy.saved?.reference, {
      kind: 'reading', available: true, label: 'Concert', quote: '演唱会', id: hostedId(own,'reading','after-the-show/opening'),
      documentId: hostedId(own,'reading','after-the-show'), paragraphId: hostedId(own,'paragraph','after-the-show/opening'),
    });
    assert.equal(await reopen(web, active, hostedId(own,'piece',f.deleted)), null);
    const reopened = await reopen(web, active, piece(own));
    assert.equal(reopened?.note, f.text);
    assert.deepEqual(reopened.jpeg, f.jpeg);
    assert.equal(reopened.status, 'unrequested');
    assert.equal(await reopen(web, active, piece(foreign)), null);
    assert.equal(await reopen(web, active, hostedId(own,'piece',f.hidden)), null);
    await assert.rejects(save(web, active, { requestId: hostedId(own,'request',f.visible), note: f.text, jpeg: f.jpeg }),
      RequestConflict);
    assert.equal(await claim(worker, await workerFor(active)), null);
    await setEnabled(migrator, own, false);
  }
  const original = source.rows.receipts.find(r => r.id === f.visible)!;
  const receipt = await admin.query(`select encode(fingerprint,'hex') as fingerprint, fingerprint_format
    from journal.receipts where learner_id=$1 and request_id=$2`, [owner, hostedId(owner,'request',f.visible)]);
  assert.deepEqual(receipt.rows, [{ fingerprint: original.fingerprint, fingerprint_format: 'local-action-json-v1' }]);

  // Each mutation is committed and visible from a separate importer connection.
  for (const [table, column, key, value, replacement] of [
    ['originals','note','original_id',hostedId(owner,'original',f.visible),'different'],
    ['attachments','bytes','attachment_id',hostedId(owner,'attachment',source.state.saved[0].attachmentId!),image(3)],
    ['pieces','original_id','piece_id',piece(owner),hostedId(owner,'original',f.hidden)],
    ['pieces','saved_order','piece_id',piece(owner),99],
    ['pieces','group_hidden','piece_id',hostedId(owner,'piece',f.deleted),false],
    ['pieces','hidden_order','piece_id',hostedId(owner,'piece',f.hidden),null],
    ['actions','recorded_order','action_id',hostedId(owner,'action',f.visible),999],
    ['settings','pictures','learner_id',owner,'off'],
    ['board_groups','position','disposition','deleted',5],
    ['board_groups','kind','disposition','deleted','chat'],
    ['hidden_items','action_id','kind','media',null],
    ['word_intakes','initial_action_id','status','pending',null],
    ['word_intakes','content','intake_id',hostedId(owner,'intake',f.intake),{ history: [] }],
    ['word_intakes','external_note_id','intake_id',hostedId(owner,'intake',f.intake),piece(owner)],
    ['intake_pieces','piece_id','position',0,piece(owner)],
    ['intake_pieces','position','piece_id',hostedId(owner,'piece',f.word),10],
    ['media','reactions','position',0,{}],
    ['media','credit','position',0,null],
    ['media','anchor_id','position',0,piece(owner)],
    ['media_decisions','media_id','position',0,null],
    ['media_decisions','content','position',1,{}],
    ['media_work','status','work_id',hostedId(owner,'mediaJob',f.work),'done'],
    ['readings','title','document_id',hostedId(owner,'reading','doc'),'different'],
    ['reading_paragraphs','body','paragraph_id',hostedId(owner,'paragraph','web/p1'),'changed'],
    ['reading_paragraphs','position','paragraph_id',hostedId(owner,'paragraph','web/p1'),99],
    ['reading_paragraphs','heading','paragraph_id',hostedId(owner,'paragraph','web/p1'),false],
    ['reading_progress','bookmark','document_id',hostedId(owner,'reading','web'),hostedId(owner,'paragraph','web/p1')],
    ['reading_progress','sitting_known','document_id',hostedId(owner,'reading','extension'),false],
    ['reading_progress','finished','document_id',hostedId(owner,'reading','doc'),false],
    ['reading_imports','document_id','learner_id',owner,hostedId(owner,'reading','paste')],
    ['threads','reading_id','thread_id',hostedId(owner,'thread','discussion'),hostedId(owner,'reading','web')],
    ['threads','hidden_from_bar','thread_id',hostedId(owner,'thread','quick'),false],
    ['active_thread','thread_id','learner_id',owner,hostedId(owner,'thread','quick')],
    ['turns','body','message_id',hostedId(owner,'turn','line'),'different'],
    ['turns','position','message_id',hostedId(owner,'turn','line'),3],
    ['turns','role','message_id',hostedId(owner,'turn','line'),'assistant'],
    ['turns','attachment_id','message_id',hostedId(owner,'turn','line'),hostedId(owner,'attachment',f.tutorShot)],
    ['turns','thread_id','message_id',hostedId(owner,'turn','answer'),hostedId(owner,'thread','quick')],
    ['takeaways','turn_id','position',0,hostedId(owner,'turn','answer')],
    ['reflections','overview','position',0,'changed'],
    ['tutor_messages','capture_origin_id','position',3,null],
    ['tutor_messages','attachment_id','position',1,null],
    ['tutor_messages','intake_id','position',4,null],
    ['import_ids','source_id','hosted_id',piece(owner),'another'],
  ] as const) {
    const where = ' where learner_id=$1 and ' + key + '=$2';
    const prior = await admin.query('select ' + column + ' as previous from journal.' + table + where, [owner,value]);
    const change = (next: unknown) => admin.query('update journal.' + table + ' set ' + column + '=$3' + where,
      [owner,value,next]);
    await change(replacement);
    try { await assert.rejects(compare, /Comparison failed/); }
    finally { await change(prior.rows[0].previous); }
  }
  await compare();
  const active = verifiedRequest(await setEnabled(migrator, owner, true));
  const { capture } = example(87);
  const fresh = await save(web, active, capture);
  const scope = await workerFor(active);
  for (let i = 0; i < 3; i++) {
    assert.ok(await workOnce(worker, scope, async () => { throw new Error('synthetic failure'); }));
    await admin.query('update journal.jobs set available_at=now() where learner_id=$1', [owner]);
  }
  const failed = await reopen(web, active, fresh.pieceId);
  assert.equal(failed?.status, 'failed');
  assert.equal(failed.note, capture.note);
  assert.deepEqual(failed.jpeg, capture.jpeg);
  assert.equal((await history(web, active))[0].pieceId, fresh.pieceId);
  assert.deepEqual((await reopen(web, active, piece(owner)))?.jpeg, f.jpeg);
  const populated = await learner();
  await save(web, populated, example(22).capture);
  await setEnabled(migrator, populated.learnerId, false);
  await assert.rejects(runImport(importer, { ...options, learner: populated.learnerId, confirm: populated.learnerId }),
    /Populated/);
});

test('offline activations, verified time lookup and unknown coverage', () => releases(migrator, admin));

test('Talk, reflections and Tutor reads stay with the verified learner and match local context', async t => {
  const fixtures = [await sealedJournal('v1', 81), await sealedJournal('v1', 82)];
  t.after(() => fixtures.forEach(f => f.cleanup()));
  const scopes: RequestScope[] = [];
  for (const f of fixtures) {
    const { learnerId: owner } = await learner();
    await setEnabled(migrator, owner, false);
    await runImport(importer, { ...f, mode: 'load', learner: owner, confirm: owner });
    scopes.push(verifiedRequest(await setEnabled(migrator, owner, true)));
  }
  for (const [i, scope] of scopes.entries()) {
    const owner = scope.learnerId, foreign = scopes[1-i].learnerId;
    const f = fixtures[i], { state } = readSource(f.copy, f.manifest);
    const id = (kind: string, key: string) => hostedId(owner, kind, key);
    const first = id('thread', 'first'), reflectionId = id('reflection', 'reflection');
    for (const key of [randomUUID(), hostedId(foreign,'thread','first')]) {
      assert.equal(await loadConversation(single, scope, key), null);
      assert.equal(await loadTutorContext(single, scope, key), null);
    }
    for (const key of [randomUUID(), hostedId(foreign,'reflection','reflection')]) {
      assert.equal(await loadReflection(single, scope, key), null);
    }
    const conversation = await loadConversation(single, scope, first);
    assert.ok(conversation?.active);
    assert.equal(conversation.disposition, 'archived');
    assert.equal(conversation.turns[0].hidden, true);
    assert.equal(conversation.turns[1].hidden, false);
    assert.deepEqual(conversation.turns[0].jpeg, f.jpeg);
    assert.equal(conversation.turns[0].reference?.available, true);
    assert.equal(conversation.turns[0].reference?.paragraphId, id('paragraph','after-the-show/opening'));
    const quick = await loadConversation(single, scope, id('thread','quick'));
    assert.ok(quick?.hiddenFromBar);
    assert.equal(quick.quickChatAt, state.threads[1].quickChatAt);
    const discussion = await loadConversation(single, scope, id('thread','discussion'));
    assert.deepEqual(discussion?.reading, { id: id('reading','doc'), available: true });
    assert.equal(discussion.turns[0].source, discussion.reading.id);
    const builtin = await loadConversation(single, scope, id('thread','builtin'));
    assert.deepEqual(builtin?.reading, { id: id('reading','after-the-show'), available: true });
    assert.equal((await loadConversation(single, scope, id('thread','empty')))?.reading, null);
    const word = await reopen(single, scope, id('piece',f.word));
    assert.ok(word?.saved?.reference?.available);
    assert.equal(word.saved.reference.id, reflectionId);
    assert.equal(word.saved.reference.threadId, first);
    const reflection = await loadReflection(single, scope, word.saved.reference.id);
    assert.deepEqual(reflection?.thread, conversation);
    assert.equal(reflection.end, 2);
    assert.deepEqual(reflection.takeaways, [{ turn: conversation.turns[0], hidden: false, quote: '刚到', text: 'Just arrived',
      annotationId: id('annotation','note'), annotationAvailable: false }]);

    const messages = await recentTutorMessages(single, scope, 100);
    assert.equal(messages[0].id, undefined);
    assert.deepEqual(messages[1].jpeg, f.tutorJpeg);
    assert.equal(messages[2].captureQuestionId, messages[1].id);
    assert.equal(messages[3].captureOriginId, messages[1].id);
    assert.equal(messages[4].wordIntakeId, id('intake',f.intake));
    assert.equal(messages[4].wordRequestId, id('request',f.generation));
    assert.deepEqual(messages[4].savedPieceIds, [id('piece',f.word), id('piece',f.legacy)]);
    assert.equal(messages[5].hidden, true);
    assert.equal(messages[5].reference?.available, false);
    assert.equal(messages[6].reference?.id, reflectionId);
    assert.equal(messages[7].wordRequestId, id('request',f.reply));
    assert.deepEqual(messages[7].savedPieceIds, []);
    assert.deepEqual(await recentTutorMessages(single, scope, 2), messages.slice(-2));
    assert.deepEqual(await recentTutorMessages(single, scope, 0), []);

    // Compare the entire local shape. Translate only this owner's IDs,
    // leaving any foreign UUID or extra field visible to the assertion.
    const mappings = await admin.query<{ hosted_id: string; source_id: string }>(
      'select hosted_id,source_id from journal.import_ids where learner_id=$1', [owner]);
    const keys = new Map(mappings.rows.map(row => [row.hosted_id, row.source_id]));
    const workerScope = await workerFor(scope);
    for (const thread of state.threads) {
      const threadId = id('thread',thread.id);
      const stored = await loadConversation(single, scope, threadId);
      assert.deepEqual(stored?.turns.map(({ role, text }) => ({ role, text })),
        thread.turns.map(({ role, text }) => ({ role, text })));
      const ctx = await loadTutorContext(single, scope, threadId);
      assert.ok(ctx);
      if (thread.id === state.activeThreadId) assert.deepEqual(await loadTutorContext(worker, workerScope), ctx);
      const source = thread.source === 'doc' ? readingSource(state.reading, 'doc') : thread.source ?? '';
      assert.deepEqual(JSON.parse(JSON.stringify(ctx, (_, v) => keys.get(v) ?? v)), {
        ...conversationContext(state, thread), source, recentReadings: recentReadingSources(state.reading, source),
      });
    }
    const source = readingSource(state.reading, 'extension');
    const standalone = await loadTutorContext(worker, workerScope, discussion.id, { trigger: 'ask', source });
    assert.equal(standalone?.source, source);
    assert.deepEqual(standalone.recentReadings, recentReadingSources(state.reading, source));
    assert.equal((await loadTutorContext(worker, workerScope, first, { trigger: 'reflect', source }))?.recentReadings, undefined);
    await setEnabled(migrator, owner, false);
    await assert.rejects(loadTutorContext(worker, workerScope), AccessDenied);
    await assert.rejects(loadConversation(single, scope, first), AccessDenied);
  }
});

const sendText = (text: string, revision = 0) => ({ requestId: randomUUID(), revision, text });

for (const phase of ['claimed','replied','committed']) {
  test('reply worker killed after ' + phase + ' recovers exactly once', { timeout: 15000 }, async () => {
    const scope = await learner();
    const { threadId } = await chat.startQuick(web, scope, randomUUID());
    const request = sendText('我们走吧。');
    const receipt = await chat.sendQuick(web, scope, threadId, request);
    await killAt(scope, 'reply.' + phase);
    if (phase !== 'committed') await expire(scope);
    const next = await workerFor(scope);
    assert.equal(await workOnce(worker, next, stub, replyStub), phase !== 'committed');
    assert.equal(await workOnce(worker, next, stub, replyStub), false);
    assert.deepEqual(await chat.sendQuick(web, scope, threadId, request), receipt);
    const result = await chat.readMessages(web, scope, { kind: 'quick', threadId });
    assert.equal(result?.status, 'ready');
    assert.deepEqual(result.messages.map(m => m.role), ['user','assistant']);
    assert.equal(result.messages[0].id, receipt?.messageId);
    assert.equal((await state(scope))[0].published, 1);
  });
}

test('quick send rolls back, replays, rejects stale edits and finishes after close', async () => {
  const a = await learner(), b = await learner();
  const start = randomUUID();
  const { threadId } = await chat.startQuick(web, a, start);
  assert.deepEqual(await chat.startQuick(web, a, start), { threadId });
  const empty = await chat.startQuick(web, a, randomUUID());
  const target = { kind: 'quick' as const, threadId };
  const input = sendText('  好  久\n' + '🌱'.repeat(37));
  const send = () => chat.sendQuick(web, a, threadId, input);
  await admin.query('revoke insert (quick_turn) on journal.jobs from journal_web');
  try { await assert.rejects(send, { code: '42501' }); }
  finally { await admin.query('grant insert (quick_turn) on journal.jobs to journal_web'); }
  assert.equal((await chat.readMessages(web, a, target))?.revision, 0);
  const [one, two] = await Promise.all([send(),send()]);
  assert.ok(one);
  assert.deepEqual(one,two);
  await assert.rejects(chat.sendQuick(web, a, threadId, { ...input, text: 'different' }), RequestConflict);
  await assert.rejects(chat.sendQuick(web, a, empty.threadId, input), RequestConflict);
  await assert.rejects(chat.sendQuick(web, a, threadId, sendText('stale')), chat.ConversationChanged);
  await assert.rejects(chat.sendQuick(web, a, threadId, sendText('busy',1)), chat.ConversationChanged);
  assert.deepEqual((await chat.listQuick(web,a))[0], { threadId, title: '好 久 ' + '🌱'.repeat(31) + '…' });
  assert.deepEqual(await chat.listQuick(web,b), []);
  assert.equal(await chat.sendQuick(web,b,threadId,input), null);
  assert.equal(await chat.closeQuick(web,b,threadId), false);
  assert.ok(await chat.closeQuick(web,a,empty.threadId));
  assert.equal(await loadConversation(web,a,empty.threadId), null);
  assert.ok(await chat.closeQuick(web,a,threadId));
  assert.deepEqual(await send(),one);
  assert.deepEqual(await chat.listQuick(web,a), []);
  assert.equal(await chat.readMessages(web,a,target), null);
  assert.ok(await workOnce(worker, await workerFor(a), stub, replyStub));
  const kept = await loadConversation(web,a,threadId);
  assert.ok(kept?.hiddenFromBar);
  assert.equal(kept.turns.length, 2);
  assert.equal(kept.turns[0].text, input.text);
});

test('failed question keeps the user message and retries the same job with distinct attempts', async () => {
  const a = await learner(), b = await learner(), owner = await workerFor(a);
  const { pieceId } = await save(web,a,example(43).capture);
  await workOnce(worker,owner, stub, replyStub);
  const target = { kind: 'tutor' as const, pieceId };
  const input = sendText('Can you save this and give me practice?');
  const first = await chat.askTutor(web,a,pieceId,input);
  assert.ok(first);
  for (let i = 0; i < 3; i++) {
    assert.ok(await workOnce(worker,owner,stub,async () => { throw new Error('synthetic failure'); }));
    await admin.query('update journal.jobs set available_at=now() where learner_id=$1', [a.learnerId]);
  }
  const failed = await chat.readMessages(web,a,target);
  assert.equal(failed?.status, 'failed');
  assert.ok(failed.retryId);
  assert.equal(failed.messages.length, 1);
  assert.equal(failed.messages[0].text, input.text);
  assert.equal(await chat.retryReply(web,b,target,failed.retryId), null);
  assert.ok(await chat.retryReply(web,a,target,failed.retryId));
  assert.ok(await workOnce(worker,owner, stub, replyStub));
  assert.deepEqual(await chat.askTutor(web,a,pieceId,input), first);
  await assert.rejects(chat.askTutor(web,a,pieceId,{ ...input, text: 'changed' }), RequestConflict);
  const messages = await recentTutorMessages(web,a,10);
  assert.deepEqual(messages.map(m => m.role), ['user','assistant']);
  assert.match(messages[1].text, /unavailable/);
  assert.equal((await chat.readMessages(web,a,target))?.status, 'ready');
  assert.deepEqual((await admin.query(`
    select attempts,status from journal.jobs where learner_id=$1 and kind='reply'`, [a.learnerId])).rows,
  [{ attempts: 4, status: 'done' }]);
});

test('two learners continue imported chats and ask about screenshots with isolated, bounded model inputs', async t => {
  const request = sendText('你好', 2), question = sendText('Which line?');
  const pair = await Promise.all([81,82].map(async marker => {
    const f = await sealedJournal('v1',marker);
    t.after(f.cleanup);
    const { learnerId: owner } = await learner();
    await setEnabled(migrator,owner,false);
    await runImport(importer,{ ...f, mode:'load', learner:owner, confirm:owner });
    const scope = verifiedRequest(await setEnabled(migrator,owner,true));
    const threadId = hostedId(owner,'thread','open'), pieceId = hostedId(owner,'piece',f.visible);
    assert.deepEqual(await chat.listQuick(web,scope), [{ threadId, title: 'Train' }]);
    for (const key of ['first','quick','discussion']) {
      assert.equal(await chat.sendQuick(web,scope,hostedId(owner,'thread',key),request),null);
    }
    assert.equal(await chat.askTutor(web,scope,hostedId(owner,'piece',f.hidden),question),null);
    return { scope, threadId, pieceId, f, marker };
  }));
  await Promise.all(pair.map(async ({ scope, threadId, pieceId, f, marker }, i) => {
    const other = pair[1-i];
    const who = await workerFor(scope);
    assert.equal(await chat.readMessages(web,scope,{kind:'quick',threadId:other.threadId}),null);
    assert.equal(await chat.askTutor(web,scope,other.pieceId,question),null);
    assert.ok(await chat.sendQuick(web,scope,threadId,request));
    assert.ok(await chat.askTutor(web,scope,pieceId,question));
    const calls: ReplyInput[] = [];
    const respond = async (input: ReplyInput) => { calls.push(input); return replyStub(input); };
    assert.ok(await workOnce(worker,who,stub,respond));
    assert.ok(await workOnce(worker,who,stub,respond));
    assert.equal(await workOnce(worker,who,stub,respond),false);
    assert.deepEqual(calls[0], { kind:'quick', topic:'Train', source:'Train', message:request.text,
      recentChatTurns: [{ role:'user', text:'我到车站了。'+marker, source:'Train' },
        { role:'assistant', text:'赶上了吗？', source:'Train' }] });
    const tutor = calls[1];
    assert.equal(tutor.kind,'tutor');
    assert.equal(tutor.message,question.text);
    assert.deepEqual(tutor.jpeg,f.jpeg);
    assert.equal(tutor.note,f.text);
    assert.equal(tutor.piece?.title,(await reopen(web,scope,pieceId))?.saved?.title);
    const { reading } = readSource(f.copy, f.manifest).state;
    assert.deepEqual(tutor.recentReadings, recentReadingSources(reading, f.text));
    assert.ok(!JSON.stringify(tutor.recentReadings).includes('窗台' + other.marker));
    assert.equal(tutor.recentTutorTurns.length,8);
    assert.equal(tutor.recentTutorTurns[1].text,'哪儿？'+marker);
    assert.ok(!JSON.stringify(calls).includes('哪儿？'+other.marker));
    assert.deepEqual((await loadConversation(web,scope,threadId))?.turns.map(m => m.role),
      ['user','assistant','user','assistant']);
    assert.equal((await recentTutorMessages(web,scope,2))[0].text, question.text);
  }));
});

test('disablement fences a dispatched reply, and runtime grants protect role, source and lease', async () => {
  const scope = await learner(), other = await learner(), who = await workerFor(scope);
  const { threadId } = await chat.startQuick(web,scope,randomUUID());
  const input = sendText('晚安');
  const receipt = await chat.sendQuick(web,scope,threadId,input);
  assert.ok(receipt);
  await assert.rejects(scoped(web,scope,db => db.query("update journal.jobs set status='done'")), { code:'42501' });
  await assert.rejects(scoped(web,scope,db => db.query("update journal.turns set body='changed'")), { code:'42501' });
  await assert.rejects(scoped(worker,who,db => db.query(`
    insert into journal.turns(learner_id,thread_id,position,message_id,role,body,content,reply_to)
    values ($1,$2,1,gen_random_uuid(),'user','wrong','{}',$3)`,[scope.learnerId,threadId,receipt.messageId])), { code:'42501' });
  // Even an assistant turn cannot be published against a queued job.
  await assert.rejects(scoped(worker,who,db => db.query(`
    insert into journal.turns(learner_id,thread_id,position,message_id,role,body,content,reply_to)
    values ($1,$2,1,gen_random_uuid(),'assistant','early','{}',$3)`,[scope.learnerId,threadId,receipt.messageId])), { code:'42501' });
  const foreign = await chat.startQuick(web,other,randomUUID());
  await assert.rejects(scoped(worker,who,async db => {
    // Satisfy the job policy inside this rolled-back transaction, then
    // exercise the composite foreign key independently.
    await db.query("update journal.jobs set status='done' where learner_id=$1", [scope.learnerId]);
    await db.query(`
      insert into journal.turns(learner_id,thread_id,position,message_id,role,body,content,reply_to)
      values ($1,$2,1,gen_random_uuid(),'assistant','wrong','{}',$3)`,[scope.learnerId,foreign.threadId,receipt.messageId]);
  }), { code:'23503' });
  const published = await workOnce(worker,who,stub,async input => {
    await setEnabled(migrator,scope.learnerId,false);
    return replyStub(input);
  });
  assert.equal(published,false);
  const fresh = verifiedRequest(await setEnabled(migrator,scope.learnerId,true));
  const stopped = await chat.readMessages(web,fresh,{kind:'quick',threadId});
  assert.equal(stopped?.status,'cancelled');
  assert.equal(stopped.messages.length,1);
  assert.equal(await workOnce(worker,await workerFor(fresh)),false);
});

test('immutable reading snapshots, exact progress and revision fencing across devices', async t => {
  const f = await sealedJournal();
  t.after(f.cleanup);
  const { reading } = readSource(f.copy, f.manifest).state;
  const scopes = [];
  for (const { learnerId } of [await learner(), await learner()]) {
    await setEnabled(migrator, learnerId, false);
    await runImport(importer, { ...f, mode: 'load', learner: learnerId, confirm: learnerId });
    scopes.push(verifiedRequest(await setEnabled(migrator, learnerId, true)));
  }
  const [a, b] = scopes;
  const doc = (key: string) => hostedId(a.learnerId, 'reading', key);
  const block = (key: string) => hostedId(a.learnerId, 'paragraph', key);
  const before = await snapshot(a.learnerId);
  const books = await library(single, a);
  assert.deepEqual(books.map(d => d.id), ['extension','web','riverside-kiosk','paste','doc'].map(doc));
  assert.doesNotMatch(JSON.stringify(books), /paragraphs|石板路/);
  for (const source of documentsFor(reading)) {
    const stored = await openReading(single, a, doc(source.id));
    assert.ok(stored);
    assert.deepEqual(stored.paragraphs, source.paragraphs.map(p => ({ ...p, id: block(source.id + '/' + p.id) })));
    assert.equal(stored.title, source.title);
    assert.equal(stored.kind, source.kind);
    assert.equal(stored.importMethod, source.importMethod ?? (source.sourceUrl ? 'url' : 'builtin'));
    assert.equal(stored.sourceUrl, source.sourceUrl ?? null);
    assert.equal(stored.finished, !!reading.finished[source.id]);
    assert.deepEqual(stored.progress, readingSummary(source, reading, []).progress ?? null);
    const position = reading.positions[source.id];
    assert.equal(stored.bookmark, position ? block(source.id + '/' + position) : null);
    assert.equal(await openReading(single, b, stored.id), null);
  }
  assert.deepEqual(await snapshot(a.learnerId), before);
  for (const table of ['readings','reading_paragraphs','reading_progress']) {
    for (const scope of [a,b]) {
      const all = await scoped(single, scope, db => db.query('select distinct learner_id from journal.' + table));
      assert.deepEqual(all.rows, [{ learner_id: scope.learnerId }]);
    }
  }
  for (const pool of [web, worker, importer]) {
    await assert.rejects(pool.query("update journal.reading_paragraphs set body='edit'"), { code: '42501' });
    await assert.rejects(pool.query("update journal.readings set title='edit'"), { code: '42501' });
  }
  // Even direct reads with the correct learner binding must stay closed
  // until the operator has reviewed the restored account.
  await admin.query('update control.learners set reviewed=false where learner_id=$1', [a.learnerId]);
  try {
    for (const pool of [web, worker]) {
      await transaction(pool, async db => {
        await bind(db, a.learnerId);
        for (const table of ['readings','reading_paragraphs','reading_progress']) {
          assert.equal((await db.query('select learner_id from journal.' + table)).rowCount, 0);
        }
      });
    }
  } finally {
    await admin.query('update control.learners set reviewed=true where learner_id=$1', [a.learnerId]);
  }
  const id = doc('web');
  const move = (i: number, revision: number, setBookmark = false) =>
    ({ paragraphId: block('web/body' + i), revision, setBookmark });
  const foreignDoc = hostedId(b.learnerId, 'reading', 'web');
  assert.equal(await savePosition(web, b, 'other', id, move(4, 0)), null);
  assert.equal(await savePosition(web, b, 'other', foreignDoc, move(4, 0)), null);
  assert.equal(await savePosition(web, a, 'phone', id, { ...move(4, 0), paragraphId: block('doc/p1') }), null);
  await assert.rejects(scoped(single, a, db => db.query(
    'update journal.reading_progress set bookmark=$2 where document_id=$1', [id, block('doc/p1')])), { code: '23503' });
  assert.equal((await openReading(single, b, foreignDoc))?.revision, 0);
  const load = () => openReading(single, a, id);
  const save = (i: number, revision: number, manual = false) => savePosition(web, a, 'phone', id, move(i, revision, manual));
  const prior = await load();
  await save(5, 0);
  const advanced = await load();
  assert.equal(advanced?.bookmark, move(5, 0).paragraphId);
  assert.equal(advanced?.progress?.sittingStartPercent, prior?.progress?.exactPercent);
  assert.deepEqual(await save(5, 0), { stale: true });
  assert.deepEqual(await savePosition(single, a, 'desktop', id, move(1, 0, true)), { stale: true });
  assert.deepEqual(await load(), advanced);
  await save(1, 1);
  assert.equal((await load())?.bookmark, advanced?.bookmark);
  await save(1, 2, true);
  assert.equal((await load())?.bookmark, move(1, 2).paragraphId);
  assert.deepEqual(await save(9, 1), { stale: true });
  await admin.query("update journal.reading_progress set visited_at=now()-interval '3 hours' where learner_id=$1 and document_id=$2",
    [a.learnerId,id]);
  const rewind = await load();
  await save(11, 3);
  assert.equal((await load())?.progress?.sittingStartPercent, rewind?.progress?.exactPercent);
  assert.equal((await load())?.finished, true);
  await save(2, 4, true);
  assert.equal((await load())?.finished, true);
  assert.equal((await load())?.bookmark, move(2, 4).paragraphId);
  const simultaneous = await Promise.all([save(4, 5), save(6, 5)]);
  assert.equal(simultaneous.filter(r => r && 'stale' in r).length, 1);
  assert.equal((await load())?.revision, 6);
  await signOut(web, a, 'phone');
  await assert.rejects(save(1, 6, true), AccessDenied);
  assert.equal((await load())?.revision, 6);
  assert.equal((await openReading(single, b, foreignDoc))?.revision, 0);
});

test('a legacy positions-only snapshot keeps unknown visits and derives finishes like the local journal', async t => {
  const f = await sealedJournal('v1', 85, true);
  t.after(f.cleanup);
  const { learnerId } = await learner();
  await setEnabled(migrator, learnerId, false);
  const report = await runImport(importer, { ...f, learner: learnerId, confirm: learnerId, mode: 'load' });
  assert.equal(report.unknown.visitTimes, 4);
  assert.equal(report.unknown.sittingStarts, 4);
  assert.equal(report.readings.finishes, 1);
  const scope = verifiedRequest(await setEnabled(migrator, learnerId, true));
  const books = await library(web, scope);
  assert.deepEqual(books.filter(b => b.finished).map(b => b.id), [hostedId(learnerId, 'reading', 'doc')]);
  assert.ok(books.every(b => b.progress?.sittingStartPercent === undefined));
  const ctx = await loadTutorContext(web, scope);
  assert.deepEqual(ctx?.recentReadings?.map(r => r.split(' · ')[0]), ['来自浏览器','雨后的街道','Article']);
});

async function quick(text: string) {
  const scope = await learner();
  const { threadId } = await chat.startQuick(web, scope, randomUUID());
  const target = { kind: 'quick' as const, threadId };
  assert.ok(await chat.sendQuick(web, scope, threadId, sendText(text)));
  const who = await workerFor(scope);
  return { scope, target, who, read: () => chat.readMessages(web, scope, target) };
}

test('off and closed queues wait, then quick chat and a saved screenshot reach only their own request', async t => {
  const { calls } = await fakeProvider(t);
  const live = provider();
  const first = await quick('AMBER 到站了');
  const b = await learner(), second = await workerFor(b);
  const { pieceId } = await save(web,b,{ ...example(51).capture, note: 'BLUE 出口' });
  assert.ok(await chat.askTutor(web,b,pieceId,sendText('Which exit?')));
  assert.ok(await workOnce(worker,second)); // capture still runs
  for (const who of [first.who, second]) assert.equal(await workOnce(worker,who),false);
  assert.equal((await first.read())?.status,'pending');
  assert.equal((await state(first.scope))[0].attempts,0);
  const [{ opened_timeline }] = (await admin.query('select opened_timeline from control.restore')).rows;
  await admin.query("update control.restore set opened_timeline='closed'");
  try {
    assert.deepEqual(await queue(worker),[]);
    assert.equal(await workOnce(worker,first.who,stub,live),false);
  } finally {
    await admin.query('update control.restore set opened_timeline=$1',[opened_timeline]);
  }
  assert.equal(calls.length,0);
  assert.ok(await workOnce(worker,first.who,stub,live));
  assert.ok(await workOnce(worker,second,stub,live));
  assert.equal(calls.length,2);
  const [aRequest, bRequest] = calls.map(call => JSON.stringify(call));
  assert.match(aRequest,/AMBER/);
  assert.doesNotMatch(aRequest,/BLUE|input_image/);
  assert.match(bRequest,/BLUE/);
  assert.match(bRequest,/Which exit/);
  assert.ok(bRequest.includes(image(51).toString('base64')));
  assert.doesNotMatch(bRequest,/AMBER/);
  assert.deepEqual((await first.read())?.messages.map(m => m.text), ['AMBER 到站了','我看到了。']);
  assert.deepEqual((await recentTutorMessages(web,b,2)).map(m => m.text), ['Which exit?','出口 means exit.']);
  const totals = await usageTotals(migrator);
  assert.deepEqual([totals.calls,totals.unknown,totals.input_tokens,totals.output_tokens],['2','0','20','8']);
  assert.equal(Number(totals.estimated_usd),0.00009);
  const { rows: usage } = await admin.query('select learner_id,model from journal.reply_usage');
  assert.equal(usage.find(row => row.learner_id === first.scope.learnerId)?.model, calls[0].model);
  assert.equal(usage.find(row => row.learner_id === b.learnerId)?.model, calls[1].model);
  assert.doesNotMatch(JSON.stringify(totals),/BLUE|AMBER/);
  await assert.rejects(scoped(worker,second,db => db.query('select learner_id from journal.reply_usage')), { code:'42501' });
});

test('back off on transient HTTP failures, stop on rejection or refusal, and allow manual retry', async t => {
  const { calls, responses } = await fakeProvider(t);
  const live = provider();
  for (const failure of [401,'refuse'] as const) {
    const { who, scope, target, read } = await quick('retry');
    const work = () => workOnce(worker,who,stub,live);
    responses.push(failure);
    assert.ok(await work());
    const failed = await read();
    assert.ok(failed?.retryId);
    assert.equal(failed.messages.length,1);
    assert.equal(await work(),false);
    assert.ok(await chat.retryReply(web,scope,target,failed.retryId));
    responses.push(429,503);
    for (const seconds of [1,2]) {
      assert.ok(await work());
      assert.equal((await read())?.status,'pending');
      assert.equal(await work(),false);
      const changed = await admin.query(`update journal.jobs set available_at=now()
        where learner_id=$1 and available_at > now() + ($2::int - 0.9) * interval '1 second'`, [scope.learnerId,seconds]);
      assert.equal(changed.rowCount,1);
    }
    assert.ok(await work());
    assert.equal((await read())?.status,'ready');
    const usage = (await admin.query('select * from journal.reply_usage where learner_id=$1 order by attempt',[scope.learnerId])).rows;
    assert.deepEqual(usage.map(row => row.outcome),[failure === 401 ? 'rejected' : 'refused','transient','transient','success']);
    assert.ok(usage.every(row => row.duration_ms >= 0 && row.model === calls[0].model));
    assert.ok(!JSON.stringify([usage,await read()]).includes(syntheticKey));
  }
  assert.equal(calls.length,8);
});

test('a kill after each provider response leaves unknown charges and exhausts the same message', async t => {
  const { calls, port } = await fakeProvider(t);
  const { scope, who, target, read } = await quick('再次');
  const before = await usageTotals(migrator);
  for (let i=1; i<=3; i++) {
    await killAt(scope,'reply.replied',port);
    assert.equal(calls.length,i);
    await expire(scope);
  }
  assert.equal(await workOnce(worker,who,stub,provider()),false);
  const failed = await read();
  assert.ok(failed?.retryId);
  assert.equal(failed.messages.length,1);
  const after = await usageTotals(migrator);
  assert.equal(Number(after.unknown)-Number(before.unknown),3);
  assert.equal(Number(after.unpriced)-Number(before.unpriced),3);
  assert.ok(await chat.retryReply(web,scope,target,failed.retryId));
  assert.ok(await workOnce(worker,who,stub,provider()));
  assert.equal((await read())?.messages.length,2);
  assert.equal(calls.length,4);
});

test('dispatch rechecks the switch, ownership and access, and discards a disabled learner’s late answer', async t => {
  const { calls } = await fakeProvider(t);
  for (const step of ['off','expired','disabled','late']) {
    const { who, scope } = await quick('测试');
    const env = providerSettings();
    const events = channel('journal.stage');
    const stop = (event: unknown) => {
      const { name, waitUntil } = event as { name: string; waitUntil: (p: Promise<unknown>) => void };
      if (name !== (step === 'late' ? 'reply.replied' : 'reply.dispatch')) return;
      if (step === 'off') env.JOURNAL_REPLIES = 'off';
      else waitUntil(step === 'expired' ? expire(scope) : setEnabled(migrator,scope.learnerId,false));
    };
    events.subscribe(stop);
    try { assert.equal(await workOnce(worker,who,stub,provider(env)),false); }
    finally { events.unsubscribe(stop); }
    assert.equal(calls.length,step === 'late' ? 1 : 0);
    assert.equal((await state(scope))[0].published,0);
    const recorded = await admin.query('select outcome,input_tokens from journal.reply_usage where learner_id=$1',[scope.learnerId]);
    assert.deepEqual(recorded.rows,step === 'late' ? [{ outcome:'success', input_tokens:'10' }] : []);
    await setEnabled(migrator,scope.learnerId,false);
  }
});

test('a 45-second reply keeps its lease while another learner gets an answer', { timeout: 75000 }, async t => {
  const { calls, responses } = await fakeProvider(t);
  const slow = await quick('slow');
  const stop = new AbortController();
  const live = provider();
  let release!: () => void;
  const delayed = new Promise<void>(resolve => { release = resolve; });
  responses.push(delayed);
  const running = runWorker(worker,stop.signal,stub,live);
  try {
    for (let i=0; i<400 && !calls.length; i++) await delay(25);
    assert.equal(calls.length,1);
    assert.match(JSON.stringify(calls[0]),/slow/);
    const timer = delay(45_000).then(() => release());
    const fast = await quick('fast');
    for (let i=0; i<100 && (await fast.read())?.status !== 'ready'; i++) await delay(100);
    assert.equal((await fast.read())?.status,'ready');
    assert.equal((await slow.read())?.status,'pending');
    await delay(31_000);
    assert.equal(await workOnce(worker,slow.who,stub,live),false);
    await timer;
    for (let i=0; i<100 && (await slow.read())?.status !== 'ready'; i++) await delay(100);
    assert.equal((await slow.read())?.status,'ready');
    assert.equal(calls.length,2);
    assert.equal((await state(slow.scope))[0].published,1);
  } finally {
    release();
    stop.abort();
    await running;
  }
});
