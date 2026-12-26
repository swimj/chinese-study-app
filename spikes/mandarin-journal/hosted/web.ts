import { contentPath, contentResponse } from '../content.ts';
import { content } from './storage/content.ts';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { Socket } from 'node:net';
import { assetFor, operatorOnly } from '../assets.ts';
import { journalResponse } from '../http-response.ts';
import { authenticate, InvalidToken } from './auth.ts';
import { browserConfig, start, webAddress } from './config.ts';
import { requireSession, signOut } from './storage/sessions.ts';
import { AccessDenied, scoped, type RequestScope } from './storage/transaction.ts';

const config = browserConfig();
const address = webAddress();
const maxBody = 1024 * 1024;
const { pool } = await start('web');
const asset = (name: string) => readFileSync(new URL('../public/' + name, import.meta.url), 'utf8');
const shell = asset('sign-in.html').replaceAll('ISSUER', config.issuer).replaceAll('PUBLISHABLE', config.publishable);
const client = asset('sign-in.js'), style = asset('sign-in.css');

const waiting = new Map<string, () => void>();
const listener = await pool.connect();
listener.on('error', () => process.exit(1));
listener.on('notification', ({ payload }) => { if (payload) waiting.get(payload)?.(); });
await listener.query('listen journal_reply');

type Mail = {
  draft: string; status: number | null; response_headers: Record<string, string | number>; response: Buffer;
};

async function deliver(scope: RequestScope, sid: string, key: string, stream: boolean, req: IncomingMessage, res: ServerResponse) {
  // Session revocation stops reads of provisional deltas as well as final
  // delivery. It cannot detach or retarget the accepted request.
  if (stream) {
    res.writeHead(200, { 'Content-Type': 'application/x-ndjson; charset=utf-8', 'X-Accel-Buffering': 'no' });
    res.flushHeaders();
  }
  let sent = '';
  while (!res.destroyed) {
    let wake!: () => void;
    const signal = new Promise<void>(resolve => { wake = resolve; });
    waiting.set(key, wake);
    res.once('close', wake);
    const timer = setTimeout(wake, 1000);
    try {
      const mail = await scoped(pool, scope, async (db, id) => {
        await requireSession(db, sid);
        const result = await db.query<Mail>(`select status,draft,response_headers,response from journal.requests
          where learner_id=$1 and id=$2`, [id, key]);
        const row = result.rows[0];
        if (!row) throw new Error('Expired reply');
        if (row.status !== null) await db.query('delete from journal.requests where learner_id=$1 and id=$2', [id, key]);
        return row;
      });
      if (res.destroyed) return;
      if (stream && mail.draft !== sent) {
        // A worker may have restarted midway through a provisional stream.
        // Only the committed final state is authoritative.
        if (mail.draft.startsWith(sent)) {
          res.write(mail.draft.slice(sent.length));
          sent = mail.draft;
        }
      }
      if (mail.status !== null) {
        if (stream) {
          if (mail.response_headers['Content-Type']?.toString().startsWith('application/x-ndjson')) res.end(mail.response);
          else res.end(JSON.stringify({ type: 'error', status: mail.status, error: 'Unable to send this message.' }) + '\n');
        } else if (mail.response_headers['Content-Type'] === 'application/json; charset=utf-8') {
          if ('X-Journal-Time' in mail.response_headers) res.setHeader('X-Journal-Time', mail.response_headers['X-Journal-Time']);
          await journalResponse(req, res, performance.now()).jsonBytes(mail.status, mail.response);
        } else {
          res.writeHead(mail.status, mail.response_headers);
          res.end(mail.response);
        }
        return;
      }
      await signal;
    } finally {
      waiting.delete(key);
      clearTimeout(timer);
      res.off('close', wake);
    }
  }
}

function permitted(method: string | undefined, path: string) {
  if (method === 'GET') return ['/api/state','/api/practice','/api/practice/attempt','/api/operator/activity',
    '/operator/dictionary','/api/dev-notes'].includes(path) ||
    /^\/api\/(attachments|reading|threads|operator\/activity|dev-notes\/screenshots)\//.test(path);
  return method === 'POST' && ['/api/action','/api/attachments','/api/display','/api/practice/time',
    '/api/reader-lookup','/api/reader-lookup/feedback','/api/reader-lookup/shown','/api/capture-guide',
    '/api/dev-notes','/api/dev-notes/screenshots'].includes(path);
}

async function route(req: IncomingMessage, res: ServerResponse) {
  const send = (status: number, data: string | Buffer = '', type = 'text/plain') => {
    if (status === 200 && type.startsWith('text/') && type !== 'text/plain') {
      const bytes = typeof data === 'string' ? Buffer.from(data) : data;
      return journalResponse(req, res, performance.now()).encodedBytes(status, bytes, type);
    }
    if (!data && status === 400) {
      type = 'application/json';
      data = '{"error":"Invalid journal request."}';
    }
    if (!data && status !== 204) res.setHeader('Content-Length', 0);
    res.writeHead(status, { 'Content-Type': type });
    res.end(data);
  };
  const url = req.url ?? '', path = url.split('?')[0];
  const probe = address.host === '::' && req.method === 'GET' && url === '/health' &&
    req.headers.host === 'healthcheck.railway.app';
  if (req.headersDistinct.host?.length !== 1 ||
      (!probe && req.headers.host !== new URL(config.origin).host) ||
      ((req.method === 'POST' || req.headers.origin !== undefined) && req.headers.origin !== config.origin)) return send(403);
  const length = Number(req.headers['content-length'] ?? 0);
  if (length > maxBody) return send(413);
  if ((req.method !== 'POST' || path === '/api/sign-out') &&
      (req.headers['transfer-encoding'] || length > 0)) return send(400);
  if (req.method === 'GET') {
    if (url === '/health') return send(200, 'ok');
    if (path === '/') {
      // Keep invitation tickets out of asset requests, including same-origin ones.
      if (new URL(url, config.origin).searchParams.has('__clerk_ticket')) res.setHeader('Referrer-Policy', 'no-referrer');
      return send(200, shell, 'text/html; charset=utf-8');
    }
    if (path === '/sign-in.js') return send(200, client, 'text/javascript');
    if (path === '/sign-in.css') return send(200, style, 'text/css');
    if (!operatorOnly(path)) {
      const resource = await assetFor(path, false);
      if (resource) return send(200, resource.bytes, resource.type);
    }
  }
  if ('x-learner-id' in req.headers || 'x-journal-learner' in req.headers) return send(400);
  const { scope, view, sid } = await authenticate(pool, config, req.headers.authorization);
  if (url === '/api/sign-out' && req.method === 'POST') {
    if (req.headers['x-journal-session'] !== sid) return send(403);
    await signOut(pool, scope, sid);
    return send(204);
  }
  const operator = await scoped(pool, scope, async (db, id) => {
    await requireSession(db, sid);
    return (await db.query<{operator: boolean}>('select operator from journal.settings where learner_id=$1', [id])).rows[0].operator;
  });
  if (url === '/api/view' && req.method === 'GET') return send(200, JSON.stringify({ view, sid, operator }), 'application/json');
  if (req.headers['x-journal-view'] !== view) return send(403);
  if (operatorOnly(path) && !operator) return send(404);
  if (req.method === 'GET' && (path === '/api/screen' || operatorOnly(path))) {
    const resource = await assetFor(path === '/api/screen' ? '/' : path, operator);
    if (resource) return send(200, resource.bytes, resource.type);
  }
  if (!permitted(req.method, path)) return send(404);
  if (req.method === 'GET' && contentPath(path)) {
    const result = await scoped(pool,scope,async (db,id) => {
      await requireSession(db,sid);
      return contentResponse(content(db,id),url,operator);
    });
    if (Buffer.isBuffer(result.body)) return send(200,result.body,'image/jpeg');
    return journalResponse(req,res,performance.now()).json(result.status,result.body);
  }
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    if ((size += chunk.length) > maxBody) { req.resume(); return send(413); }
    chunks.push(chunk);
  }
  // Persist only the fields consumed by the common handler. No credentials,
  // client-supplied scope, forwarding headers or session tokens enter jobs.
  const headers: Record<string, string> = {};
  for (const name of ['content-type', 'accept', 'x-practice-interval', 'x-journal-request']) {
    const value = req.headers[name];
    if (typeof value === 'string') headers[name] = value;
  }
  if (headers['x-journal-request'] !== undefined &&
      !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(headers['x-journal-request'])) return send(400);
  const payload = Buffer.concat(chunks, size);
  let stream = false;
  if (headers['content-type']?.split(';')[0] === 'application/json') {
    let input;
    try { input = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(payload)); }
    catch { return send(400); }
    if (input && typeof input === 'object' && ('learnerId' in input || 'learner_id' in input || 'operator' in input))
      return send(400);
    // PostgreSQL text cannot represent NUL. Reject it before accepting work.
    if (JSON.stringify(input).includes('\\u0000')) return send(400);
    stream = url === '/api/action' && !!headers.accept?.split(',').some(t => t.trim() === 'application/x-ndjson') &&
      (input?.type === 'chat' || (input?.type === 'tutor' && !input.wordReplyTo && !input.captureQuestionId));
  }
  const key = randomUUID();
  await scoped(pool, scope, async (db, id) => {
    await requireSession(db, sid);
    await db.query(`insert into journal.requests (learner_id,id,method,path,headers,payload)
      values ($1,$2,$3,$4,$5,$6)`, [id, key, req.method, url, headers, payload]);
    await db.query("select pg_notify('journal_request', $1)", [id]);
  });
  await deliver(scope, sid, key, stream, req, res);
}

const server = createServer({ requestTimeout: 30000, headersTimeout: 10000, connectionsCheckingInterval: 1000 }, (req, res) => {
  delete req.headers.cookie;
  delete req.headersDistinct.cookie;
  for (let i = req.rawHeaders.length - 2; i >= 0; i -= 2) {
    if (req.rawHeaders[i].toLowerCase() === 'cookie') req.rawHeaders.splice(i, 2);
  }
  const deadline = setTimeout(() => res.destroy(), 240000);
  res.once('close', () => clearTimeout(deadline));
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('Referrer-Policy', 'same-origin');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Security-Policy', [
    "default-src 'none'", "base-uri 'none'", "frame-ancestors 'none'", "form-action 'self'",
    "style-src 'self' 'unsafe-inline'", "img-src 'self' blob: data: https://img.clerk.com",
    "font-src 'self' data:", 'frame-src https://challenges.cloudflare.com ' + config.issuer,
    // Clerk starts its browser timers from locally generated worker scripts.
    "worker-src 'self' blob:",
    "script-src 'self' blob: https://challenges.cloudflare.com https://*.protect.clerk.com " + config.issuer,
    "connect-src 'self' https://*.protect.clerk.com:* " + config.issuer,
  ].join('; '));
  route(req, res).catch(error => {
    const status = error instanceof InvalidToken ? 401 : error instanceof AccessDenied ? 403 :
      500;
    if (!res.headersSent) res.writeHead(status);
    res.end();
  });
});

// A proxy can open a connection and never send a request. Node 24's close()
// stops the header timeout sweep but leaves those sockets open.
const awaitingRequest = new Set<Socket>();
server.on('connection', socket => {
  awaitingRequest.add(socket);
  socket.once('close', () => awaitingRequest.delete(socket));
});
server.on('request', req => awaitingRequest.delete(req.socket));

server.listen(address, () => { console.log('Journal web ready'); process.send?.({ type: 'listening' }); });
for (const signal of ['SIGTERM', 'SIGINT']) process.once(signal, () => {
  server.close(async () => { listener.release(true); await pool.end(); });
  for (const socket of awaitingRequest) socket.destroy();
});
