// Preloaded only by offline tests. The deployment archive never contains this module.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import https from 'node:https';
import { syncBuiltinESMExports } from 'node:module';
import { dirname, join } from 'node:path';
import timers from 'node:timers/promises';

Object.assign(process.env, {
  OPENAI_API_KEY: randomUUID(), OPENROUTER_API_KEY: randomUUID(),
  RAILWAY_PROJECT_NAME: 'mandarin-experiments', RAILWAY_SERVICE_NAME: 'one-shot',
  RAILWAY_REPLICA_REGION: 'asia-southeast1-eqsg3a', RAILWAY_REPLICA_ID: randomUUID(),
  RAILWAY_DEPLOYMENT_ID: 'offline',
});
const directory = dirname(process.argv[1]);
const { experiment } = JSON.parse(readFileSync(join(directory, 'run.json')));
let count = 0;
globalThis.fetch = async (url, { headers, body, signal }) => {
  const openAI = url === 'https://api.openai.com/v1/decisions';
  assert.ok(openAI || url === 'https://openrouter.ai/api/alpha/decisions');
  const { model, questions } = JSON.parse(body);
  assert.equal(model, openAI ? 'gpt-6-luna' : 'liquid/d1-ultra');
  const secret = headers.Authorization;
  assert.equal(secret, 'Bearer ' + (openAI ? process.env.OPENAI_API_KEY : process.env.OPENROUTER_API_KEY));
  count++;
  if (count === 1) return Response.json({ error: secret }, { status: 503 });
  if (count === 133) {
    // Keep the event loop alive just like a socket until the real AbortSignal fires.
    await new Promise((resolve, reject) => {
      const timer = setTimeout(resolve, 5000);
      signal.addEventListener('abort', () => { clearTimeout(timer); reject(signal.reason); });
    });
    throw new Error('Missing timeout');
  }
  return Response.json(answer(openAI, questions, secret));
};

function answer(openAI, questions, secret) {
  const q = openAI ? questions[0] : questions.selection;
  let selection;
  if (q.type === 'choice') {
    const ids = openAI ? q.choices.map(c => c.value) : Object.keys(q.criteria);
    const scores = ids.map((value, i) => ({ value, probability: i === 0 ? 1 : 0 }));
    selection = { type: 'choice', choice: ids[0], confidence: 1,
      probabilities: openAI ? scores : Object.fromEntries(scores.map(s => [s.value, s.probability])) };
  } else {
    selection = openAI ? { type: 'predicate', probability: 0.82 } : { type: 'noul', noul: 0.82 };
  }
  return { model: secret, provider: secret, usage: { input_tokens: 50, cost: 0.00001 },
    answers: openAI ? [{ ...selection, name: 'selection' }] : { selection } };
}

if (experiment !== 'lookup') {
  // Redirect the packaged worker to a real local TLS server. Only compress the
  // gaps between calls. Keep the socket, response delay and deadline clocks real.
  const pem = readFileSync(join(directory, 'stand-in.pem'));
  const pairs = experiment === 'lookup-timing';
  const sockets = new Set();
  let previous;
  const server = https.createServer({ key: pem, cert: pem }, async (req, res) => {
    count++;
    const reuse = pairs && count % 2 === 0 && count !== 4;
    if (reuse) assert.ok(req.socket === previous);
    else assert.ok(!sockets.has(req.socket));
    previous = req.socket;
    sockets.add(req.socket);
    const openAI = req.url === '/v1/decisions';
    const secret = req.headers.authorization;
    assert.ok(secret === 'Bearer ' + (openAI ? process.env.OPENAI_API_KEY : process.env.OPENROUTER_API_KEY));
    let text = '';
    for await (const chunk of req) text += chunk;
    const { model, questions, provider } = JSON.parse(text);
    if (pairs || req.url === '/api/alpha/decisions') {
      assert.equal(req.url, '/api/alpha/decisions');
      assert.equal(model, 'liquid/d1-ultra');
    } else if (openAI) {
      assert.equal(model, 'gpt-6-luna');
    } else {
      assert.equal(req.url, '/api/v1/decisions');
      assert.ok(['liquid/d1-ultra', 'typesafe/jev-1.14', 'liquid/d1.2', 'perplexity/pplx-decider-v1.2',
        'cloudflare/clef-flash'].includes(model));
      assert.deepEqual(provider, model === 'cloudflare/clef-flash' ? { only: ['cloudflare'] } : undefined);
    }
    if (!pairs && count === 5) {
      // A stall after the headers must still be covered by the call deadline.
      res.writeHead(200).write('{');
      return;
    }
    if (count === 1) res.writeHead(503).end(JSON.stringify({ error: secret }));
    else {
      if (count === 2) await new Promise(resolve => setTimeout(resolve, 1300));
      if (pairs && count === 3) res.setHeader('Connection', 'close');
      res.end(JSON.stringify(answer(openAI, questions, secret)));
    }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  server.unref();
  const request = https.request;
  https.request = (url, options, callback) => {
    const { hostname, pathname } = new URL(url);
    assert.equal(hostname, pathname === '/v1/decisions' ? 'api.openai.com' : 'openrouter.ai');
    return request({ ...options, hostname: '127.0.0.1', servername: 'localhost', ca: pem,
      port: server.address().port, path: pathname }, callback);
  };
  const wait = timers.setTimeout;
  timers.setTimeout = ms => {
    assert.ok(pairs && ms === (count % 2 ? 50 : 6000));
    return wait(1);
  };
  syncBuiltinESMExports();
  process.once('exit', () => {
    assert.equal(count, pairs ? 132 : 462);
    assert.equal(sockets.size, pairs ? 67 : 462);
  });
}
