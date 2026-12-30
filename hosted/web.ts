import { contentPath, contentResponse, imageBytes } from '../src/server/content.ts';
import { content } from './storage/content.ts';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { Socket } from 'node:net';
import { assetFor, operatorOnly } from '../src/server/assets.ts';
import { journalResponse, jsonBodyLimit, jsonTooLarge } from '../src/server/http-response.ts';
import type { PoolClient } from 'pg';
import { chromeExtensionOrigin, extensionImport, extensionImportPath } from '../src/reading/extension-import.ts';
import { learningMomentPath, learningMomentRequest } from '../src/tutor/external-learning-moment.ts';
import { authenticate, authenticateConnection, connectionBearer, InvalidToken, InvitationUnavailable } from './auth.ts';
import { browserConfig, schemaStatus, start, webAddress } from './config.ts';
import { invitationService } from './invitations.ts';
import { deploymentStatus, receiveStatus } from './status.ts';
import { operatorAccounts } from './storage/access.ts';
import { operatorConnection } from './storage/connections.ts';
import { confirmation, confirmationBytes, confirmReports, reportFile, reportRoute, reports } from './storage/reports.ts';
import { requireSession, signOut } from './storage/sessions.ts';
import { AccessDenied, scoped, type RequestScope } from './storage/transaction.ts';

const config = browserConfig();
const invitations = invitationService(config.origin, config.instance, process.env.CLERK_SECRET_KEY);
const address = webAddress();
const { pool } = await start('web');
const asset = (name: string) => readFileSync(new URL('../public/' + name, import.meta.url), 'utf8');
const shell = asset('sign-in.html').replaceAll('ISSUER', config.issuer).replaceAll('PUBLISHABLE', config.publishable);
const client = asset('sign-in.js'), style = asset('sign-in.css');

const waiting = new Map<string, () => void>();
const watching = new Map<string, Set<() => void>>();
const listener = await pool.connect();
listener.on('error', () => process.exit(1));
listener.on('notification', ({ channel, payload }) => {
  if (!payload) return;
  if (channel === 'journal_access') watching.get(payload)?.forEach(wake => wake());
  else if (channel === 'journal_status_reply') receiveStatus(payload);
  else waiting.get(payload)?.();
});
await listener.query('listen journal_reply; listen journal_access; listen journal_status_reply');

// A connected idle page should close too. Subscribe before rechecking its
// generation so a concurrent disable can't fall between those operations.
// No database connection is held while waiting for the notification.
async function watchAccess(res: ServerResponse, scope: RequestScope, sid: string) {
  let resolve!: () => void;
  const promise = new Promise<void>(wake => { resolve = wake; });
  const pages = watching.get(scope.learnerId) ?? new Set();
  watching.set(scope.learnerId, pages);
  pages.add(resolve);
  const timer = setTimeout(resolve, 45_000);
  res.once('close', resolve);
  try {
    await scoped(pool, scope, db => requireSession(db, sid));
    if (!res.destroyed) await promise;
    if (!res.destroyed) await scoped(pool, scope, db => requireSession(db, sid));
  } finally {
    clearTimeout(timer);
    res.off('close', resolve);
    pages.delete(resolve);
    if (!pages.size) watching.delete(scope.learnerId);
  }
}

type Mail = {
  draft: string; status: number | null; response_headers: Record<string, string | number>; response: Buffer;
};

type Access = { scope: RequestScope; check(db: PoolClient): Promise<void> };

async function enqueue(req: IncomingMessage, res: ServerResponse, { scope, check }: Access,
                       headers: Record<string, string>, payload: Buffer, stream = false) {
  const key = randomUUID();
  await scoped(pool, scope, async (db, id) => {
    await check(db);
    await db.query(`insert into journal.requests (learner_id,id,method,path,headers,payload)
      values ($1,$2,$3,$4,$5,$6)`, [id, key, req.method, req.url, headers, payload]);
    await db.query("select pg_notify('journal_request', $1)", [id]);
  });

  // Revocation blocks delivery (including provisional deltas). Already
  // accepted work still runs for its original owner.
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
        await check(db);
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
  if (method === 'GET') return ['/api/state','/api/history','/api/practice','/api/practice/attempt','/api/operator/activity',
    '/operator/dictionary','/api/dev-notes'].includes(path) ||
    /^\/api\/(attachments|reading|threads|operator\/activity|dev-notes\/screenshots)\//.test(path);
  return method === 'POST' && ['/api/action','/api/attachments','/api/display','/api/practice/time',
    '/api/reader-lookup','/api/reader-lookup/feedback','/api/reader-lookup/shown','/api/capture-guide',
    '/api/dev-notes','/api/dev-notes/screenshots'].includes(path);
}

function parseJson(payload: Buffer): unknown {
  try {
    // PostgreSQL cannot store NUL or lone surrogates. Check decoded strings
    // at every depth so an article can still quote the literal text "\u0000".
    const invalid = /[\u0000\uD800-\uDFFF]/u;
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(payload), (key, value: unknown) => {
      if (invalid.test(key) || (typeof value === 'string' && invalid.test(value))) throw new SyntaxError();
      return value;
    });
  } catch { /* Invalid JSON or encoding. */ }
}

async function readBody(req: IncomingMessage, limit: number) {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    if ((size += chunk.length) > limit) { req.resume(); return; }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks, size);
}

// The server selects the grant for each exact intake POST.
function connectionOperation(req: IncomingMessage) {
  if (req.method !== 'POST') return;
  if (req.url === learningMomentPath && req.headers.origin === undefined) return 'save_learning_moment';
  if (req.url === extensionImportPath && req.headersDistinct.origin?.length === 1 &&
      chromeExtensionOrigin.test(req.headersDistinct.origin[0])) return 'import_article';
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
  const report = reportRoute(req.method, url);
  const status = req.method === 'GET' && url === '/sm/status';
  const sm = status || report;
  if (sm && req.headers.origin !== undefined) return send(403);
  const operation = sm ? operatorConnection : connectionOperation(req);
  const probe = address.host === '::' && req.method === 'GET' && url === '/health' &&
    req.headers.host === 'healthcheck.railway.app';
  if (req.headersDistinct.host?.length !== 1 ||
      (!probe && req.headers.host !== new URL(config.origin).host) ||
      (!operation && (req.method === 'POST' || req.headers.origin !== undefined) && req.headers.origin !== config.origin)) return send(403);
  const length = Number(req.headers['content-length'] ?? 0);
  if (operation) {
    // Leave time for the worker even if the database is slow to authorize.
    const deadline = status ? setTimeout(() => send(503), 7000) : undefined;
    // No browser fallback and no caller-selected headers, query or scope.
    try {
      const access = await authenticateConnection(pool, operation, req.headersDistinct.authorization);
      if (res.writableEnded) return;
      if (['x-journal-session', 'x-journal-view', 'x-learner-id', 'x-journal-learner'].some(name => name in req.headers))
        return send(400);
      if (status) {
        if (req.headers['transfer-encoding'] || length > 0) return send(400);
        const applied = await scoped(pool, access.scope, async db => {
          await access.check(db);
          return schemaStatus(db);
        });
        clearTimeout(deadline);
        if (res.writableEnded || res.destroyed) return;
        const result = await deploymentStatus(pool, applied);
        return send(200, JSON.stringify(result), 'application/json; charset=utf-8');
      }
      if (report && report.kind !== 'confirm') {
        if (req.headers['transfer-encoding'] || length > 0) return send(400);
        const file = await scoped(pool, access.scope, async (db, id) => {
          await access.check(db);
          if (report.kind === 'read') return { body: await reports(db, id), type: 'application/json; charset=utf-8' };
          return reportFile(db, id, report.id, report.extension);
        });
        return file ? send(200, file.body, file.type) : send(404);
      }
      if (req.headersDistinct['content-type']?.length !== 1 ||
          req.headers['content-type']?.split(';')[0] !== 'application/json') return send(415);
      const article = operation === 'import_article';
      const limit = report ? confirmationBytes : article ? jsonBodyLimit : 64 * 1024;
      const payload = length > limit ? undefined : await readBody(req, limit);
      if (!payload) return article ? send(413, JSON.stringify({ error: jsonTooLarge }), 'application/json') : send(413);
      if (report) {
        const input = confirmation.safeParse(parseJson(payload));
        if (!input.success) return send(400);
        await scoped(pool, access.scope, async db => {
          await access.check(db);
          await confirmReports(db, input.data.ids);
        });
        return send(204);
      }
      const input = (article ? extensionImport : learningMomentRequest).safeParse(parseJson(payload));
      if (!input.success) return send(400);
      return await enqueue(req, res, access, { 'content-type': 'application/json' }, Buffer.from(JSON.stringify(input.data)));
    } catch (error) {
      if (res.writableEnded) return;
      if (error instanceof AccessDenied || error instanceof InvalidToken) return send(401);
      if (status) return send(503);
      throw error;
    } finally {
      clearTimeout(deadline);
    }
  }
  if (connectionBearer(req.headersDistinct.authorization)) return send(401);
  if (length > jsonBodyLimit) return send(413);
  if ((req.method !== 'POST' || path === '/api/sign-out' || path === '/api/view') &&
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
  const opening = url === '/api/view' && req.method === 'POST';
  const zone = req.headers['x-journal-time-zone'];
  const firstVisit = opening && invitations.accepts ?
    { accepts: invitations.accepts, zone: typeof zone === 'string' ? zone : undefined } : undefined;
  const { scope, view, sid } = await authenticate(pool, config, req.headers.authorization, firstVisit);
  if (url === '/api/sign-out' && req.method === 'POST') {
    if (req.headers['x-journal-session'] !== sid) return send(403);
    await signOut(pool, scope, sid);
    return send(204);
  }
  if (url === '/api/access' && req.method === 'GET') {
    if (req.headers['x-journal-view'] !== view) return send(403);
    await watchAccess(res, scope, sid);
    return send(204);
  }
  const operator = await scoped(pool, scope, async (db, id) => {
    await requireSession(db, sid);
    return (await db.query<{operator: boolean}>('select operator from journal.settings where learner_id=$1', [id])).rows[0].operator;
  });
  if (opening || (url === '/api/view' && req.method === 'GET'))
    return send(200, JSON.stringify({ view, sid, operator, watch: !!firstVisit && !operator }), 'application/json');
  if (req.headers['x-journal-view'] !== view) return send(403);
  if (operatorOnly(path) && !operator) return send(404);
  if (req.method === 'GET' && (path === '/api/screen' || operatorOnly(path))) {
    const resource = await assetFor(path === '/api/screen' ? '/' : path, operator);
    if (resource) return send(200, resource.bytes, resource.type);
  }
  // Never enqueue invitation addresses. The operator/session transaction
  // has already released its connection before contacting Clerk.
  if (url === '/api/operator/invitations') {
    let input: unknown;
    if (req.method === 'POST') {
      if (req.headersDistinct.origin?.length !== 1) return send(403);
      if (req.headersDistinct['content-type']?.length !== 1 ||
          req.headers['content-type']?.split(';')[0] !== 'application/json') return send(415);
      const payload = length > 1024 ? undefined : await readBody(req, 1024);
      if (!payload) return send(413);
      input = parseJson(payload);
      if (input === undefined) return send(400);
    } else if (req.method !== 'GET') return send(404);
    const result = await invitations.handle(input, operatorAccounts(pool, scope, sid, config.issuer));
    return send(result.status, JSON.stringify(result.body), 'application/json; charset=utf-8');
  }
  if (!permitted(req.method, path)) return send(404);
  if (req.method === 'GET' && contentPath(path)) {
    const result = await scoped(pool,scope,async (db,id) => {
      await requireSession(db,sid);
      return contentResponse(content(db,id),url,operator);
    });
    if (Buffer.isBuffer(result.body)) {
      const bytes = await imageBytes(url, result.body);
      return bytes ? send(200, bytes, 'image/jpeg') : send(404);
    }
    return journalResponse(req,res,performance.now()).json(result.status,result.body);
  }
  const payload = await readBody(req, jsonBodyLimit);
  if (!payload) return send(413);
  // Persist only the fields consumed by the common handler. No credentials,
  // client-supplied scope, forwarding headers or session tokens enter jobs.
  const headers: Record<string, string> = {};
  for (const name of ['content-type', 'accept', 'x-practice-interval', 'x-journal-request', 'x-journal-zone']) {
    const value = req.headers[name];
    if (typeof value === 'string') headers[name] = value;
  }
  if (headers['x-journal-request'] !== undefined &&
      !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(headers['x-journal-request'])) return send(400);
  let stream = false;
  if (headers['content-type']?.split(';')[0] === 'application/json') {
    const input = parseJson(payload);
    if (input === undefined) return send(400);
    if (input && typeof input === 'object') {
      if ('learnerId' in input || 'learner_id' in input || 'operator' in input) return send(400);
      const action = input as Record<string, unknown>;
      stream = url === '/api/action' && !!headers.accept?.split(',').some(t => t.trim() === 'application/x-ndjson') &&
        (action.type === 'chat' || (action.type === 'tutor' && !action.wordReplyTo && !action.captureQuestionId));
    }
  }
  await enqueue(req, res, { scope, check: db => requireSession(db, sid) }, headers, payload, stream);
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
    const status = error instanceof InvalidToken ? 401 : error instanceof AccessDenied ? 403 : error instanceof InvitationUnavailable ? 503 :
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

// Retention runs independently of collection traffic and worker wakeups.
async function expireReports() {
  try { await pool.query('select journal.expire_reports()'); }
  catch { console.warn('Developer note cleanup failed. Will retry in one hour.'); }
}
void expireReports();
setInterval(expireReports, 60 * 60 * 1000).unref();
server.listen(address, () => { console.log('Journal web ready'); process.send?.({ type: 'listening' }); });
for (const signal of ['SIGTERM', 'SIGINT']) process.once(signal, () => {
  server.close(async () => { listener.release(true); await pool.end(); });
  for (const pages of watching.values()) pages.forEach(wake => wake());
  for (const socket of awaitingRequest) socket.destroy();
});
