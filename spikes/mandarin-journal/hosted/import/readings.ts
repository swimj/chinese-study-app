import { z } from 'zod';
import { readingCharacters, readingDocuments, readingFinishes, recentReadingIds } from '../../reading.ts';
import { sha256 } from '../source/manifest.ts';
import { compareRows, relation, type Area } from './area.ts';
import { instant } from './foundation.ts';

export const readingTables = ['readings','reading_paragraphs','reading_progress','reading_imports'] as const;

// These documents aren't in the SQLite blob. Changing the shipped text
// requires deliberate review of existing anchors and a converter bump.
const builtins = '78b43748c1a85827937dfc44756cd0cbf930edfd93f109fb99a50468b52a4b7f';
const key = z.string().min(1).regex(/^[^/]+$/);
const content = {
  id: key, title: z.string(), kind: z.string(),
  paragraphs: z.array(z.strictObject({ id: key, text: z.string(), kind: z.literal('heading').optional() })).min(1),
};
const readingState = z.object({
  imports: z.array(z.union([
    z.strictObject({ ...content, sourceUrl: z.string().min(1), importMethod: z.enum(['paste','extension']).optional() }),
    z.strictObject({ ...content, importMethod: z.literal('pdf') }),
  ])),
  positions: z.record(key, key), bookmarkedAt: z.record(key, z.string()).default({}),
  sittingStarts: z.record(key, key.nullable()).optional(), finished: z.record(key, z.literal(true)),
});

export const readings: Area = ({ state, rows }, id) => {
  if (sha256(Buffer.from(JSON.stringify(readingDocuments))) !== builtins) throw new Error('Unexpected built-in readings');
  const { imports, positions, bookmarkedAt, sittingStarts, finished } = readingState.parse({
    ...state.reading, finished: readingFinishes(state.reading),
  });
  const docs = [...readingDocuments, ...imports];
  const documents = docs.map((doc, position) => ({
    document_id: id('reading', doc.id), position, title: doc.title, kind: doc.kind,
    source_url: 'sourceUrl' in doc ? doc.sourceUrl ?? null : null,
    import_method: position < readingDocuments.length ? 'builtin' : doc.importMethod ?? 'url',
    snapshot_digest: null, builtin_version: position < readingDocuments.length ? builtins : null,
  }));
  const paragraphs = docs.flatMap((doc, i) => {
    let through = 0;
    return doc.paragraphs.map((p, position) => {
      through += readingCharacters(p.text);
      return {
        document_id: documents[i].document_id, paragraph_id: id('paragraph', doc.id + '/' + p.id),
        position, body: p.text, heading: p.kind === 'heading', through_chars: through,
      };
    });
  });
  // Preserve tie order, including the fallback order for undated bookmarks.
  const order = new Map(recentReadingIds({ ...state.reading, bookmarkedAt }).reverse().map((key, i) => [key, i]));
  const progress = docs.map((doc, i) => {
    const paragraph = (key?: string | null) => key ? id('paragraph', doc.id + '/' + key) : null;
    return {
      document_id: documents[i].document_id, bookmark: paragraph(positions[doc.id]),
      visited_at: instant(bookmarkedAt[doc.id]), visit_order: order.get(doc.id) ?? null,
      sitting_known: Object.hasOwn(sittingStarts ?? {}, doc.id), sitting_start: paragraph(sittingStarts?.[doc.id]),
      finished: finished[doc.id] === true, revision: 0,
    };
  });
  const receipts = rows.reading_import_receipts.map(r => ({
    preview_id: null, action_id: id('action', r.action_id), document_id: id('reading', r.document_id),
  }));
  const tables = [
    relation('readings', documents, r => r.document_id),
    relation('reading_paragraphs', paragraphs, r => r.document_id + ':' + r.paragraph_id),
    relation('reading_imports', receipts, r => r.action_id + ':' + r.document_id),
  ];
  return {
    loaded: {
      readingImports: imports.length, readingBlocks: imports.reduce((n, d) => n + d.paragraphs.length, 0),
      builtins: readingDocuments.length, readingReceipts: receipts.length,
      bookmarks: progress.filter(p => p.visited_at).length, positions: progress.filter(p => p.bookmark).length,
      sittingStarts: progress.filter(p => p.sitting_known).length, finishes: progress.filter(p => p.finished).length,
    },
    unknown: {
      visitTimes: progress.filter(p => p.bookmark && !p.visited_at).length,
      sittingStarts: progress.filter(p => p.bookmark && !p.sitting_known).length,
    },
    async load(db, owner) {
      for (const table of tables) await table.load(db, owner);
      await db.query(`insert into journal.reading_progress
        select * from jsonb_populate_recordset(null::journal.reading_progress, $1::jsonb)`,
      [JSON.stringify(progress.map(p => ({ ...p, learner_id: owner })))]);
    },
    async compare(db, owner) {
      for (const table of tables) await table.compare(db, owner);
      const actual = await db.query(`
        select document_id,bookmark,visited_at,visit_order,sitting_known,sitting_start,finished,revision,
          visited_at is distinct from date_trunc('milliseconds', visited_at) as submillisecond
        from journal.reading_progress where learner_id=$1`, [owner]);
      compareRows(progress.map(p => ({ ...p, submillisecond: false })), actual.rows, r => r.document_id);
    },
  };
};
