import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import test from 'node:test';
import { journalOrigin, permissionFor, sendReading } from '../../extension/journal.js';

const origin = 'https://mini.tailnet.ts.net';
const hosted = 'https://reader.up.railway.app';
const pairing = { origin, token: randomUUID() };
const reading = {
  sourceUrl: 'https://example.com/reading',
  title: '乡土本色',
  paragraphs: [{ text: '第一章', kind: 'heading' }, { text: '这是开头。' }],
};

test('pairing requests just the chosen HTTPS host for Railway, custom domains and Tailscale', () => {
  const manifest = JSON.parse(readFileSync(new URL('../../extension/manifest.json', import.meta.url)));
  assert.equal(manifest.host_permissions, undefined);
  assert.deepEqual(manifest.optional_host_permissions, ['https://*/*']);
  for (const address of [origin, hosted, 'https://journal.example.org', 'https://journal.xn--p1ai']) {
    assert.equal(journalOrigin(' ' + address.toUpperCase() + '/ '), address);
    assert.deepEqual(permissionFor(address), { origins: [address + '/*'] });
  }
});

test('invalid addresses cannot receive even one request', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', () => assert.fail('Unexpected request'));
  for (const invalid of [
    'http://mini.tailnet.ts.net', 'https://tailnet.ts.net', 'https://mini.tailnet.ts.net.other.example',
    origin + '/read', origin + '?extra', origin + '#extra', origin + ':8443',
    'https://name@mini.tailnet.ts.net', 'https://localhost',
    'http://reader.up.railway.app', 'https://@journal.example.org', 'https://user:pass@journal.example.org',
    'https://*.example.org', 'https://bad..example.org', 'https://-bad.example.org', 'https://bad-.example.org',
    'https://127.0.0.1', 'https://%65xample.org', 'https://exa\nmple.org', 'https://example.org.',
    hosted + ':443', hosted + '/.', hosted + '//', hosted + '?', hosted + '#', hosted + '\\@other.test',
  ]) {
    assert.throws(() => journalOrigin(invalid), /Enter the Journal’s HTTPS address/);
    await assert.rejects(sendReading({ ...pairing, origin: invalid }, reading), /HTTPS address/);
  }
  assert.equal(fetch.mock.callCount(), 0);
});

for (const address of [origin, hosted]) test('send and open a reading at ' + address, async t => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json({ documentId: 'article-exact' }));
  const link = await sendReading({ ...pairing, origin: address }, reading);
  assert.equal(link, address + '/#read/library/article-exact');
  assert.equal(fetch.mock.callCount(), 1);
  const [url, request] = fetch.mock.calls[0].arguments;
  assert.equal(url, address + '/api/extension/import');
  assert.equal(request.method, 'POST');
  assert.ok(request.headers.Authorization === 'Bearer ' + pairing.token);
  assert.equal(request.credentials, 'omit');
  assert.equal(request.redirect, 'error');
  assert.deepEqual(JSON.parse(request.body), reading);
});

test('import surfaces the server error and checks the deadline through the response body', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', async () =>
    Response.json({ error: 'The source returned a verification page.' }, { status: 422 }));
  await assert.rejects(sendReading(pairing, reading), { message: 'The source returned a verification page.' });

  fetch.mock.mockImplementation(async (_url, { signal }) => ({
    ok: true,
    async json() {
      await delay(1_000, undefined, { signal });
    },
  }));
  await assert.rejects(sendReading(pairing, reading, 10), /safe to try again.*Tailscale/);
  await assert.rejects(sendReading({ ...pairing, origin: hosted }, reading, 10), /safe to try again\.$/);
});

test('hosted outages and incomplete replies allow retry without echoing credentials or local advice', async t => {
  const target = { ...pairing, origin: hosted };
  const fetch = t.mock.method(globalThis, 'fetch', async () => { throw new TypeError('unreachable'); });
  const retry = () => assert.rejects(sendReading(target, reading), { message: 'Could not confirm the import. It’s safe to try again.' });
  await retry();
  for (const response of [
    new Response('updating', { status: 503 }), new Response('', { status: 404 }), Response.json({}),
    Response.json({ documentId: '  ' }), Response.json({ documentId: '\ud800' }),
    Response.json({ error: pairing.token }, { status: 502 }), Response.json({ error: pairing.token }, { status: 422 }),
  ]) {
    fetch.mock.mockImplementation(async () => response);
    await retry();
  }
  fetch.mock.mockImplementation(async () => new Response('', { status: 401 }));
  await assert.rejects(sendReading(target, reading), /article import token in Settings/);
});
