import type { IncomingMessage, ServerResponse } from 'node:http';
import { promisify } from 'node:util';
import { brotliCompress, constants, gzip } from 'node:zlib';

const brotli = promisify(brotliCompress);
const gzipBuffer = promisify(gzip);
const diagnostics = process.env.JOURNAL_WIRE_LOG === '1';

// Allow a 120,000-character Mandarin article, including JSON escapes and line breaks.
export const jsonBodyLimit = 1024 * 1024;
export const jsonTooLarge = 'Message too large. Send a shorter selection.';

function responseEncoding(header = '') {
  const qualities = new Map<string, number>();
  for (const entry of header.toLowerCase().split(',')) {
    const match = /^\s*([\w*-]+)\s*(?:;\s*q\s*=\s*(0(?:\.\d{0,3})?|1(?:\.0{0,3})?))?\s*$/.exec(entry);
    if (match) qualities.set(match[1], Number(match[2] ?? 1));
  }
  const wildcard = qualities.get('*') ?? 0;
  const br = qualities.get('br') ?? wildcard;
  const gz = qualities.get('gzip') ?? wildcard;
  const identity = qualities.get('identity');
  if (br > 0 && br >= gz && br >= (identity ?? 0)) return 'br';
  if (gz > 0 && gz >= (identity ?? 0)) return 'gzip';
  if (identity === 0 || (identity === undefined && qualities.get('*') === 0)) return null;
  return 'identity';
}

export function journalResponse(req: IncomingMessage, res: ServerResponse, started: number) {
  let bytes = 0;
  let rawBytes = 0;
  let stateKeys: Record<string, number> | undefined;
  if (diagnostics) {
    res.once('close', () => {
      const route = req.url?.split('?')[0].replace(/^(\/api\/(?:attachments|dev-notes\/screenshots|reading|operator\/activity))\/.+$/, '$1/:id');
      console.log(JSON.stringify({ event: 'journal.http', method: req.method, route, status: res.statusCode,
        encoding: res.getHeader('Content-Encoding') ?? 'identity', bytes, rawBytes,
        ms: Math.round((performance.now() - started) * 10) / 10, ...(!res.writableFinished && { aborted: true }), stateKeys }));
    });
  }

  function end(body: string | Buffer, rawLength?: number) {
    if (diagnostics) {
      bytes = Buffer.byteLength(body);
      rawBytes = rawLength ?? bytes;
    }
    res.end(body);
  }

  async function json(status: number, value: unknown) {
    const raw = Buffer.from(JSON.stringify(value));
    if (diagnostics && status === 200 && req.url === '/api/state' && value && typeof value === 'object') {
      stateKeys = Object.fromEntries(Object.entries(value).filter(([, field]) => field !== undefined)
        .map(([key, field]) => [key, Buffer.byteLength(JSON.stringify(field))]));
    }
    return jsonBytes(status, raw);
  }

  function jsonBytes(status: number, raw: Buffer) {
    res.setHeader('Cache-Control', 'no-store');
    return encodedBytes(status, raw, 'application/json; charset=utf-8');
  }

  async function encodedBytes(status: number, raw: Buffer, type: string) {
    const encoding = responseEncoding(req.headers['accept-encoding']);
    res.setHeader('Vary', 'Accept-Encoding');
    if (!encoding) {
      res.writeHead(406).end();
      return;
    }
    let body = raw;
    if (encoding === 'br') body = await brotli(raw, { params: { [constants.BROTLI_PARAM_QUALITY]: 4 } });
    if (encoding === 'gzip') body = await gzipBuffer(raw);
    if (res.destroyed) return;
    if (encoding !== 'identity') res.setHeader('Content-Encoding', encoding);
    res.writeHead(status, { 'Content-Type': type, 'Content-Length': body.length });
    end(body, raw.length);
  }

  // The chat stream flushes individual events as they arrive.
  function line(event: object) {
    if (res.destroyed) return;
    const data = JSON.stringify(event) + '\n';
    if (diagnostics) {
      bytes += Buffer.byteLength(data);
      rawBytes = bytes;
    }
    res.write(data);
  }
  return { end, json, jsonBytes, encodedBytes, line };
}
