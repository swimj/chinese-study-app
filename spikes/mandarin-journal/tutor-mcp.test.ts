import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { Readable, Writable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { runTutorMcp } from './tutor-mcp.ts';

const moment = {
  title: 'Choosing 又 or 再',
  learnerQuote: 'Yesterday it rained again. Is that 昨天再下雨了?',
  tutorFeedback: 'Use 又 here because it already rained again.',
};
const call = (id: number, args: unknown) => ({
  jsonrpc: '2.0', id, method: 'tools/call', params: { name: 'save_learning_moment', arguments: args },
});
const lines = (requests: unknown[]) => requests.map(r => JSON.stringify(r) + '\n').join('');

async function exchange(input: string, send: typeof fetch) {
  let stdout = '';
  const output = new Writable({ write(chunk, _encoding, done) { stdout += chunk.toString(); done(); } });
  await runTutorMcp(Readable.from([input]), output, '4396', send);
  return stdout.trimEnd().split('\n').filter(Boolean).map(line => JSON.parse(line));
}

test('the tunnel command negotiates its protocol and lists one documented write over stdio', () => {
  const result = spawnSync(process.execPath, [fileURLToPath(new URL('./tutor-mcp.ts', import.meta.url))], {
    input: lines([
      { jsonrpc: '2.0', id: 'init', method: 'initialize', params: {
        protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test-client', version: '1' },
      } },
      { jsonrpc: '2.0', method: 'notifications/initialized' },
      { jsonrpc: '2.0', id: 1, method: 'ping' },
      { jsonrpc: '2.0', id: 2, method: 'tools/list' },
    ]),
    env: { ...process.env, JOURNAL_PORT: '4396' }, encoding: 'utf8', timeout: 10_000,
  });
  assert.equal(result.status, 0, result.stderr);
  const replies = result.stdout.trimEnd().split('\n').map(line => JSON.parse(line));
  assert.deepEqual(replies.map(r => r.id), ['init', 1, 2]);
  assert.equal(replies[0].result.protocolVersion, '2025-06-18');
  assert.deepEqual(replies[0].result.capabilities, { tools: {} });
  assert.deepEqual(replies[1].result, {});
  const tools = replies[2].result.tools;
  assert.equal(tools.length, 1);
  assert.equal(tools[0].name, 'save_learning_moment');
  assert.equal(tools[0].annotations.readOnlyHint, false);
  assert.equal(tools[0].inputSchema.additionalProperties, false);
  assert.deepEqual(tools[0].inputSchema.required.sort(), ['learnerQuote', 'title', 'tutorFeedback']);
  assert.equal(tools[0].inputSchema.properties.learnerQuote.maxLength, 2000);
});

test('one valid call sends only the learning moment and a new receipt ID to the local journal', async () => {
  const sent: Request[] = [];
  const replies = await exchange(lines([call(1, moment)]), async (url, init) => {
    const req = new Request(url, init);
    sent.push(req);
    const { id } = await req.clone().json();
    return Response.json({ id });
  });
  assert.equal(sent.length, 1);
  assert.equal(sent[0].url, 'http://127.0.0.1:4396/api/tutor-mcp/moments');
  assert.equal(sent[0].method, 'POST');
  assert.equal(sent[0].redirect, 'error');
  const { id, ...saved } = await sent[0].json();
  assert.match(id, /^[a-f0-9-]{36}$/);
  assert.deepEqual(saved, moment);
  assert.deepEqual(replies, [{ jsonrpc: '2.0', id: 1, result: { content: [{ type: 'text', text: 'Saved to Mandarin Journal.' }] } }]);
});

test('malformed input, notifications and unknown or invalid calls never reach the journal', async () => {
  let writes = 0;
  const replies = await exchange('{broken\n' + lines([
    { ...call(10, moment), jsonrpc: 'bad' },
    { ...call(11, moment), id: undefined },
    { ...call(12, moment), params: { name: 'read_recent', arguments: {} } },
    call(13, { ...moment, learnerQuote: '  ' }),
    call(14, { ...moment, title: 'a'.repeat(121) }),
    call(15, { ...moment, url: 'https://example.org' }),
    { jsonrpc: '2.0', id: 16, method: 'resources/list' },
    { jsonrpc: '2.0', id: 17, method: 'tools/list' },
  ]), async () => { writes++; throw new Error('Unexpected request'); });
  assert.equal(writes, 0);
  assert.deepEqual(replies.map(r => [r.id, r.error?.code]), [
    [null, -32700], [null, -32600], [12, -32602], [13, -32602], [14, -32602], [15, -32602], [16, -32601], [17, undefined],
  ]);
});

test('a failed request or invalid receipt never reports success or echoes upstream data', async () => {
  const failures: (typeof fetch)[] = [
    async () => { throw new Error('private failure'); },
    async () => new Response('private body', { status: 403 }),
    async () => Response.json({ id: 'private unrelated id' }),
    async () => new Response('private malformed receipt'),
  ];
  for (const fail of failures) {
    const [reply] = await exchange(lines([call(1, moment)]), fail);
    assert.equal(reply.result.isError, true);
    assert.match(reply.result.content[0].text, /could not confirm/i);
    assert.doesNotMatch(JSON.stringify(reply), /private/);
  }
});
