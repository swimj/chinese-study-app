import { readFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { z } from 'zod';
import { AttachmentError } from '../attachments.ts';
import { authenticate, InvalidToken } from './auth.ts';
import { browserConfig, start } from './config.ts';
import { RequestConflict } from './capture.ts';
import { history, reopen, save } from './storage/captures.ts';
import { checkSession, signOut } from './storage/sessions.ts';
import { AccessDenied } from './storage/transaction.ts';

const config = browserConfig();
const { pool, release } = await start('web');
const asset = (name: string) => readFileSync(new URL('./public/' + name, import.meta.url), 'utf8');
const shell = asset('index.html').replaceAll('ISSUER', config.issuer).replaceAll('PUBLISHABLE', config.publishable);
const client = asset('journal.js'), style = asset('journal.css');
const capture = z.strictObject({
  requestId: z.uuid(), note: z.string().max(20000).refine(value => !!value.trim()),
  jpeg: z.base64().optional(),
});

async function body(req: IncomingMessage) {
  if (req.headers['content-type'] !== 'application/json') throw new AttachmentError(400, 'Expected JSON');
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    if ((size += chunk.length) > 1572864) throw new AttachmentError(413, 'Body too large');
    chunks.push(chunk);
  }
  let data: unknown;
  try {
    data = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)));
  } catch {
    throw new AttachmentError(400, 'Expected UTF-8 JSON');
  }
  const { requestId, note, jpeg } = capture.parse(data);
  return { requestId, note, jpeg: jpeg === undefined ? null : Buffer.from(jpeg, 'base64') };
}

async function route(req: IncomingMessage, res: ServerResponse) {
  const send = (status: number, data = '', type = 'text/plain') => {
    res.writeHead(status, { 'Content-Type': type });
    res.end(data);
  };
  const json = (data: unknown) => send(200, JSON.stringify(data), 'application/json');
  if (req.headers.host !== new URL(config.origin).host) return send(403);
  const path = req.url ?? '';
  if (req.method === 'GET') {
    if (path === '/health') return send(200, 'ok');
    if (path === '/') return send(200, shell, 'text/html; charset=utf-8');
    if (path === '/journal.js') return send(200, client, 'text/javascript');
    if (path === '/journal.css') return send(200, style, 'text/css');
  }

  const piece = /^\/api\/saves\/([a-f0-9-]{36})(\/image)?$/.exec(path);
  const post = req.method === 'POST';
  if (post ? !['/api/saves', '/api/sign-out'].includes(path) :
    req.method !== 'GET' || (!piece && !['/api/view', '/api/saves'].includes(path))) return send(404);
  if ((post || req.headers.origin !== undefined) && req.headers.origin !== config.origin) return send(403);
  const { scope, view, sid } = await authenticate(pool, config, req.headers.authorization);
  if ('x-learner-id' in req.headers || 'x-journal-learner' in req.headers) return send(400);
  if (path !== '/api/saves' || !post) {
    if (req.headers['transfer-encoding'] || Number(req.headers['content-length'] ?? 0) > 0) return send(400);
  }
  if (path === '/api/sign-out') {
    if (req.headers['x-journal-session'] !== sid) return send(409);
    await signOut(pool, scope, sid);
    return send(204);
  }
  await checkSession(pool, scope, sid);
  if (path === '/api/view') return json({ view, sid });
  if (req.headers['x-journal-view'] !== view) return send(409);
  if (!piece) {
    const result = post ? await save(pool, scope, await body(req)) : await history(pool, scope);
    await checkSession(pool, scope, sid);
    return json(result);
  }
  if (!z.uuid().safeParse(piece[1]).success) return send(404);
  const opened = await reopen(pool, scope, piece[1]);
  await checkSession(pool, scope, sid);
  if (!opened) return send(404);
  const { note, jpeg, status, result } = opened;
  if (piece[2]) {
    if (!jpeg) return send(404);
    res.writeHead(200, { 'Content-Type': 'image/jpeg' });
    return res.end(jpeg);
  }
  return json({ note, image: !!jpeg, result, status: status === 'done' ? 'ready' :
    ['cancelled', 'failed'].includes(status) ? 'failed' : 'pending' });
}

const server = createServer({ requestTimeout: 30000, headersTimeout: 10000 }, (req, res) => {
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Security-Policy', [
    "default-src 'none'", "base-uri 'none'", "frame-ancestors 'none'", "form-action 'self'",
    "style-src 'self' 'unsafe-inline'", "img-src 'self' blob: data: https://img.clerk.com",
    "font-src 'self' data:", 'frame-src https://challenges.cloudflare.com ' + config.issuer,
    "script-src 'self' https://challenges.cloudflare.com https://*.protect.clerk.com " + config.issuer,
    "connect-src 'self' https://*.protect.clerk.com:* " + config.issuer,
  ].join('; '));
  route(req, res).catch(error => {
    const status = error instanceof InvalidToken ? 401 : error instanceof AccessDenied ? 403 :
      error instanceof RequestConflict ? 422 : error instanceof AttachmentError ? error.status :
      error instanceof z.ZodError ? 400 : 500;
    if (!res.headersSent) res.writeHead(status);
    res.end();
  });
});
server.listen(8787, '127.0.0.1', () => console.log('Journal web ready'));
for (const signal of ['SIGTERM', 'SIGINT']) process.once(signal, () => {
  server.close(async () => { await pool.end(); release.close(); });
});
