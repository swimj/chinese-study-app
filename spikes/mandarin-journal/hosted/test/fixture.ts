import { createHash } from 'node:crypto';
import { Pool } from 'pg';

// A synthetic 1x1 grayscale baseline JPEG. Distinct comment bytes let tests
// distinguish screenshots without relying on a learner's files or a decoder.
export function image(marker: number) {
  const table = [1, ...Array(15).fill(0), 0];
  return Buffer.from([
    255,216, 255,254,0,3,marker,
    255,219,0,67,0,...Array(64).fill(1),
    255,192,0,11,8,0,1,0,1,1,1,17,0,
    255,196,0,38,0,...table,16,...table,
    255,218,0,8,1,1,0,0,63,0,63,255,217,
  ]);
}

// Source keys remain local to this fixture. The destination assigns fresh UUIDs.
export function example(marker: number) {
  const source = { id: 'local-piece-1', text: '这是哪儿？', screenshot: image(marker) };
  const digest = createHash('sha256').update(source.screenshot).digest('hex');
  return {
    source,
    capture: { requestId: source.id, note: source.text, jpeg: source.screenshot },
    expected: { note: source.text, digest, size: source.screenshot.length, media: 'image/jpeg' },
  };
}

export function connect(user: string, max = 4) {
  const host = process.env.JOURNAL_TEST_SOCKET;
  if (!host?.match(/^\/tmp\/journal\.[a-zA-Z0-9]{8}$/)) throw new Error('Run npm run test:hosted');
  return new Pool({ user, host, max, port: 5432, database: 'postgres', connectionTimeoutMillis: 5000, statement_timeout: 10000 });
}
