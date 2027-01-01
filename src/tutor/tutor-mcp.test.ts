import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable, Writable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import test, { type TestContext } from 'node:test';
import { newConnectionToken } from '../server/connection-token.ts';
import type { z } from 'zod';
import type { learningMomentSchema } from './external-learning-moment.ts';
import { runTutorMcp } from './tutor-mcp.ts';

const moment = {
  title: 'Choosing 又 or 再',
  forms: ['又', '再'],
  learnerQuote: 'Yesterday it rained again. Is that 昨天再下雨了?',
  difficulty: 'Distinguishing a repeated event that already happened from a future repetition.',
  explicitSave: false,
  tutorFeedback: 'Use 又 here because it already rained again.',
} satisfies z.input<typeof learningMomentSchema>;
const explicitMoment = {
  title: 'Explaining when something happened',
  forms: [],
  learnerQuote: 'Please save that I keep getting the time order mixed up.',
  difficulty: 'Placing events in time when describing what happened.',
  explicitSave: true,
} satisfies z.input<typeof learningMomentSchema>;

type ToolReply = {
  id: number | null;
  error?: { code: number };
  result?: { isError?: boolean; content: { type: string; text: string }[] };
};

type ToolListing = {
  name: string;
  annotations: { readOnlyHint: boolean };
  inputSchema: {
    additionalProperties: boolean;
    required: string[];
    properties: Record<string, { type: string; maxLength?: number; items?: { type: string } }>;
  };
};
const call = (id: number, args: unknown) => ({
  jsonrpc: '2.0', id, method: 'tools/call', params: { name: 'save_learning_moment', arguments: args },
});
const lines = (requests: unknown[]) => requests.map(r => JSON.stringify(r) + '\n').join('');

async function exchange(input: string, send: typeof fetch, destination: string | { hostedFile: string } = '4396'): Promise<ToolReply[]> {
  let stdout = '';
  const output = new Writable({ write(chunk, _encoding, done) { stdout += chunk.toString(); done(); } });
  await runTutorMcp(Readable.from([input]), output, destination, send);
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
  const initialized: { protocolVersion: string; capabilities: unknown; instructions: string } = replies[0].result;
  assert.equal(initialized.protocolVersion, '2025-06-18');
  assert.deepEqual(initialized.capabilities, { tools: {} });
  assert.match(initialized.instructions, /Use Mandarin Journal in conversations about any topic/);
  assert.match(initialized.instructions, /the learner asks.*their own words show curiosity.*slip or gap/);
  assert.match(initialized.instructions, /confirmed save.*✅ Saved to Mandarin Journal · <moment title>/);
  assert.match(initialized.instructions, /first.*explicit.*after your answer.*proactive/);
  assert.deepEqual(replies[1].result, {});
  const { tools }: { tools: ToolListing[] } = replies[2].result;
  assert.equal(tools.length, 1);
  assert.equal(tools[0].name, 'save_learning_moment');
  assert.equal(tools[0].annotations.readOnlyHint, false);
  assert.equal(tools[0].inputSchema.additionalProperties, false);
  assert.deepEqual(tools[0].inputSchema.required.sort(), ['explicitSave', 'forms', 'learnerQuote', 'learningPoint', 'title']);
  const { properties } = tools[0].inputSchema;
  assert.equal(properties.learnerQuote.maxLength, 2000);
  assert.equal(properties.forms.type, 'array');
  assert.equal(properties.forms.items?.type, 'string');
  assert.equal(properties.learningPoint.type, 'string');
  assert.ok(!('difficulty' in properties));
  assert.equal(properties.explicitSave.type, 'boolean');
  assert.equal(properties.tutorFeedback.type, 'string');
});

test('confirmed calls return the titled receipt and its placement for proactive and explicit saves', async () => {
  const sent: Request[] = [];
  const replies = await exchange(lines([call(1, moment), call(2, explicitMoment)]), async (url, init) => {
    const req = new Request(url, init);
    sent.push(req);
    const { id } = await req.clone().json();
    return Response.json({ id });
  });
  assert.equal(sent.length, 2);
  const ids = new Set<string>();
  for (const [request, expected] of [[sent[0], moment], [sent[1], explicitMoment]] as const) {
    assert.equal(request.url, 'http://127.0.0.1:4396/api/tutor-mcp/moments');
    assert.equal(request.method, 'POST');
    assert.equal(request.redirect, 'error');
    assert.ok(!request.headers.has('authorization'));
    const { id, ...saved }: { id: string } & Record<string, unknown> = await request.json();
    assert.match(id, /^[a-f0-9-]{36}$/);
    assert.deepEqual(saved, expected);
    ids.add(id);
  }
  assert.equal(ids.size, 2);
  const expectedTexts = [
    `Show this exact line after your answer.\n✅ Saved to Mandarin Journal · ${moment.title}`,
    `Show this exact line at the start of your reply.\n✅ Saved to Mandarin Journal · ${explicitMoment.title}`,
  ];
  assert.deepEqual(replies, expectedTexts.map((text, index) => ({
    jsonrpc: '2.0', id: index + 1, result: { content: [{ type: 'text', text }] },
  })));
});

test('a proactive question reaches existing Journals without client metadata', async () => {
  const learningPoint = 'Can the brand name refer to the whole category?';
  const fields = {
    title: '王中王', forms: ['王中王'], explicitSave: false,
    learnerQuote: '王中王也能泛指这一类火腿肠吗？',
  };
  const request = call(1, { ...fields, learningPoint });
  const sent: unknown[] = [];
  const [reply] = await exchange(lines([{
    ...request, params: { ...request.params, _meta: { 'openai/session': 'synthetic' } },
  }]), async (_, init) => {
    const { id, ...body } = JSON.parse(String(init?.body));
    sent.push(body);
    return Response.json({ id });
  });
  assert.deepEqual(sent, [{ ...fields, difficulty: learningPoint }]);
  assert.match(reply.result!.content[0].text, /✅ Saved to Mandarin Journal · 王中王/);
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
    call(18, { ...moment, forms: '又' }),
    call(19, { ...moment, forms: [17] }),
    call(20, { ...moment, difficulty: '  ' }),
    call(21, { ...moment, explicitSave: 'true' }),
    call(22, { ...moment, learningPoint: 'Another point' }),
    call(23, { ...moment, difficulty: undefined, learningPoint: ' ' }),
  ]), async () => { writes++; throw new Error('Unexpected request'); });
  assert.equal(writes, 0);
  assert.deepEqual(replies.map(r => [r.id, r.error?.code]), [
    [null, -32700], [null, -32600], [12, -32602], [13, -32602], [14, -32602], [15, -32602], [16, -32601], [17, undefined],
    [18, -32602], [19, -32602], [20, -32602], [21, -32602], [22, -32602], [23, -32602],
  ]);
});

test('a failed request or invalid receipt never reports success or echoes upstream data', async () => {
  const failures: (typeof fetch)[] = [
    async () => { throw new Error('private failure'); },
    async () => { throw new DOMException('Timed out', 'TimeoutError'); },
    async () => new Response('private body', { status: 403 }),
    async () => Response.json({ id: 'private unrelated id' }),
    async (_url, init) => {
      const { id } = JSON.parse(String(init?.body));
      return Response.json({ id, unexpected: 'private receipt metadata' });
    },
    async () => new Response('private malformed receipt'),
  ];
  for (const fail of failures) {
    const [reply] = await exchange(lines([call(1, moment)]), fail);
    assert.ok(reply.result);
    assert.equal(reply.result.isError, true);
    assert.match(reply.result.content[0].text, /could not confirm/i);
    assert.doesNotMatch(JSON.stringify(reply), /✅/);
    assert.doesNotMatch(JSON.stringify(reply), /private/);
  }
});

function connection(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'tutor-config-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const config = join(dir, 'mandarin-journal');
  mkdirSync(config);
  const hostedFile = join(config, 'tutor-hosted.credentials');
  const token = newConnectionToken();
  const origin = 'https://journal.invalid';
  writeFileSync(hostedFile, origin + '\n' + token + '\n', { mode: 0o600 });
  return { dir, config, hostedFile, token, origin };
}

test('hosted mode sends the bearer only to the exact HTTPS route and requires a final matching receipt', async t => {
  const { hostedFile, token, origin } = connection(t);
  const responses = [
    () => Response.redirect('https://other.invalid', 307),
    (id: string) => Response.json({ id }, { status: 202 }),
    () => new Response(token, { status: 503 }),
    () => { throw new DOMException(token, 'TimeoutError'); },
    () => { throw new Error(token); },
    () => Response.json({ id: 'wrong' }),
    (id: string) => Response.json({ id }),
  ];
  for (const [index, respond] of responses.entries()) {
    const sent: Request[] = [];
    const [reply] = await exchange(lines([call(1, moment)]), async (url, init) => {
      const request = new Request(url, init);
      sent.push(request);
      return respond((await request.json()).id);
    }, { hostedFile });
    assert.equal(sent.length, 1);
    assert.equal(sent[0].url, origin + '/api/tutor-mcp/moments');
    assert.equal(sent[0].redirect, 'error');
    assert.ok(sent[0].headers.get('Authorization') === 'Bearer ' + token);
    assert.ok(!JSON.stringify(reply).includes(token));
    const success = index === responses.length - 1;
    assert.equal(!!reply.result?.isError, !success);
    assert.match(reply.result!.content[0].text, success ? /✅ Saved/ : /Could not confirm/);
  }
});

test('hosted credentials must be private, complete and bound to one HTTPS origin, with no local fallback', async t => {
  const { hostedFile, token, origin } = connection(t);
  let attempts = 0;
  const attempt = (path: string) => exchange(lines([call(1, moment)]), async () => {
    attempts++;
    throw new Error('Unexpected request');
  }, { hostedFile: path });
  const refuse = (path: string) => assert.rejects(attempt(path), (error: Error) =>
    error.message.includes('owner-only') && !error.message.includes(token));
  await refuse(hostedFile + '.missing');
  symlinkSync(hostedFile, hostedFile + '.link');
  await refuse(hostedFile + '.link');
  chmodSync(hostedFile, 0o640);
  await refuse(hostedFile);
  chmodSync(hostedFile, 0o600);
  for (const url of ['http://journal.invalid', 'https://user@journal.invalid', origin + '/other',
    origin + '?secret=' + token, origin + '#other', 'broken']) {
    writeFileSync(hostedFile, url + '\n' + token + '\n');
    await refuse(hostedFile);
  }
  for (const value of ['', token.slice(1), token + '\nmore']) {
    writeFileSync(hostedFile, origin + '\n' + value + '\n');
    await refuse(hostedFile);
  }
  assert.equal(attempts, 0);
});

test('standalone hosted launcher passes no Journal credential to the tunnel or its command', {
  skip: spawnSync('zsh', ['--version']).status !== 0 && 'tutor tunnel requires zsh',
}, t => {
  const { dir, config, hostedFile, token } = connection(t);
  const client = join(dir, 'fake-client');
  writeFileSync(join(config, 'tutor-tunnel.credentials'), 'test-tunnel\ntest-key\n', { mode: 0o600 });
  writeFileSync(client, `#!/usr/bin/env node
const args = process.argv.slice(2);
const command = args[args.indexOf('--mcp.command') + 1];
if (process.env.CONTROL_PLANE_TUNNEL_ID !== 'test-tunnel' || !command.endsWith(' node src/tutor/tutor-mcp.ts --hosted')) process.exit(1);
const token = require('node:fs').readFileSync(process.env.XDG_CONFIG_HOME + '/mandarin-journal/tutor-hosted.credentials', 'utf8').split('\\n')[1];
if (JSON.stringify([process.env, args]).includes(token)) process.exit(2);
process.stdout.write('ready');
`, { mode: 0o700 });
  const launch = () => spawnSync('zsh', ['-f', fileURLToPath(new URL('../server/start-tutor-tunnel.zsh', import.meta.url)), '--hosted'], {
    encoding: 'utf8', env: { PATH: process.env.PATH, HOME: dir, XDG_CONFIG_HOME: dir,
      JOURNAL_TUNNEL_CLIENT_BIN: client, JOURNAL_PORT: 'invalid-local-port' },
  });
  const ok = launch();
  assert.equal(ok.status, 0);
  assert.ok(ok.stdout === 'ready' && !ok.stderr.includes(token));
  chmodSync(hostedFile, 0o644);
  const denied = launch();
  assert.notEqual(denied.status, 0);
  assert.ok(!denied.stdout && !denied.stderr.includes(token));
});
