import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { after, before, test, type TestContext } from 'node:test';
import { fileURLToPath } from 'node:url';
import { writeReleaseFixture } from './test/reader-release-fixture.ts';

const checkout = fileURLToPath(new URL('.', import.meta.url));
const tailnetHost = 'journal-host.bird-tailnet.ts.net';
const tailnetOrigin = `https://${tailnetHost}`;

let root: string;
let spike: string;
let tailscale: string;
before(() => {
  root = mkdtempSync(join(tmpdir(), 'journal-tailnet-'));
  spike = join(root, 'spikes', 'mandarin-journal');
  // A disposable primary checkout exercises the real live-profile startup guard.
  cpSync(checkout, spike, {
    recursive: true,
    filter: (path) => !['node_modules', '.env', '.local', '.cache', 'language-assets'].includes(basename(path)),
  });
  writeReleaseFixture(join(spike, 'language-assets'));
  symlinkSync(join(checkout, 'node_modules'), join(spike, 'node_modules'));
  symlinkSync(join(checkout, '../../scripts'), join(root, 'scripts'));
  symlinkSync(join(checkout, '../../src'), join(root, 'src'));
  execFileSync('git', ['init', '-q', '--template=', root]);
  tailscale = join(root, 'tailscale');
  writeFileSync(tailscale, `#!/bin/sh
test "$TAILSCALE_BE_CLI" = 1 && test "$*" = 'status --json --peers=false' || exit 1
printf '%s\\n' "$TAILSCALE_TEST_STATUS"
`, { mode: 0o755 });
  mkdirSync(join(spike, '.local'));
  writeFileSync(join(spike, '.local', 'live-copy.sqlite'), '');
});
after(() => rmSync(root, { recursive: true, force: true }));

async function start(t: TestContext, profile: 'live' | 'fixture' | 'copy', cli: string, status: string, extensionToken?: string) {
  const socket = createServer();
  socket.listen(0, '127.0.0.1');
  await once(socket, 'listening');
  const address = socket.address();
  assert.ok(address && typeof address !== 'string');
  const { port } = address;
  socket.close();
  await once(socket, 'close');

  const server = spawn(process.execPath, ['server.ts'], {
    cwd: spike,
    env: {
      PATH: process.env.PATH,
      JOURNAL_HOME: root,
      JOURNAL_PORT: String(port),
      JOURNAL_PROFILE: profile,
      JOURNAL_TAILSCALE_BIN: cli,
      JOURNAL_EXTENSION_TOKEN: extensionToken,
      TAILSCALE_TEST_STATUS: status,
    },
  });
  const exited = once(server, 'exit');
  t.after(async () => { server.kill(); await exited; });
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
  return { port, stdout, stderr };
}

function journalRequest(port: number, host: string, path: string, options: {
  origin?: string; authorization?: string; forwardedHost?: string; payload?: unknown; method?: string;
} = {}) {
  return new Promise<{ status: number; text: string }>((resolve, reject) => {
    const { origin, authorization, forwardedHost, payload } = options;
    const req = request({
      hostname: '127.0.0.1',
      port,
      method: options.method ?? (payload === undefined ? 'GET' : 'POST'),
      path,
      headers: {
        Host: host,
        ...(origin !== undefined ? { Origin: origin } : {}),
        ...(forwardedHost ? { 'X-Forwarded-Host': forwardedHost, 'X-Forwarded-Proto': 'https' } : {}),
        ...(authorization !== undefined ? { Authorization: authorization } : {}),
        ...(payload !== undefined ? { 'Content-Type': 'application/json' } : {}),
      },
    }, res => {
      let text = '';
      res.setEncoding('utf8').on('data', chunk => { text += chunk; });
      res.on('end', () => resolve({ status: res.statusCode ?? 0, text }));
      res.on('error', reject);
    });
    req.setTimeout(3000, () => req.destroy(new Error('Journal request timed out.')));
    req.on('error', reject);
    req.end(JSON.stringify(payload));
  });
}

async function send(port: number, host: string, options: { origin?: string; write?: boolean; forwardedHost?: string } = {}) {
  const payload = options.write ? { id: randomUUID(), type: 'settings', pictures: 'off' } : undefined;
  return (await journalRequest(port, host, options.write ? '/api/action' : '/', { ...options, payload })).status;
}

const running = (name: string) => JSON.stringify({ BackendState: 'Running', Self: { DNSName: name } });

test('a stdio call saves an external tutoring moment through the local journal', async t => {
  const { port } = await start(t, 'fixture', tailscale, '');
  const host = '127.0.0.1:' + port;
  const path = '/api/tutor-mcp/moments';
  const moment = {
    title: 'Repeated rain', learnerQuote: 'Yesterday it rained again. 昨天再下雨了?',
    tutorFeedback: '昨天又下雨了 uses 又 for something that happened again.',
  };
  const payload = { id: randomUUID(), ...moment };
  assert.equal((await journalRequest(port, host, path, { origin: 'http://' + host, payload })).status, 403);
  assert.equal((await journalRequest(port, host, path, { forwardedHost: tailnetHost, payload })).status, 403);
  assert.equal((await journalRequest(port, host, path, { payload: { ...payload, history: true } })).status, 400);
  assert.equal((await journalRequest(port, host, '/api/action', { payload: { ...payload, type: 'externalLearningMoment' } })).status, 403);

  const response = execFileSync(process.execPath, ['tutor-mcp.ts'], {
    cwd: spike, env: { PATH: process.env.PATH, JOURNAL_PORT: String(port) }, timeout: 15_000, encoding: 'utf8',
    input: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call',
      params: { name: 'save_learning_moment', arguments: moment } }) + '\n',
  });
  const reply = JSON.parse(response);
  assert.equal(reply.result?.isError, undefined);
  assert.match(reply.result.content[0].text, /saved/i);
  const { saved } = JSON.parse((await journalRequest(port, host, '/api/state')).text);
  const notes = saved.filter((item: { title: string }) => item.title === moment.title);
  assert.equal(notes.length, 1);
  assert.equal(notes[0].source, 'External tutor');
  assert.ok(notes[0].detail.includes(moment.learnerQuote));
  assert.ok(notes[0].detail.includes(moment.tutorFeedback));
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
  assert.equal((await post({ ...valid, payload: { type: 'settings', pictures: 'off' } })).status, 400);
  assert.equal((await post({ ...valid, payload: { ...payload, paragraphs: [] } })).status, 422);
  assert.equal((await post({ ...valid, payload: { ...payload, paragraphs: [{ text: '字'.repeat(120001) }] } })).status, 413);
  const imported = await post(valid);
  assert.equal(imported.status, 200);
  const { documentId } = JSON.parse(imported.text);
  assert.equal(typeof documentId, 'string');
  assert.deepEqual(JSON.parse(imported.text), { documentId });
  assert.deepEqual(await post(valid), imported);
  assert.equal(await send(port, tailnetHost, { origin: tailnetOrigin, write: true }), 200);

  const disabled = await start(t, 'fixture', tailscale, '');
  assert.equal((await journalRequest(disabled.port, 'localhost:' + disabled.port, path, valid)).status, 403);
});

test('the live server discovers its HTTPS host and enforces the matching origin', async t => {
  const { port, stdout } = await start(t, 'live', tailscale, running(`${tailnetHost.toUpperCase()}.`));
  const localHost = `localhost:${port}`;
  const localOrigin = `http://${localHost}`;
  assert.ok(stdout.includes(tailnetOrigin));
  const pinned = JSON.parse(readFileSync(join(spike, 'language-assets/releases/index.json'), 'utf8'));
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
