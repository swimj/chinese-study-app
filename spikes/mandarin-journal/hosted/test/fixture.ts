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

// The image runs pg_cron in postgres, which prevents cloning it as a template.
export const storageDatabase = process.env.JOURNAL_TEST_NETWORK ? 'fixture' : 'postgres';

export function connect(user: string, max = 4, database = storageDatabase) {
  const host = process.env.JOURNAL_TEST_SOCKET;
  if (!host?.match(/^\/tmp\/journal\.[a-zA-Z0-9]{8}$/)) throw new Error('Run npm run test:hosted');
  return new Pool({ user, host, max, port: 5432, database, connectionTimeoutMillis: 5000, statement_timeout: 10000 });
}

// Synthetic local ledger + catalog pair. Map the source message to the
// hosted piece and the local decision/sense IDs to generated UUIDs.
export function readerExample(who: 'A' | 'B') {
  const a = who === 'A';
  const text = a ? 'AMBER：行！' : 'BLUE：一行字。';
  const start = text.indexOf('行'), end = start + 1;
  const pinyin = a ? 'xíng' : 'háng';
  const gloss = a ? 'to be fine, acceptable, or capable' : 'row or line; classifier for lines of text';
  const label = a ? 'OK, that works' : 'a line of writing';
  const id = '00000000-0000-4000-8000-000000000001', senseId = 'local-sense';
  const at = '2026-01-01T00:00:00.000Z';
  return {
    decision: {
      version: 1, id, startedAt: at, completedAt: at, feedback: null,
      source: { kind: 'chat', threadId: 'thread', messageId: 'local-piece-1' },
      input: { text, kind: 'selection', start, end },
      result: { route: 'catalog', start, end, answer: { span: '行', pinyin, gloss }, evidence: {} },
    } satisfies import('../../reader-ledger.ts').ReaderDecisionRow,
    catalog: {
      version: 1,
      entries: [{ wordId: 'local-word', forms: ['行'], pinyin, senses: [{ senseId, label }] }],
      receipts: [{ decisionId: id, outcome: 'added', senseId, reason: 'Fixture', judgedAt: at,
        flagged: false, model: 'stub', promptHash: null } satisfies import('../../reader-catalog.ts').GrowthReceipt],
    },
  };
}
