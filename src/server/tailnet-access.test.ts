import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { cpSync, globSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { after, before, test, type TestContext } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import type { z } from 'zod';
import type { learningMomentSchema } from '../tutor/external-learning-moment.ts';
import { readJournal, type openJournal } from '../journal.ts';
import { maxAttachmentBytes } from '../storage/attachments.ts';
import { seedCatalogue } from '../../test/queued.ts';
import { writeReleaseFixture } from '../../test/reader-release-fixture.ts';

const checkout = fileURLToPath(new URL('../../', import.meta.url));
const tailnetHost = 'journal-host.bird-tailnet.ts.net';
const tailnetOrigin = `https://${tailnetHost}`;

let root: string;
let app: string;
let tailscale: string;
before(() => {
  root = mkdtempSync(join(tmpdir(), 'journal-tailnet-'));
  app = join(root, 'checkout');
  // A disposable primary checkout exercises the real live-profile startup guard.
  // Copy only app inputs. The repository root can also hold private data.
  const inputs = ['src/**/*.ts', 'package.json', 'src/server/start-tutor-tunnel.zsh', 'public/*.{html,css,js}',
    'lookup-experiment/*.ts', 'lookup-experiment/*.sample.*'];
  for (const file of globSync(inputs, { cwd: checkout })) cpSync(join(checkout, file), join(app, file));
  writeReleaseFixture(join(app, 'language-assets'));
  symlinkSync(join(checkout, 'node_modules'), join(app, 'node_modules'));
  execFileSync('git', ['init', '-q', '--template=', app]);
  tailscale = join(root, 'tailscale');
  writeFileSync(tailscale, `#!/bin/sh
test "$TAILSCALE_BE_CLI" = 1 && test "$*" = 'status --json --peers=false' || exit 1
printf '%s\\n' "$TAILSCALE_TEST_STATUS"
`, { mode: 0o755 });
  mkdirSync(join(app, '.local'));
  writeFileSync(join(app, '.local', 'live-copy.sqlite'), '');
});
after(() => rmSync(root, { recursive: true, force: true }));

async function freePort() {
  const socket = createServer();
  socket.listen(0, '127.0.0.1');
  await once(socket, 'listening');
  const address = socket.address();
  assert.ok(address && typeof address !== 'string');
  const { port } = address;
  socket.close();
  await once(socket, 'close');
  return port;
}

async function start(t: TestContext, profile: 'live' | 'fixture' | 'copy', cli: string, status: string, extensionToken?: string, wireLog = false) {
  const port = await freePort();
  const server = spawn(process.execPath, ['src/server/server.ts'], {
    cwd: app,
    env: {
      PATH: process.env.PATH,
      JOURNAL_HOME: root,
      JOURNAL_PORT: String(port),
      JOURNAL_PROFILE: profile,
      JOURNAL_TAILSCALE_BIN: cli,
      JOURNAL_EXTENSION_TOKEN: extensionToken,
      JOURNAL_WIRE_LOG: wireLog ? '1' : undefined,
      TAILSCALE_TEST_STATUS: status,
    },
  });
  const exited = once(server, 'exit');
  const stop = async () => { server.kill(); await exited; };
  t.after(stop);
  let stdout = '';
  let stderr = '';
  server.stdout.setEncoding('utf8').on('data', chunk => { stdout += chunk; });
  server.stderr.setEncoding('utf8').on('data', chunk => { stderr += chunk; });
  const started = new Promise<void>((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error(`Journal startup timed out. ${stderr}`)), 10_000);
    const check = () => {
      if (!stdout.includes(`tutor · http://127.0.0.1:${port}`)) return;
      clearTimeout(timeout);
      resolve();
    };
    server.stdout.on('data', check);
    server.once('exit', code => {
      clearTimeout(timeout);
      reject(new Error(`Journal exited with code ${code}. ${stderr}`));
    });
    server.once('error', reject);
  });
  await started;
  return { port, get stdout() { return stdout; }, get stderr() { return stderr; }, stop };
}

function journalRequest(port: number, host: string, path: string, options: {
  origin?: string; authorization?: string; forwardedHost?: string; payload?: unknown; method?: string;
  bytes?: Buffer; contentType?: string;
} = {}) {
  return new Promise<{ status: number; text: string }>((resolve, reject) => {
    const { origin, authorization, forwardedHost, payload, bytes, contentType } = options;
    const req = request({
      hostname: '127.0.0.1',
      port,
      method: options.method ?? (payload === undefined && bytes === undefined ? 'GET' : 'POST'),
      path,
      headers: {
        Host: host,
        ...(origin !== undefined ? { Origin: origin } : {}),
        ...(forwardedHost ? { 'X-Forwarded-Host': forwardedHost, 'X-Forwarded-Proto': 'https' } : {}),
        ...(authorization !== undefined ? { Authorization: authorization } : {}),
        ...(contentType || payload !== undefined ? { 'Content-Type': contentType ?? 'application/json' } : {}),
      },
    }, res => {
      let text = '';
      res.setEncoding('utf8').on('data', chunk => { text += chunk; });
      res.on('end', () => resolve({ status: res.statusCode ?? 0, text }));
      res.on('error', reject);
    });
    req.setTimeout(3000, () => req.destroy(new Error('Journal request timed out.')));
    req.on('error', reject);
    if (bytes) req.write(bytes);
    req.end(JSON.stringify(payload));
  });
}

async function send(port: number, host: string, options: { origin?: string; write?: boolean; forwardedHost?: string } = {}) {
  const payload = options.write ? { id: randomUUID(), type: 'timeZone', timeZone: 'UTC' } : undefined;
  return (await journalRequest(port, host, options.write ? '/api/action' : '/', { ...options, payload })).status;
}

const running = (name: string) => JSON.stringify({ BackendState: 'Running', Self: { DNSName: name } });

test('live startup pairs the tunnel to its own journal and local study survives a tunnel failure', {
  skip: spawnSync('zsh', ['--version']).status !== 0 && 'tutor tunnel requires zsh',
  timeout: 30_000,
}, async t => {
  const dir = mkdtempSync(join(root, 'paired-'));
  const config = join(dir, 'mandarin-journal');
  mkdirSync(config);
  const credentials = join(config, 'tutor-tunnel.credentials');
  writeFileSync(credentials, 'test-tunnel\ntest-key\n', { mode: 0o600 });
  const fakeClient = join(dir, 'tunnel-client');
  const pidFile = join(dir, 'tunnel-pids');
  const tunnelPids = () => readFileSync(pidFile, 'utf8').trim().split('\n').map(Number);
  writeFileSync(fakeClient, `#!/usr/bin/env node
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
assert.equal(process.env.CONTROL_PLANE_TUNNEL_ID, 'test-tunnel');
assert.equal(process.env.CONTROL_PLANE_API_KEY, 'test-key');
assert.equal(process.env.JOURNAL_PRIVATE_TEST_SETTING, undefined);
const args = process.argv.slice(2);
const command = args[args.indexOf('--mcp.command') + 1];
assert.ok(command.includes('JOURNAL_PORT=' + process.env.JOURNAL_PORT + ' node src/tutor/tutor-mcp.ts'));
assert.equal(process.cwd(), fs.realpathSync(process.env.EXPECTED_CHECKOUT));
fs.appendFileSync(process.env.TEST_TUNNEL_PIDS, process.pid + '\\n');
console.log('test-client stdout');
console.error('test-client stderr');
const health = http.createServer((req, res) => {
  assert.equal(req.url, '/health/control-plane');
  res.end(JSON.stringify({ schema_version: 1, component: 'control-plane', status: 'ok', state: 'polling' }));
});
health.listen(0, '127.0.0.1', () => {
  fs.writeFileSync(args[args.indexOf('--health.url-file') + 1], 'http://127.0.0.1:' + health.address().port);
});
`, { mode: 0o755 });
  writeFileSync(join(app, '.env'), 'JOURNAL_PRIVATE_TEST_SETTING=journal-only\n');
  t.after(() => rmSync(join(app, '.env'), { force: true }));
  const port = await freePort();
  function launch() {
    const child = spawn(process.execPath, ['src/server/start-live.ts'], { cwd: app, env: {
      PATH: process.env.PATH, HOME: dir, XDG_CONFIG_HOME: dir, JOURNAL_HOME: dir,
      JOURNAL_LANGUAGE_RELEASE: 'seed', JOURNAL_DEMO: '1', JOURNAL_TAILSCALE_BIN: tailscale,
      JOURNAL_PORT: String(port), JOURNAL_TUNNEL_CLIENT_BIN: fakeClient, EXPECTED_CHECKOUT: app,
      TEST_TUNNEL_PIDS: pidFile,
    } });
    const exited = once(child, 'close');
    t.after(async () => { child.kill(); await exited; });
    let log = '';
    child.stdout.on('data', data => { log += data; });
    child.stderr.on('data', data => { log += data; });
    async function waitFor(text: string) {
      const until = Date.now() + 10_000;
      while (!log.includes(text) && Date.now() < until && child.exitCode === null) await delay(25);
      assert.ok(log.includes(text), log);
    }
    return { child, exited, waitFor, get log() { return log; } };
  }
  const first = launch();
  await first.waitFor('Journal ready · ChatGPT connected');
  assert.doesNotMatch(first.log, /test-client (stdout|stderr)/);
  const occupied = launch();
  assert.notEqual((await occupied.exited)[0], 0);
  assert.match(occupied.log, /EADDRINUSE/);
  assert.equal(tunnelPids().length, 1);
  process.kill(tunnelPids()[0], 'SIGTERM');
  await first.waitFor('Journal ready · ChatGPT disconnected');
  assert.equal((await fetch('http://127.0.0.1:' + port + '/')).status, 200);
  first.child.kill('SIGINT');
  await first.exited;
  const second = launch();
  await second.waitFor('Journal ready · ChatGPT connected');
  const [, tunnelPid] = tunnelPids();
  second.child.kill('SIGTERM');
  await second.exited;
  assert.throws(() => process.kill(tunnelPid, 0), { code: 'ESRCH' });
  rmSync(credentials);
  const local = launch();
  await local.waitFor('ChatGPT tunnel not configured');
  assert.equal((await fetch('http://127.0.0.1:' + port + '/')).status, 200);
  assert.equal(tunnelPids().length, 2);
});

test('JSON negotiates compression for state and errors and reports its encoded length', async t => {
  const { port } = await start(t, 'copy', tailscale, '');
  const url = 'http://127.0.0.1:' + port;
  for (const [accept, encoding] of [
    ['gzip, br', 'br'], ['gzip', 'gzip'], ['br;q=0, gzip', 'gzip'],
    ['identity', null], ['*;q=0.5, br;q=0', 'gzip'],
  ] as const) {
    const response = await fetch(url + '/api/state', { headers: { 'Accept-Encoding': accept } });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('vary'), 'Accept-Encoding');
    assert.equal(response.headers.get('content-encoding'), encoding);
    const text = await response.text();
    assert.ok(JSON.parse(text).practice);
    const length = Number(response.headers.get('content-length'));
    if (encoding) assert.ok(length > 0 && length < Buffer.byteLength(text));
    else assert.equal(length, Buffer.byteLength(text));
  }
  const missing = await fetch(url + '/api/missing', { headers: { 'Accept-Encoding': 'br' } });
  assert.equal(missing.status, 404);
  assert.equal(missing.headers.get('content-encoding'), 'br');
  assert.equal((await missing.json()).error, 'Page not found.');
});

test('retired controls cannot change the journal or claim a receipt', async t => {
  const { port } = await start(t, 'copy', tailscale, '');
  const db = new DatabaseSync(join(app, '.local', 'live-copy.sqlite'), { readOnly: true });
  t.after(() => db.close());
  const snapshot = () => db.prepare('SELECT body, revision, (SELECT count(*) FROM receipts) AS receipts FROM journal').get();
  const before = snapshot();
  for (const action of [
    { type: 'settings', pictures: 'normal' },
    { type: 'mediaReaction', mediaId: 'old', reaction: 'keep' },
    { type: 'mediaReaction', mediaId: 'old', reaction: 'notForMe' },
    { type: 'deletePiece', kind: 'media', pieceId: 'old' },
    { type: 'deletePiece', kind: 'saved', pieceId: 'old' },
    { type: 'boardGroup', key: 'chat:old', disposition: 'archived' },
    { type: 'boardGroup', key: 'chat:old', disposition: 'deleted' },
  ]) {
    const response = await journalRequest(port, '127.0.0.1:' + port, '/api/action', { payload: { id: randomUUID(), ...action } });
    assert.equal(response.status, 400);
  }
  assert.deepEqual(snapshot(), before);
});

test('practice actions and revision polls return only the displayed exercise and relevant attempts', async t => {
  const { port } = await start(t, 'copy', tailscale, '');
  const host = '127.0.0.1:' + port;
  type Journal = ReturnType<typeof openJournal>;
  type View = NonNullable<ReturnType<Journal['getPractice']>>;
  const request = (path: string, payload?: unknown) => journalRequest(port, host, path, { payload });
  async function compact(path: string, payload?: unknown): Promise<View> {
    const response = await request(path, payload);
    assert.equal(response.status, 200, response.text);
    const view: View = JSON.parse(response.text);
    assert.deepEqual(Object.keys(view).sort(), ['attempts', 'notice', 'observations', 'practice', 'revision']);
    return view;
  }
  const full = JSON.parse((await request('/api/state')).text);
  assert.ok(!('pending' in full));
  assert.ok(!('historyExchanges' in full) && !('historyWords' in full) && !('saved' in full) && !('activity' in full));
  assert.deepEqual(await request('/api/history?progress=' + full.history.revision), { status: 304, text: '' });
  assert.equal((await request('/api/history?learnerId=foreign')).status, 400);
  assert.equal(typeof full.practiceRevision, 'number');
  const thread = await request('/api/action', { id: randomUUID(), type: 'newThread', title: 'Afternoon chat' });
  assert.equal(thread.status, 200);
  const afterThread = JSON.parse(thread.text);
  assert.ok(afterThread.revision > full.revision);
  assert.equal(afterThread.practiceRevision, full.practiceRevision);
  assert.deepEqual(await request('/api/practice?revision=' + full.practiceRevision), { status: 304, text: '' });
  assert.equal((await request('/api/practice?revision=bad')).status, 400);
  seedCatalogue(join(app, '.local', 'live-copy.sqlite'));
  const startSession = await request('/api/action', { id: randomUUID(), type: 'practice', mode: 'Daily mix' });
  assert.ok(JSON.parse(startSession.text).reading);
  const before = await compact('/api/practice?revision=' + full.practiceRevision);
  const card = before.practice.card!;
  const reveal = { id: randomUUID(), type: 'reveal', cardId: card.id };
  const receipt = '/api/practice?committed=' + reveal.id;
  assert.equal((await request('/api/practice?committed=')).status, 400);
  assert.equal((await request(receipt + '&revision=0')).status, 400);
  assert.deepEqual(JSON.parse((await request(receipt)).text), { committed: false });
  const shown = await compact('/api/action', reveal);
  assert.ok(shown.revision > before.revision);
  assert.equal(shown.practice.result?.hook?.status, 'pending');
  assert.deepEqual(shown.attempts.map(attempt => attempt.id), [reveal.id]);

  let updated = shown;
  for (let i = 0; i < 100 && updated.practice.result?.hook?.status === 'pending'; i++) {
    await new Promise(resolve => setTimeout(resolve, 10));
    const response = await request('/api/practice?revision=' + updated.revision);
    if (response.status === 304) continue;
    assert.equal(response.status, 200);
    updated = JSON.parse(response.text);
  }
  assert.equal(updated.practice.result?.hook?.status, 'ready');
  assert.ok(updated.revision > shown.revision);

  const skipped = await compact('/api/action', { id: randomUUID(), type: 'skipForToday', cardId: card.id, ...updated.practice.skipItems[0] });
  assert.equal(skipped.notice, 'Skipped for today.');
  const next = await compact('/api/action', { id: randomUUID(), type: 'next', cardId: card.id });
  const second = next.practice.card!;
  assert.notEqual(second.id, card.id);
  const answer = { id: randomUUID(), type: 'answer', cardId: second.id, answer: second.choices[0] };
  const answered = await compact('/api/action', answer);
  assert.deepEqual(answered.attempts.map(attempt => attempt.id), [answer.id]);
  const historical = await compact('/api/practice?attemptId=' + reveal.id);
  assert.deepEqual(historical.attempts.map(attempt => attempt.id), [reveal.id, answer.id]);
  assert.equal(historical.attempts[0].result.hook?.status, 'ready');
  const final = JSON.parse((await request('/api/state')).text);
  assert.deepEqual(historical.practice, final.practice);
  assert.deepEqual(final.attempts, answered.attempts);
  assert.equal(final.revision - final.practiceRevision, afterThread.revision - afterThread.practiceRevision,
    'the practice session, reveal hook, skip and rule answer all left the journal blob alone');

  const db = new DatabaseSync(join(app, '.local', 'live-copy.sqlite'), { readOnly: true });
  t.after(() => db.close());
  const evidence = () => db.prepare(`SELECT revision, body, (SELECT revision FROM practice_state) AS practiceRevision,
    (SELECT count(*) FROM events) AS events,
    (SELECT count(*) FROM judgments) AS judgments FROM journal`).get();
  const beforeLookup = evidence();
  assert.deepEqual(JSON.parse((await request(receipt)).text), { committed: true });
  const shell = JSON.parse((await request('/api/state?view=attempt')).text);
  assert.deepEqual(shell.practice, historical.practice);
  assert.deepEqual(shell.attempts, [], 'the bookmarked page fetches its own attempt');
  const staleTab = await request('/api/action', { id: randomUUID(), type: 'practice', mode: 'Past mistakes' });
  assert.equal(staleTab.status, 400);
  const page = async (id: string) => {
    const response = await request('/api/practice/attempt?attemptId=' + id);
    assert.equal(response.status, 200);
    return JSON.parse(response.text);
  };
  assert.deepEqual(await page(reveal.id), { revision: shell.practiceRevision, attempt: historical.attempts[0] });
  assert.deepEqual(await page(answer.id), { revision: shell.practiceRevision, attempt: historical.attempts[1] });
  assert.equal((await request('/api/practice/attempt')).status, 400);
  assert.equal((await request('/api/practice/attempt?attemptId=missing')).status, 404);
  assert.deepEqual(evidence(), beforeLookup, 'lookup and a stale tab preserve the journal, session, events and judgments');

  const flag = { id: randomUUID(), type: 'flagExercise', attemptId: reveal.id };
  const flagged = await compact('/api/action', flag);
  assert.deepEqual(flagged.attempts.map(a => a.id), [reveal.id, answer.id]);
  assert.ok(flagged.attempts[0].flagged);
  assert.equal(flagged.attempts[1].flagged, undefined);

  const remove = { id: randomUUID(), type: 'withdrawAdmission', cardId: second.id };
  const removed = await compact('/api/action', remove);
  assert.equal(removed.practice.undoRemoval?.withdrawalId, remove.id);
  assert.deepEqual(removed.attempts.map(a => a.id), [answer.id]);
  const undo = { id: randomUUID(), type: 'undoAdmissionWithdrawal', withdrawalId: remove.id };
  const restored = await compact('/api/action', undo);
  assert.equal(restored.practice.undoRemoval, null);
  const wrapped = await compact('/api/action', { id: randomUUID(), type: 'wrapPractice', sessionId: restored.practice.session!.id });
  const afterWrap = evidence();
  for (const action of [remove, undo, flag]) {
    const replay = await compact('/api/action', action);
    assert.equal(replay.revision, wrapped.revision);
    assert.deepEqual(replay.practice, wrapped.practice);
    if (action === flag) assert.deepEqual(replay.attempts[0], flagged.attempts[0]);
  }
  assert.deepEqual(evidence(), afterWrap, 'retries return the current deck without duplicating learning events');
});

test('stdio saves distinct tutoring examples and keeps one note and activity entry per example', async t => {
  const { port } = await start(t, 'fixture', tailscale, '');
  const host = '127.0.0.1:' + port;
  const path = '/api/tutor-mcp/moments';
  const moment = {
    title: 'Repeated rain',
    forms: ['又', '再'],
    learnerQuote: 'Yesterday it rained again. 昨天再下雨了?',
    difficulty: 'Choosing 又 for a repeat that already happened.',
    explicitSave: false,
    tutorFeedback: '昨天又下雨了 uses 又 for something that happened again.',
  } satisfies z.input<typeof learningMomentSchema>;
  const payload = { id: randomUUID(), ...moment };
  assert.equal((await journalRequest(port, host, path, { origin: 'http://' + host, payload })).status, 403);
  assert.equal((await journalRequest(port, host, path, { forwardedHost: tailnetHost, payload })).status, 403);
  assert.equal((await journalRequest(port, host, path, { payload: { ...payload, history: true } })).status, 400);
  assert.equal((await journalRequest(port, host, '/api/action', { payload: { ...payload, type: 'externalLearningMoment' } })).status, 403);

  type JournalView = ReturnType<ReturnType<typeof openJournal>['get']>;
  async function readState(): Promise<Pick<JournalView, 'activity' | 'saved' | 'wordIntakes'>> {
    const response = await journalRequest(port, host, '/api/state');
    assert.equal(response.status, 200);
    const state = JSON.parse(response.text);
    assert.ok(state.history && !('saved' in state) && !('activity' in state));
    return readJournal(join(app, '.local', 'fixture.sqlite')).view;
  }
  const before = await readState();
  const source = 'External tutor · ChatGPT';
  const duplicate = {
    ...moment,
    title: 'Another title for the rain example',
    forms: ['再', '又'],
    learnerQuote: 'Yesterday it rained again。昨天再下雨了？',
    tutorFeedback: 'The rain had already happened, so use 又.',
  };
  const distinct = {
    title: 'Repeated missed bus',
    forms: moment.forms,
    learnerQuote: 'She missed the bus again. 她再错过公交车了?',
    difficulty: moment.difficulty,
    explicitSave: moment.explicitSave,
  } satisfies z.input<typeof learningMomentSchema>;
  const ids = ['rain', 'rain-retry', 'bus'];
  const examples = [moment, duplicate, distinct];
  const input = examples.map((args, index) => JSON.stringify({
    jsonrpc: '2.0', id: ids[index], method: 'tools/call',
    params: { name: 'save_learning_moment', arguments: args },
  }) + '\n').join('');
  const response = execFileSync(process.execPath, ['src/tutor/tutor-mcp.ts'], {
    cwd: app, env: { PATH: process.env.PATH, JOURNAL_PORT: String(port) }, timeout: 15_000, encoding: 'utf8', input,
  });
  const replies = response.trimEnd().split('\n').map(line => JSON.parse(line));
  assert.deepEqual(replies.map(reply => reply.id), ids);
  for (const [index, reply] of replies.entries()) {
    assert.ok(!reply.result.isError);
    assert.ok(reply.result.content[0].text.split('\n').includes(`✅ Saved to Mandarin Journal · ${examples[index].title}`));
  }
  const { saved, activity, wordIntakes } = await readState();
  const notes = saved.filter(note => note.source === source);
  assert.deepEqual(notes.map(({ kind, title }) => ({ kind, title })), [
    { kind: 'Note', title: moment.title }, { kind: 'Note', title: distinct.title },
  ]);
  for (const [note, example] of [[notes[0], moment], [notes[1], distinct]] as const) {
    assert.ok(note.detail.includes(example.learnerQuote));
    assert.ok(note.detail.includes(example.difficulty));
    if ('tutorFeedback' in example) assert.ok(note.detail.includes(example.tutorFeedback));
  }
  assert.deepEqual(activity.filter(entry => entry.source === source).map(entry => entry.text), [
    'Saved note · ' + moment.title, 'Saved note · ' + distinct.title,
  ]);
  assert.deepEqual(wordIntakes, before.wordIntakes);
});

test('only an authenticated extension can post a rendered reading on an allowed host', async t => {
  const token = randomUUID();
  const port = (await start(t, 'live', tailscale, running(tailnetHost), token)).port;
  const path = '/api/extension/import';
  const origin = 'chrome-extension://' + 'a'.repeat(32);
  const authorization = 'Bearer ' + token;
  const payload = { sourceUrl: 'https://example.org/chapter', title: '新的一天', paragraphs: [{ text: '文章。' }] };
  const valid = { origin, authorization, payload };
  const post = (options: Parameters<typeof journalRequest>[3]) => journalRequest(port, tailnetHost, path, options);
  for (const badToken of [undefined, 'Bearer wrong', token]) {
    const denied = await post({ ...valid, authorization: badToken });
    assert.equal(denied.status, 403);
    assert.match(JSON.parse(denied.text).error, /token/);
  }
  for (const otherOrigin of [undefined, 'null', tailnetOrigin, 'https://example.org', origin + '.invalid'])
    assert.equal((await post({ ...valid, origin: otherOrigin })).status, 403);
  for (const [method, route] of [
    ['GET', path], ['GET', '/api/state'], ['GET', '/'], ['POST', '/api/action'], ['POST', '/api/reader-lookup'],
  ]) assert.equal((await journalRequest(port, tailnetHost, route, {
    ...valid, method, payload: method === 'GET' ? undefined : payload,
  })).status, 403, method + ' ' + route);
  assert.equal((await journalRequest(port, 'other.host', path, valid)).status, 403);
  assert.equal((await post({ ...valid, payload: { type: 'timeZone', timeZone: 'UTC' } })).status, 400);
  assert.equal((await post({ ...valid, payload: { ...payload, paragraphs: [] } })).status, 422);
  assert.equal((await post({ ...valid, payload: { ...payload, paragraphs: [{ text: '字'.repeat(120001) }] } })).status, 413);
  const imported = await post(valid);
  assert.equal(imported.status, 200);
  const { documentId } = JSON.parse(imported.text);
  assert.equal(typeof documentId, 'string');
  assert.deepEqual(JSON.parse(imported.text), { documentId });
  assert.deepEqual(await post(valid), imported);
  const state = await journalRequest(port, tailnetHost, '/api/state');
  assert.equal(state.status, 200);
  const documents = JSON.parse(state.text).reading.documents;
  assert.equal(documents.find((doc: { id: string }) => doc.id === documentId).title, payload.title);
  assert.ok(documents.every((doc: object) => !('paragraphs' in doc)));
  assert.ok(!state.text.includes(payload.paragraphs[0].text));
  const detail = await journalRequest(port, tailnetHost, '/api/reading/' + documentId);
  assert.equal(detail.status, 200);
  assert.deepEqual(JSON.parse(detail.text), { paragraphs: [{ id: 'p1', text: payload.paragraphs[0].text }] });
  const preview = await journalRequest(port, tailnetHost, '/api/reading/' + documentId + '?preview=p1');
  assert.equal(JSON.parse(preview.text).excerpt, payload.paragraphs[0].text);
  assert.equal((await journalRequest(port, tailnetHost, '/api/reading/missing')).status, 404);
  assert.equal(await send(port, tailnetHost, { origin: tailnetOrigin, write: true }), 200);

  const disabled = await start(t, 'fixture', tailscale, '');
  assert.equal((await journalRequest(disabled.port, 'localhost:' + disabled.port, path, valid)).status, 403);
});

test('the live server discovers its HTTPS host and enforces the matching origin', async t => {
  const { port, stdout } = await start(t, 'live', tailscale, running(`${tailnetHost.toUpperCase()}.`));
  const localHost = `localhost:${port}`;
  const localOrigin = `http://${localHost}`;
  assert.ok(stdout.includes(tailnetOrigin));
  const pinned = JSON.parse(readFileSync(join(app, 'language-assets/releases/index.json'), 'utf8'));
  assert.ok(stdout.includes('language release ' + pinned.default + ' · SHA-256 '));
  assert.equal(await send(port, tailnetHost), 200);
  assert.equal(await send(port, tailnetHost, { origin: tailnetOrigin, write: true }), 200);
  assert.equal(await send(port, localHost), 200);
  assert.equal(await send(port, localHost, { origin: localOrigin, write: true }), 200);
  assert.equal(await send(port, `127.0.0.1:${port}`), 200);
  assert.equal(await send(port, tailnetHost, { origin: `http://${tailnetHost}`, write: true }), 403);
  assert.equal(await send(port, localHost, { origin: tailnetOrigin, write: true }), 403);
  assert.equal(await send(port, tailnetHost, { origin: 'null', write: true }), 403);
  assert.equal(await send(port, `${tailnetHost}.invalid`, { forwardedHost: tailnetHost }), 403);
});

test('missing CLI, an invalid MagicDNS name, and an offline node fall back to loopback', async t => {
  const discoveryFailures = [
    { cli: join(root, 'missing-tailscale'), status: '' },
    { cli: tailscale, status: running(`https://${tailnetHost}/`) },
    { cli: tailscale, status: JSON.stringify({ BackendState: 'Stopped', Self: { DNSName: tailnetHost } }) },
  ];
  for (const { cli, status } of discoveryFailures) {
    await t.test(`fallback with ${basename(cli)} and status ${status || '(empty)'}`, async t => {
      const { port, stderr } = await start(t, 'live', cli, status);
      assert.match(stderr, /Using loopback access/);
      assert.equal(await send(port, `localhost:${port}`), 200);
      assert.equal(await send(port, tailnetHost), 403);
    });
  }
});

test('fixture and copy profiles stay loopback-only even when discovery would succeed', async t => {
  for (const profile of ['fixture', 'copy'] as const) {
    await t.test(profile, async t => {
      const { port, stdout } = await start(t, profile, tailscale, running(tailnetHost));
      assert.doesNotMatch(stdout, /Tailscale journal origin enabled/);
      assert.equal(await send(port, `localhost:${port}`), 200);
      assert.equal(await send(port, tailnetHost), 403);
    });
  }
});

test('screenshot files are private to a journal, validated, deduplicated and readable after restart', async t => {
  const server = await start(t, 'live', tailscale, running(tailnetHost), undefined, true);
  const { port } = server;
  const upload = '/api/attachments';
  const localHost = '127.0.0.1:' + port;
  const bytes = readFileSync(join(checkout, 'test/river-postcard.jpg'));
  const attachmentId = createHash('sha256').update(bytes).digest('hex');
  const image = upload + '/' + attachmentId;
  const files = join(root, 'live.sqlite.attachments');
  const post = (options: Parameters<typeof journalRequest>[3] = {}, host = tailnetHost) =>
    journalRequest(port, host, upload, { origin: tailnetOrigin, bytes, contentType: 'image/jpeg', ...options });
  const privateText = 'Private invalid upload';
  assert.equal((await post({ origin: 'https://other.example' })).status, 403);
  assert.equal((await post({}, 'not-the-journal.example')).status, 403);
  assert.equal((await post({ contentType: 'text/plain' })).status, 415);
  assert.equal((await post({ bytes: Buffer.from(privateText) })).status, 400);
  assert.equal((await post({ bytes: Buffer.concat([bytes.subarray(0, 80), bytes.subarray(-2)]) })).status, 400);
  assert.equal((await post({ bytes: Buffer.alloc(maxAttachmentBytes + 1) })).status, 413);
  assert.throws(() => statSync(files), { code: 'ENOENT' });

  writeFileSync(files, 'Blocked attachment directory.');
  const failed = await post();
  assert.equal(failed.status, 502);
  assert.ok(!failed.text.includes(files));
  assert.equal(readFileSync(files, 'utf8'), 'Blocked attachment directory.');
  rmSync(files);

  const uploads = await Promise.all([post(), post()]);
  for (const result of uploads) {
    assert.equal(result.status, 200, result.text);
    assert.deepEqual(JSON.parse(result.text), { attachmentId });
  }
  const filename = attachmentId + '.jpg';
  const before = statSync(join(files, filename));
  assert.equal((await post()).status, 200);
  assert.equal(statSync(join(files, filename)).ino, before.ino);
  assert.deepEqual(readdirSync(files), [filename]);

  assert.equal((await journalRequest(port, tailnetHost, image)).status, 200);
  assert.equal((await journalRequest(port, tailnetHost, image, { origin: 'https://other.example' })).status, 403);
  assert.equal((await journalRequest(port, 'not-the-journal.example', image)).status, 403);
  assert.equal((await journalRequest(port, localHost, upload + '/%2e%2e%2flive.sqlite')).status, 400);
  assert.equal((await journalRequest(port, localHost, upload + '/' + '0'.repeat(64))).status, 404);
  await server.stop();
  assert.match(server.stdout, /"route":"\/api\/attachments\/:id"/);
  assert.ok(!server.stdout.includes(attachmentId));
  assert.ok(!server.stdout.includes(privateText));
  assert.ok(!server.stdout.includes(bytes.toString('base64')));

  const restarted = await start(t, 'live', tailscale, running(tailnetHost));
  const response = await fetch('http://127.0.0.1:' + restarted.port + image);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('content-type'), 'image/jpeg');
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.equal(response.headers.get('cross-origin-resource-policy'), 'same-origin');
  assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
  assert.deepEqual(Buffer.from(await response.arrayBuffer()), bytes);

  const copy = await start(t, 'copy', tailscale, '');
  assert.equal((await journalRequest(copy.port, '127.0.0.1:' + copy.port, image)).status, 404);
});
