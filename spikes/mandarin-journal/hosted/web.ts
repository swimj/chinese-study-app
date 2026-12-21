import { readFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { z } from 'zod';
import { AttachmentError } from '../attachments.ts';
import { authenticate, InvalidToken } from './auth.ts';
import { browserConfig, start, webAddress } from './config.ts';
import { RequestConflict } from './capture.ts';
import { history, reopen, save } from './storage/captures.ts';
import { checkSession, signOut } from './storage/sessions.ts';
import { AccessDenied } from './storage/transaction.ts';
import { gesture, InvalidFocus, NoEntry } from './reader.ts';
import * as chat from './storage/replies.ts';
import * as reader from './storage/lookups.ts';
import { library, openReading, savePosition } from './storage/readings.ts';
import { ImportError } from '../import-validation.ts';
import { importUrl, urlRequest } from './storage/url-import.ts';
import { stage } from './stages.ts';

const urlImport = process.env.JOURNAL_URL_IMPORT === 'on';
const config = browserConfig();
const address = webAddress();
const maxBody = 1536 * 1024;
const { pool, release } = await start('web');
const asset = (name: string) => readFileSync(new URL('./public/' + name, import.meta.url), 'utf8');
const shell = asset('index.html').replaceAll('ISSUER', config.issuer).replaceAll('PUBLISHABLE', config.publishable);
const client = asset('journal.js'), style = asset('journal.css');
const requestKey = z.strictObject({ requestId: z.uuid() });
const position = z.strictObject({ paragraphId: z.uuid(), revision: z.int().nonnegative(), setBookmark: z.boolean() });
const capture = z.strictObject({
  requestId: z.uuid(), note: z.string().max(20000).refine(value => !!value.trim()),
  jpeg: z.base64().optional(),
});

async function body(req: IncomingMessage) {
  if (req.headers['content-type'] !== 'application/json') throw new AttachmentError(400, 'Expected JSON');
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    if ((size += chunk.length) > maxBody) throw new AttachmentError(413, 'Body too large');
    chunks.push(chunk);
  }
  let data: unknown;
  try {
    data = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)));
  } catch {
    throw new AttachmentError(400, 'Expected UTF-8 JSON');
  }
  return data;
}

function parseCapture(data: unknown) {
  const { requestId, note, jpeg } = capture.parse(data);
  return { requestId, note, jpeg: jpeg === undefined ? null : Buffer.from(jpeg, 'base64') };
}

async function route(req: IncomingMessage, res: ServerResponse) {
  const send = (status: number, data = '', type = 'text/plain') => {
    // Keep empty foreign and missing responses identical through a streaming proxy.
    if (!data && status !== 204) res.setHeader('Content-Length', 0);
    res.writeHead(status, { 'Content-Type': type });
    res.end(data);
  };
  const json = (data: unknown) => send(200, JSON.stringify(data), 'application/json');
  const path = req.url ?? '';
  const probe = address.host === '::' && req.method === 'GET' && path === '/health' &&
    req.headers.host === 'healthcheck.railway.app';
  if (req.headersDistinct.host?.length !== 1 ||
      (!probe && req.headers.host !== new URL(config.origin).host) ||
      (req.headers.origin !== undefined && req.headers.origin !== config.origin)) return send(403);
  const length = Number(req.headers['content-length'] ?? 0);
  if (length > maxBody) return send(413);
  if ((req.method !== 'POST' || path === '/api/sign-out') &&
      (req.headers['transfer-encoding'] || length > 0)) return send(400);
  if (req.method === 'GET') {
    if (path === '/health') return send(200, 'ok');
    if (path === '/') return send(200, shell, 'text/html; charset=utf-8');
    if (path === '/journal.js') return send(200, client, 'text/javascript');
    if (path === '/journal.css') return send(200, style, 'text/css');
  }

  const conversation = /^\/api\/(?:quick\/([a-f0-9-]{36})|saves\/([a-f0-9-]{36})\/tutor)(?:\/(retry|close))?$/.exec(path);
  const piece = /^\/api\/saves\/([a-f0-9-]{36})(\/image)?$/.exec(path);
  const lookup = /^\/api\/saves\/([a-f0-9-]{36})\/lookups(?:\/([a-f0-9-]{36})(?:\/(wrong)(?:\/([a-f0-9-]{36}))?)?)?$/.exec(path);
  const reading = /^\/api\/readings(?:\/([a-f0-9-]{36})(\/position)?)?$/.exec(path);
  const post = req.method === 'POST';
  if (conversation) {
    const [, thread, pieceId, action] = conversation;
    if (!z.uuid().safeParse(thread ?? pieceId).success || (action === 'close' && !thread) ||
        (!post && (action || req.method !== 'GET'))) return send(404);
  } else if (path === '/api/quick') {
    if (!post && req.method !== 'GET') return send(404);
  } else if (reading) {
    if (req.method !== (reading[2] ? 'POST' : 'GET') ||
        (reading[1] && !z.uuid().safeParse(reading[1]).success)) return send(404);
  } else if (lookup) {
    const [, parent, id, wrong, flag] = lookup;
    if ([parent, id, flag].some(value => value && !z.uuid().safeParse(value).success)) return send(404);
    const list = !id;
    const read = req.method === 'GET' && (!wrong || flag);
    const write = post && (list || (wrong && !flag));
    if (!read && !write) return send(404);
  } else if (post ? !['/api/saves', '/api/sign-out', '/api/readings/import'].includes(path) :
    req.method !== 'GET' || (!piece && !['/api/view', '/api/saves'].includes(path))) return send(404);
  if (post && req.headers.origin !== config.origin) return send(403);
  const { scope, view, sid } = await authenticate(pool, config, req.headers.authorization);
  if ('x-learner-id' in req.headers || 'x-journal-learner' in req.headers) return send(400);
  if (path === '/api/sign-out') {
    if (req.headers['x-journal-session'] !== sid) return send(409);
    await signOut(pool, scope, sid);
    return send(204);
  }
  await checkSession(pool, scope, sid);
  if (path === '/api/view') return json({ view, sid, urlImport });
  if (req.headers['x-journal-view'] !== view) return send(409);
  if (path === '/api/quick') {
    const result = post ? await chat.startQuick(pool, scope, requestKey.parse(await body(req)).requestId)
      : await chat.listQuick(pool, scope);
    await checkSession(pool, scope, sid);
    return json(result);
  }
  if (conversation) {
    const [, threadId, pieceId, action] = conversation;
    const target: chat.Target = threadId ? { kind: 'quick', threadId } : { kind: 'tutor', pieceId };
    let result;
    if (!post) result = await chat.readMessages(pool, scope, target);
    else if (action === 'close') {
      z.strictObject({}).parse(await body(req));
      result = await chat.closeQuick(pool, scope, threadId);
    } else if (action === 'retry') {
      const { jobId } = z.strictObject({ jobId: z.uuid() }).parse(await body(req));
      result = await chat.retryReply(pool, scope, target, jobId);
    } else {
      const input = chat.sendBody.parse(await body(req));
      await stage('reply.accepted', scope.learnerId);
      result = threadId ? await chat.sendQuick(pool, scope, threadId, input)
        : await chat.askTutor(pool, scope, pieceId, input);
    }
    await checkSession(pool, scope, sid);
    return result ? json(result) : send(404);
  }
  if (path === '/api/readings/import') {
    const failure = (status: number, message: string) => send(status, JSON.stringify({ message }), 'application/json');
    if (!urlImport) return failure(503, 'Adding readings from the web is turned off.');
    const input = urlRequest.parse(await body(req));
    try {
      const result = await importUrl(pool, scope, sid, input);
      await checkSession(pool, scope, sid);
      return json(result);
    } catch (error) {
      if (!(error instanceof ImportError)) throw error;
      await checkSession(pool, scope, sid);
      return failure(error.status, error.message);
    }
  }
  if (reading) {
    const id = reading[1];
    if (post) {
      const input = position.parse(await body(req));
      await stage('reading.accepted', scope.learnerId);
      const result = await savePosition(pool, scope, sid, id, input);
      await checkSession(pool, scope, sid);
      if (!result) return send(404);
      return 'stale' in result ? send(412) : json(result);
    }
    const result = id ? await openReading(pool, scope, id) : await library(pool, scope);
    await checkSession(pool, scope, sid);
    return result ? json(result) : send(404);
  }
  if (lookup) {
    const [, parent, id, , flag] = lookup;
    const result = !post ? await reader.history(pool, scope, parent, id, flag) :
      id ? await reader.wrong(pool, scope, parent, id, requestKey.parse(await body(req)).requestId) :
        await reader.lookup(pool, scope, release, parent, gesture.parse(await body(req)));
    await checkSession(pool, scope, sid);
    return result ? json(result) : send(404);
  }
  if (!piece) {
    const input = post ? parseCapture(await body(req)) : null;
    if (input) await stage('save.accepted', scope.learnerId);
    const result = input ? await save(pool, scope, input) : await history(pool, scope);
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
  const { saved, media } = opened;
  const reference = saved?.reference;
  const display = saved && { title: saved.title, detail: saved.detail, source: saved.source, word: saved.word,
    reference: reference && { kind: reference.kind, label: reference.label, quote: reference.quote,
      ...(reference.documentId && { documentId: reference.documentId, paragraphId: reference.paragraphId }) }, media };
  return json({ note, ...(display && { piece: display }), image: !!jpeg, result, status: status === 'unrequested' ? status : status === 'done' ? 'ready' :
    ['cancelled', 'failed'].includes(status) ? 'failed' : 'pending' });
}

const server = createServer({ requestTimeout: 30000, headersTimeout: 10000, connectionsCheckingInterval: 1000 }, (req, res) => {
  delete req.headers.cookie;
  delete req.headersDistinct.cookie;
  for (let i = req.rawHeaders.length - 2; i >= 0; i -= 2) {
    if (req.rawHeaders[i].toLowerCase() === 'cookie') req.rawHeaders.splice(i, 2);
  }
  const deadline = setTimeout(() => res.destroy(), 45000);
  res.once('close', () => clearTimeout(deadline));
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
      error instanceof chat.ConversationChanged ? 412 : error instanceof RequestConflict || error instanceof NoEntry ? 422 : error instanceof AttachmentError ? error.status :
      error instanceof z.ZodError || error instanceof InvalidFocus ? 400 : 500;
    if (!res.headersSent) res.writeHead(status);
    res.end();
  });
});
function expirePreviews() {
  pool.query('select journal.expire_reading_previews()')
    .catch(() => console.warn('Reading preview cleanup unavailable.'));
}
expirePreviews();
const cleanup = setInterval(expirePreviews, 60_000).unref();
server.listen(address, () => console.log('Journal web ready'));
for (const signal of ['SIGTERM', 'SIGINT']) process.once(signal, () => {
  clearInterval(cleanup);
  server.close(async () => { await pool.end(); release.close(); });
});
