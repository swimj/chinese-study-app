import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable, Writable } from 'node:stream';
import test from 'node:test';
import { connectionTokenPattern, newConnectionToken, tokenHash } from '../../src/server/connection-token.ts';
import { hostedJournal } from '../../scenarios/setup/hosted.mjs';
import { savedRows, savedDetails } from '../../scenarios/setup/history.mjs';
import { eventually } from '../../scenarios/setup/journal.mjs';
import { runTutorMcp } from '../../src/tutor/tutor-mcp.ts';
import { setEnabled } from '../storage/admin.ts';
import { transaction } from '../storage/transaction.ts';
import { createConnection, revokeConnection } from '../storage/connections.ts';

const path = '/api/tutor-mcp/moments';
const operation = 'save_learning_moment';
const source = 'External tutor · ChatGPT';
const note = {
  title: 'Rain again', learnerQuote: '昨天再下雨了。', forms: ['再', '又'], explicitSave: true,
  difficulty: 'It rained again yesterday.', tutorFeedback: '昨天又下雨了。',
};
const start = t => hostedJournal(t, {}, undefined, { models: 'off' });
const issue = (app, who = 'A') => createConnection(app.pools.migrator, app.ids[who], operation);
function post(app, token, data, headers = {}) {
  return fetch(app.origin + path, { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(15000),
    headers: { 'content-type': 'application/json', ...(token && { authorization: 'Bearer ' + token }), ...headers },
    body: JSON.stringify(data) });
}

test('a cold hosted journal confirms the stdio save and reviews each kind of learning moment', async t => {
  const app = await start(t);
  const { token } = await issue(app);
  const dir = mkdtempSync(join(tmpdir(), 'journal-adapter-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const hostedFile = join(dir, 'tutor-hosted.credentials');
  writeFileSync(hostedFile, 'https://fixture.invalid\n' + token + '\n', { mode: 0o600 });
  const input = [
    note,
    { ...note, title: 'Same rain', learnerQuote: '昨天再下雨了？', forms: ['又', '再'] },
    { title: 'At the movies', forms: ['散场'], learnerQuote: 'What does 散场 mean in 散场以后?',
      difficulty: 'The meaning after a show.', explicitSave: false },
    { title: 'Following branches', forms: [], learnerQuote: 'I lose track in conditional sentences.',
      difficulty: 'Which situation leads to which result?', explicitSave: true },
    { title: 'A memory', forms: [], learnerQuote: 'Today I enjoyed a poem.',
      difficulty: 'Remember the moment.', explicitSave: true },
  ];
  const lines = input.map((args, id) => JSON.stringify({ jsonrpc: '2.0', method: 'tools/call', id,
    params: { name: operation, arguments: args } }) + '\n');
  let output = '';
  const sink = new Writable({ write(chunk, _, done) { output += chunk; done(); } });
  const sent = [];
  await runTutorMcp(Readable.from(lines), sink, { hostedFile }, async (url, init) => {
    // Replace only the TLS hop. Use the adapter's actual headers and body.
    assert.equal(url, 'https://fixture.invalid' + path);
    sent.push(JSON.parse(init.body));
    return fetch(app.origin + path, init);
  });
  assert.equal(sent.length, input.length);
  const replies = output.trim().split('\n').map(line => JSON.parse(line).result);
  assert.deepEqual(replies.map(r => r.content[0].text.split('\n').at(-1)),
    input.map(m => '✅ Saved to Mandarin Journal · ' + m.title));
  const { state, notes } = await eventually('reviews and word intake', async () => {
    const state = await app.state();
    if (!state.wordIntakes.some(w => w.status === 'ready')) return;
    const notes = (await savedDetails(app, state)).filter(n => n.context === source);
    return notes.length === 4 && notes.every(n => n.triage.status === 'done') && { state, notes };
  });
  const [rain, word, material, plain] = notes;
  assert.deepEqual([rain.id, word.id, material.id, plain.id], [sent[0].id, sent[2].id, sent[3].id, sent[4].id]);
  assert.ok(rain.detail.includes(note.learnerQuote) && rain.detail.includes(note.tutorFeedback));
  assert.deepEqual(rain.triage.corrections, ['又']);
  const { rows: [target] } = await app.pools.admin.query(
    'select correction_json from journal.targets where learner_id=$1 and form=$2', [app.ids.A, '又']);
  assert.equal(target.correction_json.eventId, rain.id);
  const intake = state.wordIntakes.find(w => w.externalNoteId === word.id);
  assert.deepEqual(word.triage.words, [{ form: '散场', intakeId: intake.id }]);
  assert.equal(intake.status, 'ready');
  assert.ok(material.triage.material);
  assert.deepEqual([plain.triage.words, plain.triage.corrections, plain.triage.material], [[], [], false]);
  assert.equal((await app.pools.admin.query('select from journal.receipts where learner_id=$1 and id=$2',
    [app.ids.A, sent[1].id])).rowCount, 1, 'a close match also has its own receipt');
});

test('the operator shows the secret once, limits grants and revokes just one binding', async t => {
  const app = await start(t);
  const { admin, web, worker, importer, name } = app.pools;
  const command = (...args) => spawnSync(process.execPath, ['hosted/operator.ts', 'connection', ...args], {
    encoding: 'utf8', env: { JOURNAL_SOCKET: process.env.JOURNAL_TEST_SOCKET, JOURNAL_DATABASE: name,
      JOURNAL_DB_PASSWORD: 'synthetic' },
  });
  assert.notEqual(command('create', app.ids.A, 'read').status, 0);
  const created = command('create', app.ids.A, operation);
  assert.equal(created.status, 0);
  const [label, token, extra] = created.stdout.trim().split('\n');
  assert.ok(connectionTokenPattern.test(token) && !extra && !created.stderr);
  const id = label.split(' ')[1];
  const other = await issue(app);
  const article = command('create', app.ids.A, 'import_article');
  assert.equal(article.status, 0);
  const [articleLabel, articleToken, extraLine] = article.stdout.trim().split('\n');
  assert.ok(connectionTokenPattern.test(articleToken) && !extraLine && !article.stderr);
  const articleId = articleLabel.split(' ')[1];
  const list = () => {
    const result = command('list', app.ids.A);
    assert.equal(result.status, 0);
    assert.ok(!result.stderr && [token, other.token, articleToken].every(secret => !result.stdout.includes(secret)));
    return JSON.parse(result.stdout);
  };
  assert.deepEqual(list().map(row => [row.id, row.operation, row.revoked_at]), [
    [id, operation, null], [other.id, operation, null], [articleId, 'import_article', null],
  ]);
  const stored = (await admin.query('select * from control.connections where id=$1', [id])).rows[0];
  assert.ok(!JSON.stringify(stored).includes(token) && stored.token_hash.equals(tokenHash(token)));
  assert.equal((await web.query('select * from journal.resolve_connection($1,$2)', [stored.token_hash, 'read'])).rowCount, 0);
  for (const pool of [web, worker, importer])
    await assert.rejects(pool.query('select * from control.connections'), { code: '42501' });
  for (const pool of [worker, importer])
    await assert.rejects(pool.query('select * from journal.resolve_connection(null,null)'), { code: '42501' });
  assert.notEqual(command('revoke', app.ids.B, id).status, 0);
  assert.equal((await post(app, token, { ...note, id: randomUUID() })).status, 200);
  const revoked = command('revoke', app.ids.A, id);
  assert.equal(revoked.status, 0);
  assert.ok(!revoked.stdout && !revoked.stderr && list()[0].revoked_at);
  assert.equal((await post(app, token, { ...note, id: randomUUID() })).status, 401);
  assert.equal((await post(app, other.token, { ...note, id: randomUUID() })).status, 200);
  assert.equal(command('revoke', app.ids.A, articleId).status, 0);
  assert.ok(list()[2].revoked_at);
  assert.equal((await app.request('/api/view')).status, 200);
});

test('only a scoped credential can post a strict note, with no path back to journal reads or other writes', async t => {
  const app = await start(t);
  const { id, token } = await issue(app);
  const data = { id: randomUUID(), ...note };
  const denied = async response => {
    assert.equal(response.status, 401);
    assert.equal(await response.text(), '');
  };
  for (const invalid of [undefined, 'malformed', newConnectionToken(), await app.token('A')])
    await denied(await post(app, invalid, data));
  await denied(await post(app, token, data, { authorization: 'Basic ' + token }));
  assert.equal((await app.request(path, { method: 'POST', body: JSON.stringify(data) })).status, 404);
  await app.act({ type: 'externalLearningMoment', ...data }, 403);
  for (const url of ['/api/state', '/api/view', '/api/operator/activity', path])
    assert.equal((await app.request(url, { headers: { authorization: 'Bearer ' + token } })).status, 401);
  for (const url of ['/api/action', '/api/extension/import', path])
    assert.equal((await app.request(url, { method: 'POST', headers: { authorization: 'Bearer ' + token } })).status, 401);
  for (const extra of [{ learnerId: app.ids.B }, { learner_id: app.ids.B }, { operator: true }, { type: 'capture' },
    { title: 'bad\0' }, { forms: ['bad\ud800'] }, { learnerQuote: '' }])
    assert.equal((await post(app, token, { ...data, ...extra })).status, 400);
  for (const header of ['x-learner-id', 'x-journal-learner', 'x-journal-view', 'x-journal-session'])
    assert.equal((await post(app, token, data, { [header]: app.ids.B })).status, 400);
  assert.equal((await post(app, token, data, { 'content-type': 'text/plain' })).status, 415);
  assert.equal((await post(app, token, { ...data, title: 'x'.repeat(65536) })).status, 413);
  await revokeConnection(app.pools.migrator, app.ids.A, id);
  await denied(await post(app, token, data));
  assert.deepEqual(savedRows(await app.state()), []);
  assert.deepEqual(savedRows(await (await app.account('B')).state()), []);
  assert.equal((await app.pools.admin.query('select from journal.receipts where id=$1', [data.id])).rowCount, 0);
});

test('two tokens bind the same request ID to separate learners, including after a lost reply and worker restart', async t => {
  const gate = Promise.withResolvers();
  const decision = { externalTriage: { words: [], corrections: [], material: false, reason: 'Kept for context.' } };
  let firstReview = true;
  const app = await hostedJournal(t, { externalTriage: () => {
    if (!firstReview) return decision;
    firstReview = false;
    return gate.promise;
  } });
  const b = await app.account('B');
  const first = await issue(app), second = await issue(app, 'B');
  const id = randomUUID();
  const amber = { id, ...note, title: 'AMBER' }, blue = { id, ...note, title: 'BLUE' };
  const aReply = await post(app, first.token, amber);
  assert.equal(aReply.status, 200);
  await aReply.body.cancel();
  await eventually('background review started', () => app.calls('externalTriage').length);
  assert.equal((await savedDetails(app, await app.state()))[0].triage.status, 'pending');
  assert.deepEqual(await (await post(app, second.token, blue)).json(), { id });
  await app.restart('worker');
  gate.resolve(decision);
  // Past the similarity window, only the durable receipt can prevent another note.
  await app.at('2026-02-10T16:00:00Z');
  assert.deepEqual(await (await post(app, first.token, amber)).json(), { id });
  assert.equal((await post(app, first.token, blue)).status, 409);
  for (const [learner, title] of [[app, amber.title], [b, blue.title]]) {
    const saved = await eventually('resumed review', async () => {
      const saved = await savedDetails(learner, await learner.state());
      return saved[0]?.triage.status === 'done' && saved;
    });
    assert.deepEqual(saved.map(n => n.title), [title]);
  }
  await setEnabled(app.pools.migrator, app.ids.A, false);
  const disabled = await post(app, first.token, { ...amber, id: randomUUID() });
  assert.equal(disabled.status, 401);
  assert.equal(await disabled.text(), '');
  assert.equal((await post(app, second.token, blue)).status, 200);
});

test('revocation after lookup but before admission prevents the save', async t => {
  const app = await start(t);
  const { token, id } = await issue(app);
  const { admin, migrator } = app.pools;
  let reply;
  await transaction(admin, async db => {
    await db.query('select from control.learners where learner_id=$1 for update', [app.ids.A]);
    reply = post(app, token, { ...note, id: randomUUID() });
    await eventually('web waiting for the learner lock', async () => (await admin.query(`
      select from pg_stat_activity where datname=current_database() and usename='journal_web'
        and query like 'select journal.authorize%' and wait_event_type='Lock'`)).rowCount);
    await revokeConnection(migrator, app.ids.A, id);
  });
  assert.equal((await reply).status, 401);
  assert.equal((await admin.query('select from journal.requests')).rowCount, 0);
  assert.deepEqual(savedRows(await app.state()), []);
});

test('a queued save contains no credential and survives revocation, but its reply is withheld', async t => {
  const app = await start(t);
  const { id, token } = await issue(app);
  const data = { id: randomUUID(), ...note };
  const { admin, migrator } = app.pools;
  // Hold off discovery until the request can be inspected and the token revoked.
  await admin.query(`update journal.settings set claim=$2,claim_until=now()+interval '1 minute'
    where learner_id=$1`, [app.ids.A, randomUUID()]);
  const reply = post(app, token, data, { accept: 'text/plain', 'x-forwarded-for': '192.0.2.1' });
  const row = await eventually('committed request', async () => (await admin.query(
    'select * from journal.requests where learner_id=$1 and status is null', [app.ids.A])).rows[0]);
  assert.equal(row.path, path);
  assert.deepEqual(row.headers, { 'content-type': 'application/json' });
  assert.deepEqual(JSON.parse(row.payload), data);
  await revokeConnection(migrator, app.ids.A, id);
  assert.equal((await reply).status, 401);
  await admin.query('update journal.settings set claim=null,claim_until=null where learner_id=$1', [app.ids.A]);
  await app.restart('worker');
  assert.deepEqual((await savedDetails(app, await app.state())).map(n => n.id), [data.id]);
});
