import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import type { TestContext } from 'node:test';
import { replyProvider, type requestBody } from '../provider.ts';

export const syntheticKey = 'synthetic-private-key';
export const settings = () => ({ JOURNAL_REPLIES: 'openai', OPENAI_API_KEY: syntheticKey });
export function provider(env = settings()) {
  const live = replyProvider(env);
  assert.ok(typeof live === 'object');
  return live;
}

// Test process only. Neither a provider URL setting nor a test transport
// ships in the package. Reject all other destinations including redirects.
export function loopback(port: number, redirects: (RequestRedirect | undefined)[] = []) {
  const http = globalThis.fetch;
  globalThis.fetch = (url, init) => {
    assert.equal(String(url), 'https://api.openai.com/v1/responses');
    redirects.push(init?.redirect);
    return http('http://127.0.0.1:' + port + '/v1/responses', { ...init, redirect: 'manual' });
  };
  return () => { globalThis.fetch = http; };
}

export async function fakeProvider(t: TestContext) {
  const calls: ReturnType<typeof requestBody>[] = [];
  const responses: (number | 'refuse' | 'action' | Promise<void>)[] = [];
  const server = createServer(async (req, res) => {
    assert.equal(req.method, 'POST');
    assert.equal(req.url, '/v1/responses');
    assert.equal(req.headers.authorization, 'Bearer ' + syntheticKey);
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = JSON.parse(Buffer.concat(chunks).toString());
    assert.equal(body.store, false);
    assert.equal(body.stream, false);
    assert.ok(!JSON.stringify(body).includes(syntheticKey));
    calls.push(body);
    const next = await responses.shift();
    res.setHeader('content-type', 'application/json');
    if (typeof next === 'number') {
      res.writeHead(next);
      res.end(JSON.stringify({ error: { message: syntheticKey } }));
      return;
    }
    const text = body.text ? JSON.stringify({ reply: '出口 means exit.', ...(next === 'action' ? { action: 'save' } :
      body.tools?.length ? { action: null } : {}) }) : '我看到了。';
    const part = next === 'refuse' ? { type: 'refusal', refusal: syntheticKey } : { type: 'output_text', annotations: [], text };
    res.end(JSON.stringify({
      id: 'resp_test', object: 'response', status: 'completed',
      output: [{ id: 'msg_test', type: 'message', role: 'assistant', status: 'completed', content: [part] }],
      usage: { input_tokens: 10, output_tokens: 4, total_tokens: 14 },
    }));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  const redirects: (RequestRedirect | undefined)[] = [];
  const restore = loopback(address.port, redirects);
  t.after(() => {
    restore();
    server.close();
    server.closeAllConnections();
  });
  return { calls, responses, redirects, port: address.port };
}
