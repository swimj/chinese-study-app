import assert from 'node:assert/strict';
import test from 'node:test';
import { newConnectionToken } from '../../src/server/connection-token.ts';
import { hostedJournal } from '../../scenarios/setup/hosted.mjs';
import { eventually } from '../../scenarios/setup/journal.mjs';
import { setEnabled } from '../storage/admin.ts';
import { createConnection, revokeConnection } from '../storage/connections.ts';

const path = '/api/extension/import';
const origin = 'chrome-extension://' + 'a'.repeat(32);
const page = {
  sourceUrl: 'https://example.org/river#start', title: '河边',
  paragraphs: [{ text: '傍晚', kind: 'heading' }, { text: '风吹过来。' }, { text: '我们回家吧。' }],
};
const start = t => hostedJournal(t, {}, undefined, { models: 'off' });
const issue = (app, who = 'A') => createConnection(app.pools.migrator, app.ids[who], 'import_article');
function post(app, token, data = page, headers = {}, signal = AbortSignal.timeout(45000)) {
  return fetch(app.origin + path, { method: 'POST', redirect: 'error', signal,
    headers: { origin, 'content-type': 'application/json', ...(token && { authorization: 'Bearer ' + token }), ...headers },
    body: JSON.stringify(data) });
}

test('a cold import keeps the page and a selection separate, with one copy per learner', async t => {
  const a = await start(t);
  const b = await a.account('B');
  const first = await issue(a), second = await issue(a, 'B');
  const response = await post(a, first.token);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('access-control-allow-origin'), null);
  const result = await response.json();
  assert.deepEqual(Object.keys(result), ['documentId']);
  const { documentId } = result;
  const reading = '/api/reading/' + documentId;
  assert.deepEqual((await a.json(reading)).paragraphs, page.paragraphs.map((p, i) => ({ ...p, id: 'p' + (i + 1) })));
  assert.equal((await b.request(reading)).status, 404);
  const selection = { ...page, paragraphs: [{ text: '代码中的 \\u0000 和 𠮷' }] };
  const passage = await (await post(a, first.token, selection)).json();
  assert.notEqual(passage.documentId, documentId);
  assert.deepEqual(await a.json('/api/reading/' + passage.documentId), { paragraphs: [{ id: 'p1', ...selection.paragraphs[0] }] });
  const other = await (await post(a, second.token)).json();
  assert.notEqual(other.documentId, documentId);
  assert.equal((await a.request('/api/reading/' + other.documentId)).status, 404);
  const imported = async app => (await app.state()).reading.documents.filter(doc => doc.sourceUrl === 'https://example.org/river');
  const docs = await imported(a);
  assert.deepEqual(docs.map(doc => doc.id).sort(), [documentId, passage.documentId].sort());
  assert.ok(docs.every(doc => doc.title === page.title));
  assert.deepEqual((await imported(b)).map(doc => doc.id), [other.documentId]);
});

test('a lost reply, worker restart and concurrent retries reuse the durable reading', async t => {
  const app = await start(t);
  const { admin } = app.pools;
  const { token } = await issue(app);
  // Delay the worker so we can drop the client after admission and inspect the job.
  await admin.query(`update journal.settings set claim=$2,claim_until=now()+interval '1 minute'
    where learner_id=$1`, [app.ids.A, crypto.randomUUID()]);
  const controller = new AbortController();
  const reply = post(app, token, page, { accept: 'text/plain', 'x-forwarded-for': '192.0.2.1' }, controller.signal);
  const job = await eventually('committed import', async () => (await admin.query(
    'select * from journal.requests where learner_id=$1 and status is null', [app.ids.A])).rows[0]);
  assert.equal(job.path, path);
  assert.deepEqual(job.headers, { 'content-type': 'application/json' });
  assert.deepEqual(JSON.parse(job.payload), page);
  controller.abort();
  await assert.rejects(reply, { name: 'AbortError' });
  await admin.query('update journal.settings set claim=null,claim_until=null where learner_id=$1', [app.ids.A]);
  const saved = await eventually('saved without the client', async () => (await admin.query(
    'select id from journal.documents where learner_id=$1', [app.ids.A])).rows[0]);
  await app.restart('worker');
  const retry = { ...page, sourceUrl: 'https://example.org/river#end', title: '改了题目' };
  const replies = await Promise.all([post(app, token), post(app, token, retry)]);
  for (const response of replies) assert.deepEqual(await response.json(), { documentId: saved.id });
  assert.equal((await admin.query('select from journal.documents where learner_id=$1', [app.ids.A])).rowCount, 1);
});

test('Chrome gets the local reading limits and messages, independently of the smaller note limit', async t => {
  const app = await start(t);
  const { token } = await issue(app);
  const paragraphs = Array(2000).fill({ text: '汉'.repeat(60) });
  const full = await post(app, token, { ...page, paragraphs });
  assert.equal(full.status, 200);
  const { documentId } = await full.json();
  assert.deepEqual((await app.json('/api/reading/' + documentId)).paragraphs.map(p => p.text), paragraphs.map(p => p.text));
  for (const excess of [[{ text: '汉'.repeat(120001) }], [...paragraphs, { text: '一' }]]) {
    const response = await post(app, token, { ...page, paragraphs: excess });
    assert.equal(response.status, 413);
    assert.deepEqual(await response.json(), { error: 'Choose up to 2,000 paragraphs and 120,000 characters per reading.' });
  }
  const empty = await post(app, token, { ...page, paragraphs: [] });
  assert.equal(empty.status, 422);
  assert.deepEqual(await empty.json(), { error: 'No readable text was found on this page.' });
  const huge = await post(app, token, { ...page, paragraphs: [{ text: 'x'.repeat(1024 * 1024) }] });
  assert.equal(huge.status, 413);
  assert.deepEqual(await huge.json(), { error: 'Message too large. Send a shorter selection.' });
  assert.equal((await app.pools.admin.query('select from journal.documents')).rowCount, 1);
});

test('only a valid article connection can import, and the grant cannot read or write elsewhere', async t => {
  const app = await start(t);
  const { admin, migrator } = app.pools;
  const { id, token } = await issue(app);
  const chat = await createConnection(migrator, app.ids.A, 'save_learning_moment');
  const denied = async response => {
    assert.equal(response.status, 401);
    assert.equal(await response.text(), '');
  };
  for (const invalid of [undefined, 'malformed', newConnectionToken(), chat.token, await app.token('A')])
    await denied(await post(app, invalid));
  await denied(await post(app, token, page, { authorization: 'Basic ' + token }));
  const authorization = 'Bearer ' + token;
  await denied(await fetch(app.origin + '/api/tutor-mcp/moments', { method: 'POST', headers: { authorization } }));
  for (const url of ['/api/view', '/api/state', '/api/reading/after-the-show', '/api/operator/activity'])
    await denied(await app.request(url, { headers: { authorization } }));
  await denied(await app.request('/api/action', { method: 'POST', headers: { authorization } }));
  for (const extra of [{ learnerId: app.ids.B }, { learner_id: app.ids.B }, { operator: true }, { type: 'capture' },
    { title: 'bad\0' }, { paragraphs: [{ text: 'bad\ud800' }] }, { paragraphs: [{ text: 'one', learnerId: app.ids.B }] }])
    assert.equal((await post(app, token, { ...page, ...extra })).status, 400);
  for (const name of ['x-learner-id', 'x-journal-learner', 'x-journal-view', 'x-journal-session'])
    assert.equal((await post(app, token, page, { [name]: app.ids.B })).status, 400);
  assert.equal((await post(app, token, page, { 'content-type': 'text/plain' })).status, 415);
  await revokeConnection(migrator, app.ids.A, id);
  await denied(await post(app, token));
  const other = await issue(app, 'B');
  await setEnabled(migrator, app.ids.B, false);
  await denied(await post(app, other.token));
  assert.equal((await admin.query('select from journal.requests')).rowCount, 0);
  assert.equal((await admin.query('select from journal.documents')).rowCount, 0);
});

test('the Chrome origin exception covers only the exact import POST and never preflight', async t => {
  const app = await start(t);
  const { token } = await issue(app);
  const authorization = 'Bearer ' + token;
  for (const headers of [{}, { origin: 'null' }, { origin: 'https://example.org' }, { origin: origin + '.invalid' },
    { origin: 'chrome-extension://' + 'z'.repeat(32) }]) {
    assert.equal((await fetch(app.origin + path, { method: 'POST', headers: { authorization, ...headers } })).status, 403);
  }
  for (const [method, url] of [['OPTIONS', path], ['GET', path], ['POST', path + '?learnerId=' + app.ids.B],
    ['POST', path + '/'], ['POST', '/api/tutor-mcp/moments'], ['POST', '/api/action'], ['GET', '/api/state'], ['GET', '/']]) {
    const response = await app.request(url, { method, headers: { origin } });
    assert.equal(response.status, 403);
    assert.equal(response.headers.get('access-control-allow-origin'), null);
  }
  assert.equal((await app.request(path, { method: 'POST', body: JSON.stringify(page) })).status, 404);
  assert.equal((await app.pools.admin.query('select from journal.requests')).rowCount, 0);
});
