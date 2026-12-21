// Loaded by the parent test process only, never shipped. The only permitted
// outbound Node connection is the disposable PostgreSQL socket or its private TCP equivalent.
import { channel } from 'node:diagnostics_channel';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { createInterface } from 'node:readline';
import http, { IncomingMessage } from 'node:http';
import { isMainThread } from 'node:worker_threads';
import { Socket } from 'node:net';

const send = process.send ? event => process.send(event) : event => process.stdout.write(JSON.stringify(event) + '\n');
const connect = Socket.prototype.connect;
Socket.prototype.connect = function (...args) {
  const address = Array.isArray(args[0]) ? args[0][0] : args[0];
  const allowed = process.env.JOURNAL_DB_HOST
    ? args[0] === 5432 && args[1] === process.env.JOURNAL_DB_HOST
    : (address?.path ?? address) === process.env.JOURNAL_SOCKET + '/.s.PGSQL.5432';
  if (!allowed) {
    send({ name: 'unexpected outbound connection' });
    throw new Error('Unexpected outbound connection');
  }
  return connect.apply(this, args);
};
channel('http.server.response.finish').subscribe(({ request }) => {
  if (request.headers.cookie || request.headersDistinct.cookie ||
      request.rawHeaders.some((key, i) => i % 2 === 0 && key.toLowerCase() === 'cookie')) {
    throw new Error('Router received a cookie');
  }
});

const { Pool } = createRequire(process.cwd() + '/package.json')('pg');
const checkout = Pool.prototype.connect;
Pool.prototype.connect = function (...args) {
  this.options.max = 1;
  return checkout.apply(this, args);
};

let sequence = 0;
const pending = new Map();
function resume(id) {
  pending.get(id)();
  pending.delete(id);
}
if (!isMainThread) {
  // Substitute the HTTP connection in the web download thread. The socket
  // prohibition above still applies there, including to unexpected hops.
  http.get = (url, options, respond) => {
    if (url.hostname !== 'article.fixture.test' || options.agent !== false ||
        Object.keys(options.headers).sort().join() !== 'Accept,Accept-Encoding,User-Agent') {
      throw new Error('Unexpected reading request');
    }
    const page = new IncomingMessage(new Socket());
    page.statusCode = url.pathname === '/blocked' ? 403 : 200;
    page.headers = { 'content-type': 'text/html' };
    const body = url.pathname === '/preview'
      ? '<title>阅览提示</title><main><p>PRIVATE_READING_MARKER</p><p>&lt;img src=x onerror=alert(1)&gt;</p></main>'
      : '<article><h1>河边散步</h1><p>第一段。</p><h2>第二天</h2><p>最后一段。</p><script>alert(1)</script></article>';
    page.push(Buffer.from(body));
    page.push(null);
    respond(page);
    return page;
  };
} else if (process.channel) {
  process.on('message', resume);
  process.channel.unref();
} else {
  createInterface({ input: process.stdin }).on('line', line => resume(Number(line)));
  process.stdin.unref();
}
channel('journal.stage').subscribe(({ name, learnerId, input, waitUntil }) => {
  const id = ++sequence;
  // Reply input assertions run in-process in the storage suite. Even
  // the container fixture's stdout protocol needs only a stage signal.
  if (name === 'reply.dispatch') input = undefined;
  if (input?.jpeg) input = { note: input.note, digest: createHash('sha256').update(input.jpeg).digest('hex') };
  waitUntil(new Promise(resolve => pending.set(id, resolve)));
  send({ name, learnerId, input, id });
});
