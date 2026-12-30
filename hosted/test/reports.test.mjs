import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { parse } from 'smol-toml';
import { hostedJournal } from '../../scenarios/setup/hosted.mjs';
import { eventually } from '../../scenarios/setup/journal.mjs';
import { setEnabled } from '../storage/admin.ts';
import { createConnection, listConnections, revokeConnection } from '../storage/connections.ts';
import { image } from './fixture.ts';

const status = '/sm/status', list = '/sm/reports', confirm = list + '/confirm', browser = '/api/dev-notes';
const start = t => hostedJournal(t, {}, undefined, { models: 'off' });
const issue = (app, who = 'A', operation = 'sm_operator') =>
  createConnection(app.pools.migrator, app.ids[who], operation);

function client(app, token) {
  function request(path, data, headers = {}) {
    const url = new URL(path, app.origin);
    assert.equal(url.origin, app.origin);
    return fetch(url, { redirect: 'error', signal: AbortSignal.timeout(10000),
      headers: { authorization: 'Bearer ' + token, ...(data && { 'content-type': 'application/json' }), ...headers },
      ...(data && { method: 'POST', body: JSON.stringify(data) }) });
  }
  async function read() {
    const result = await request(list);
    assert.equal(result.status, 200);
    assert.match(result.headers.get('cache-control'), /no-store/);
    assert.equal(result.headers.get('content-encoding'), null);
    assert.equal(result.headers.get('set-cookie'), null);
    const page = await result.text();
    assert.ok(Buffer.byteLength(page) <= 1024 * 1024);
    const { entries } = JSON.parse(page);
    assert.ok(entries.length <= 20);
    for (const { id, at, summary, body } of entries) {
      assert.ok(id && id.length <= 128 && !/[\p{C}\p{Z}]/u.test(id));
      assert.equal(new Date(at).toISOString(), at);
      assert.ok(summary.trim() && [...summary].length <= 280 && !/[\p{C}\p{Zl}\p{Zp}]/u.test(summary));
      assert.ok(body.trim() && Buffer.byteLength(body) <= 256 * 1024);
    }
    return entries;
  }
  async function mark(...ids) {
    const result = await request(confirm, { ids });
    assert.equal(result.status, 204);
    assert.equal(await result.text(), '');
  }
  return { request, read, mark };
}

async function upload(app, bytes) {
  const response = await app.request(browser + '/screenshots', {
    method: 'POST', headers: { 'content-type': 'image/jpeg' }, body: bytes,
  });
  assert.equal(response.status, 200);
  return (await response.json()).attachmentId;
}
const save = (app, text, attachmentId) =>
  app.json(browser, { clientId: randomUUID(), text, context: { room: 'practice' }, attachmentId }, 201);

async function readStatus(request) {
  const response = await request(status);
  assert.equal(response.status, 200);
  assert.match(response.headers.get('cache-control'), /no-store/);
  assert.match(response.headers.get('content-type'), /^application\/json/);
  const bytes = await response.text();
  assert.ok(Buffer.byteLength(bytes) < 65536);
  return JSON.parse(bytes);
}

test('status identifies the responding processes independently, including during worker overlap', async t => {
  const before = Date.now();
  const webCommit = 'a'.repeat(40), workerCommit = 'b'.repeat(40);
  const options = { models: 'off', webCommit, workerCommit };
  const app = await hostedJournal(t, {}, undefined, options);
  const { request } = client(app, (await issue(app)).token);
  const first = await readStatus(request);
  const [web, worker] = first.components;
  for (const { started_at } of first.components) {
    assert.equal(new Date(started_at).toISOString(), started_at);
    assert.ok(Date.parse(started_at) >= before && Date.parse(started_at) <= Date.now());
  }
  assert.deepEqual(first, {
    version: 1, healthy: true, schema: '007_learner_access',
    components: [
      { name: 'web', healthy: true, commit: webCommit, deployed_at: null, started_at: web.started_at },
      { name: 'worker', healthy: true, commit: workerCommit, deployed_at: null, started_at: worker.started_at },
    ],
  });
  assert.deepEqual(await readStatus(request), first);

  // An unlabelled second worker can respond, but cannot claim web's commit.
  delete options.workerCommit;
  await app.secondWorker();
  const overlap = await readStatus(request);
  await app.stopWorker();
  const second = await readStatus(request);
  assert.ok(Date.parse(second.components[1].started_at) > Date.parse(worker.started_at));
  assert.deepEqual(second, { ...first, components: [web, {
    ...worker, commit: null, started_at: second.components[1].started_at,
  }] });
  assert.deepEqual(overlap, overlap.components[1].commit === null ? second : first);

  await app.pools.admin.query("insert into control.migrations(version) values ('008_fixture')");
  assert.deepEqual(await readStatus(request), {
    ...second, healthy: false, schema: '008_fixture', components: [{ ...web, healthy: false }, second.components[1]],
  });
});

test('a silent worker gives a bounded, empty result without holding the operator lock or waking a journal', async t => {
  const app = await start(t);
  const { request } = client(app, (await issue(app)).token);
  const { admin } = app.pools;
  const listener = await admin.connect();
  try {
    await listener.query('listen journal_status; listen journal_request');
    const probe = () => once(listener, 'notification', { signal: AbortSignal.timeout(5000) });
    const original = probe();
    const { components: [web, worker] } = await readStatus(request);
    const [{ payload: stale }] = await original;
    await app.stopWorker();
    const next = probe();
    const startTime = performance.now();
    const checking = readStatus(request);
    const [{ channel, payload: key }] = await next;
    assert.equal(channel, 'journal_status');
    assert.notEqual(stale, key);
    await admin.query('select from control.learners where learner_id=$1 for update nowait', [app.ids.A]);
    for (const payload of ['invalid', JSON.stringify({ key: stale, commit: null, started_at: worker.started_at }),
      JSON.stringify({ key, commit: 'private', started_at: worker.started_at })]) {
      await admin.query("select pg_notify('journal_status_reply', $1)", [payload]);
    }
    assert.deepEqual(await checking, {
      version: 1, healthy: false, schema: '007_learner_access',
      components: [web, { name: 'worker', healthy: false, commit: null, deployed_at: null, started_at: null }],
    });
    assert.ok(performance.now() - startTime < 6000);
    assert.equal((await admin.query('select from journal.requests')).rowCount, 0);
    assert.equal(await (await fetch(app.origin + '/health')).text(), 'ok');
    await admin.query('revoke execute on function journal.resolve_connection(bytea, text) from journal_web');
    const refused = await request(status);
    assert.equal(refused.status, 503);
    assert.equal(await refused.text(), '');
  } finally { listener.release(true); }
});

test('a stand-in collects the original text, context and JPEG, tolerating lost replies and an intervening save', async t => {
  const app = await start(t);
  const { admin } = app.pools;
  const { request, read, mark } = client(app, (await issue(app)).token);
  const photo = await upload(app, image(1));
  const text = '多音字\n' + '🍊'.repeat(300);
  await save(app, text, photo);
  await save(app, 'Missing screenshot', 'f'.repeat(64));
  await (await request(list)).body.cancel();
  const [first, second] = await read();
  assert.deepEqual(await read(), [first, second]);
  assert.ok(first.body.includes(text) && first.body.includes('"room":"practice"'));
  assert.match(second.body, /Screenshot unavailable/);
  assert.deepEqual(second.attachments, []);
  assert.equal(first.attachments.length, 1);
  const [{ url, type }] = first.attachments;
  assert.equal(type, 'image/jpeg');
  const shot = await request(url);
  assert.equal(shot.status, 200);
  assert.equal(shot.headers.get('content-type'), type);
  assert.deepEqual(Buffer.from(await shot.arrayBuffer()), image(1));
  await save(app, 'Arrived during collection', photo);
  await app.stopWorker();
  const listener = await admin.connect();
  const wakes = [];
  listener.on('notification', () => wakes.push(true));
  try {
    await listener.query('listen journal_request');
    await request(confirm, { ids: [first.id] }); // Discard the reply after the commit.
    const stamp = async () => (await admin.query(
      'select collected_at, xmin from journal.dev_notes where report_id=$1', [first.id])).rows[0];
    const collected = await stamp();
    assert.ok(collected.collected_at);
    await mark(first.id, first.id);
    assert.deepEqual(await stamp(), collected);
    assert.equal((await request(url)).status, 404);
    const [again, last] = await read();
    assert.deepEqual(again, second);
    assert.match(last.body, /Arrived during collection/);
    assert.equal((await request(last.attachments[0].url)).status, 200);
    await mark(last.id, second.id);
    assert.deepEqual(await read(), []);
    assert.equal((await listener.query('select from journal.requests')).rowCount, 0);
    assert.deepEqual(wakes, []);
  } finally { listener.release(true); }
});

test('the grant follows only the enabled operator and its pending files, with no cross-journal oracle', async t => {
  const app = await start(t);
  const { admin, migrator, web } = app.pools;
  await assert.rejects(issue(app, 'B'), /operator/);
  const operator = (who, yes) => admin.query('update journal.settings set operator=$2 where learner_id=$1', [app.ids[who], yes]);
  await operator('B', true);
  const b = await app.account('B');
  const other = await issue(app, 'B');
  await save(b, 'Other journal', await upload(b, image(2)));
  const foreign = client(app, other.token);
  const [hidden] = await foreign.read();
  const { token, id } = await issue(app);
  const { request, read, mark } = client(app, token);
  await save(app, 'Synthetic operator', await upload(app, image(3)));
  const [own] = await read();
  assert.equal((await read()).length, 1);
  assert.ok(!own.body.includes('Other journal'));
  for (const path of [hidden.attachments[0].url, list + '/' + randomUUID() + '.jpg']) {
    const result = await request(path);
    assert.equal(result.status, 404);
    assert.equal(await result.text(), '');
  }
  await mark(hidden.id, randomUUID());
  assert.deepEqual(await foreign.read(), [hidden]);
  assert.deepEqual(await read(), [own]);

  async function denied(secret) {
    const c = client(app, secret);
    for (const result of [await c.request(status), await c.request(list), await c.request(own.attachments[0].url),
      await c.request(confirm, { ids: [own.id] })]) {
      assert.equal(result.status, 401);
      assert.equal(await result.text(), '');
    }
  }
  await operator('B', false);
  await denied(other.token);
  for (const op of ['import_article', 'save_learning_moment']) await denied((await issue(app, 'A', op)).token);
  await denied(await app.token('A'));
  for (const path of ['/', '/api/state', '/api/view', browser, browser + '/screenshots/' + '0'.repeat(64),
    '/api/operator/activity', list + '?after=0', list + '/confirm']) assert.equal((await request(path)).status, 401);
  assert.equal((await request('/api/extension/import', {}, { origin: 'chrome-extension://' + 'a'.repeat(32) })).status, 401);
  assert.equal((await request('/api/tutor-mcp/moments', {})).status, 401);
  assert.equal((await fetch(app.origin + status)).status, 401);
  assert.equal((await request(status + '?extra=1')).status, 401);
  assert.equal((await request(status, undefined, { origin: app.origin })).status, 403);
  assert.equal((await request(status, undefined, { 'x-learner-id': app.ids.B })).status, 400);
  assert.equal((await request(list, undefined, { origin: app.origin })).status, 403);
  assert.equal((await request(list, undefined, { 'x-learner-id': app.ids.B })).status, 400);
  for (const data of [{ ids: [own.id], learnerId: app.ids.B }, { ids: [1] }, { ids: [] }, { ids: Array(21).fill(own.id) }])
    assert.equal((await request(confirm, data)).status, 400);
  assert.equal((await request(confirm, {}, { 'content-type': 'text/plain' })).status, 415);
  assert.equal((await request(confirm, { ids: ['x'.repeat(20000)] })).status, 413);
  await operator('A', false);
  await denied(token);
  await operator('A', true);
  await setEnabled(migrator, app.ids.A, false);
  await denied(token);
  await setEnabled(migrator, app.ids.A, true);
  assert.deepEqual(await read(), [own]);
  await revokeConnection(migrator, app.ids.A, id);
  await denied(token);
  for (const sql of ['update journal.dev_notes set text=null', 'update journal.dev_notes set collected_at=null',
    'select client_id from journal.dev_notes', 'delete from journal.dev_notes', 'delete from journal.images'])
    await assert.rejects(web.query(sql), { code: '42501' });
});
test('complete pages respect both byte limits after escaping and drain even with oversized legacy text', async t => {
  const app = await start(t);
  const { admin } = app.pools;
  const { read, mark, request } = client(app, (await issue(app)).token);
  const context = JSON.stringify({ text: '\\'.repeat(32500) });
  await admin.query("insert into journal.dev_notes(learner_id,id,sequence,created_at,text,context) " +
    "select $1,k,k,'2026-02-10T15:00:00Z','观察 '||k,case when k<=20 then '{}' else $2 end from generate_series(1,40) k",
    [app.ids.A, context]);
  const first = await read();
  assert.equal(first.length, 20);
  assert.match(first.at(-1).body, /^观察 20\n/);
  await mark(...first.map(e => e.id));
  let seen = 20;
  while (seen < 40) {
    const page = await read();
    assert.ok(page.length > 0 && page.length < 20);
    for (const item of page) {
      assert.equal(item.body, '观察 ' + (++seen) + '\n\nContext\n' + context);
      assert.deepEqual(item.attachments, []);
    }
    await mark(...page.map(e => e.id));
  }
  const huge = '字'.repeat(90000);
  await admin.query("insert into journal.dev_notes(learner_id,id,sequence,created_at,text,context) values " +
    "($1,41,41,'invalid legacy date','Short','{}'),($1,42,42,'2026-01-01T00:00:00Z',$2,'{}')", [app.ids.A, huge]);
  const [badTime, large] = await read();
  assert.match(badTime.body, /invalid legacy date/);
  assert.equal(large.attachments[0].type, 'text/plain');
  const file = await request(large.attachments[0].url);
  assert.ok((await file.text()).includes(huge));
  await mark(badTime.id, large.id);
  assert.deepEqual(await read(), []);
});

test('one command writes a private credential, and switchover previews only pending original numbers for its journal', async t => {
  const app = await start(t);
  const { admin, name, migrator } = app.pools;
  const run = (...args) => spawnSync(process.execPath, ['hosted/operator.ts', ...args], {
    encoding: 'utf8', env: { JOURNAL_SOCKET: process.env.JOURNAL_TEST_SOCKET, JOURNAL_DATABASE: name,
      JOURNAL_DB_PASSWORD: 'synthetic' },
  });
  const file = join(process.env.JOURNAL_TEST_SOCKET, randomUUID() + '.toml');
  const create = who => run('connection', 'create', app.ids[who], 'sm_operator', file);
  assert.notEqual(create('B').status, 0);
  const result = create('A');
  assert.equal(result.status, 0);
  assert.equal(statSync(file).mode & 0o777, 0o600);
  const { journal_operator: token } = parse(readFileSync(file, 'utf8'));
  assert.ok(token && !result.stdout.includes(token) && !result.stderr);
  const refused = create('A');
  assert.notEqual(refused.status, 0);
  assert.ok(!refused.stderr.includes(token));
  assert.equal((await listConnections(migrator, app.ids.A)).length, 1);
  const { read, mark } = client(app, token);
  const secret = 'Synthetic private observation';
  await admin.query("insert into journal.dev_notes(learner_id,id,sequence,created_at,text,context) " +
    "select learner_id,k,k,'2026-02-10T15:00:00Z',$1,'{}' from journal.settings cross join generate_series(1,4) k", [secret]);
  const [a, b, c, d] = await read();
  await mark(b.id);
  const cutover = (...args) => {
    const command = run('collect-through', app.ids.A, '3', ...args);
    assert.equal(command.status, 0);
    assert.ok(!command.stdout.includes(secret) && !command.stderr);
    return command.stdout;
  };
  assert.match(cutover(), /mark 2 notes/);
  assert.deepEqual(await read(), [a,c,d]);
  assert.match(cutover('--apply'), /mark 2 notes/);
  assert.match(cutover('--apply'), /mark 0 notes/);
  assert.deepEqual(await read(), [d]);
  assert.equal((await admin.query('select from journal.dev_notes where learner_id=$1 and collected_at is null',
    [app.ids.B])).rowCount, 4);
});

test('web startup expires only old confirmations and unused developer images with the worker stopped', async t => {
  const app = await start(t);
  const { admin } = app.pools;
  const { read, mark } = client(app, (await issue(app)).token);
  const photo = await upload(app, image(7));
  const shared = await upload(app, image(8));
  const waiting = await upload(app, image(9));
  await save(app, 'Expire', photo);
  await save(app, 'Shared', shared);
  await save(app, 'Pending', shared);
  await save(app, 'Recent');
  await app.stopWorker();
  const [old, other, pending, recent] = await read();
  await mark(old.id, other.id, recent.id);
  await admin.query("update journal.dev_notes set collected_at=now()-interval '31 days' where id in (1,2)");
  await admin.query("update journal.images set uploaded_at=now()-interval '31 days'");
  await admin.query("insert into journal.images(learner_id,kind,id,bytes) select learner_id,'attachment',id,bytes " +
    "from journal.images where id=$1", [photo]);
  await app.restart('web');
  await eventually('retention', async () => (await admin.query('select from journal.dev_notes')).rowCount === 2);
  assert.deepEqual(await read(), [pending]);
  const ids = (await admin.query("select id from journal.images where kind='developer' order by id")).rows.map(row => row.id);
  assert.deepEqual(ids, [shared, waiting].sort());
  assert.equal((await admin.query("select from journal.images where kind='attachment'")).rowCount, 1);
  await mark(old.id);
});
