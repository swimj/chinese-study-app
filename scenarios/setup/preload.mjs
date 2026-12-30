// Loaded only in the disposable server, before the SDK or any app module.
import { mock } from 'node:test';
import { Socket } from 'node:net';
import { constants } from 'node:os';
import dns from 'node:dns';
import { syncBuiltinESMExports } from 'node:module';

mock.timers.enable({ apis: ['Date'], now: Number(process.env.SCENARIO_TIME) });

// Reserve the platform's EADDRINUSE exit code for losing the exact port
// selected by the parent. All other startup failures keep their usual path.
process.on('uncaughtExceptionMonitor', error => {
  if (error?.code === 'EADDRINUSE' && error.syscall === 'listen' && error.address === '127.0.0.1' &&
      error.port === Number(process.env.JOURNAL_PORT ?? process.env.PORT)) process.exit(constants.errno.EADDRINUSE);
});

function blocked(destination) {
  const error = 'Unexpected outbound request: ' + destination;
  process.send({ type: 'violation', error });
  throw new Error(error);
}

// Also stop non-fetch clients (including the article importer) before DNS or TCP.
const connect = Socket.prototype.connect;
Socket.prototype.connect = function (...args) {
  const path = process.env.JOURNAL_SOCKET;
  if (path && /^\/tmp\/journal\.[a-zA-Z0-9]{8}$/.test(path) && args[0] === path + '/.s.PGSQL.5432')
    return connect.apply(this, args);
  return blocked('socket');
};
for (const api of [dns, dns.promises]) {
  for (const key of Object.keys(api)) {
    if (!/^(lookup|resolve|reverse)/.test(key)) continue;
    const original = api[key];
    api[key] = (host, ...args) => key === 'lookup' && host === '127.0.0.1'
      ? original(host, ...args) : blocked('DNS');
  }
}
syncBuiltinESMExports();

const waiting = new Map();
let sequence = 0;
process.on('message', ({ type, id, reply, time }) => {
  if (type === 'time') {
    mock.timers.setTime(time);
    process.send({ type: 'clock', time });
  } else if (type === 'response') {
    waiting.get(id)(reply);
    waiting.delete(id);
  }
});
process.on('disconnect', () => process.exit());

// Never fall through to the network, even if a provider retries or the app
// catches an error in background work. The parent checks every attempted call.
globalThis.fetch = async (url, init) => {
  const request = new Request(url, init);
  const id = ++sequence;
  const invitations = process.env.CLERK_SECRET_KEY === 'sk_test_fixture' &&
    request.headers.get('Authorization') === 'Bearer sk_test_fixture' &&
    /^https:\/\/api\.clerk\.com\/v1\/(?:invitations(?:\?|\/|$)|users\?)/.test(request.url);
  if (!invitations && (request.method !== 'POST' || !['https://api.openai.com/v1/responses',
    'https://openrouter.ai/api/alpha/decisions', 'https://api.openai.com/v1/decisions'].includes(request.url)))
    blocked(request.url);
  const body = request.method === 'POST' ? await request.json() : undefined;
  // Match fetch when a deadline expires before dispatch or while awaiting
  // the stand-in. Keep the resolver for any late IPC reply.
  request.signal.throwIfAborted();
  const result = new Promise((resolve, reject) => {
    waiting.set(id, resolve);
    request.signal.addEventListener('abort', () => reject(request.signal.reason), { once: true });
  });
  process.send({ type: 'request', id, invitations, url: request.url, method: request.method, body });
  const { status = 200, data, stream } = await result;
  if (stream) return new Response(stream, { headers: { 'content-type': 'text/event-stream' } });
  return Response.json(data, { status });
};
