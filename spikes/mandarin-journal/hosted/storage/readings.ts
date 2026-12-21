import type { Pool, PoolClient } from 'pg';
import { discussionSource, nextReadingPosition, readingOpening, readingProgress } from '../../reading.ts';
import { requireSession } from './sessions.ts';
import { scoped, type RequestScope } from './transaction.ts';

type Row = {
  document_id: string; title: string; kind: string; source_url: string | null;
  import_method: 'builtin' | 'url' | 'paste' | 'extension' | 'pdf';
  bookmark: string | null; visited_at: Date | null; sitting_known: boolean; sitting_start: string | null;
  finished: boolean; revision: number;
  current_index: number | null; through_chars: number | null; start_chars: number | null;
  last_index: number; total: number;
};

// A few indexed anchors per document. No body text is needed for the library or a save.
const summaries = `
  select d.document_id,d.title,d.kind,d.source_url,d.import_method,
    p.bookmark,p.visited_at,p.sitting_known,p.sitting_start,p.finished,p.revision,
    b.position as current_index,b.through_chars,s.through_chars as start_chars,
    last_block.position as last_index,last_block.through_chars as total
  from journal.readings d join journal.reading_progress p using (learner_id,document_id)
  join lateral (
    select position,through_chars from journal.reading_paragraphs
    where learner_id=d.learner_id and document_id=d.document_id order by position desc limit 1
  ) last_block on true
  left join journal.reading_paragraphs b on b.learner_id=d.learner_id and b.document_id=d.document_id and b.paragraph_id=p.bookmark
  left join journal.reading_paragraphs s on s.learner_id=d.learner_id and s.document_id=d.document_id and s.paragraph_id=p.sitting_start
  where d.learner_id=$1`;

function summary(row: Row) {
  const progress = row.current_index === null ? null : readingProgress(row.current_index + 1, row.last_index + 1,
    row.through_chars!, row.total, row.sitting_known ? row.start_chars ?? 0 : undefined);
  return { id: row.document_id, title: row.title, kind: row.kind, sourceUrl: row.source_url,
    importMethod: row.import_method, bookmark: row.bookmark, finished: row.finished, revision: row.revision, progress };
}

export function library(pool: Pool, scope: RequestScope) {
  return scoped(pool, scope, async (db, owner) => {
    const result = await db.query<Row>(summaries + `
      and not exists (select from journal.board_groups g where g.learner_id=d.learner_id and g.group_id=d.document_id)
      order by p.finished, p.bookmark is null, d.position desc`, [owner]);
    return result.rows.map(summary);
  });
}

export async function paragraphs(db: PoolClient, owner: string, documentId: string) {
  const blocks = await db.query<{ id: string; text: string; heading: boolean }>(`
    select paragraph_id as id,body as text,heading from journal.reading_paragraphs
    where learner_id=$1 and document_id=$2 order by position`, [owner, documentId]);
  return blocks.rows.map(({ id, text, heading }) => ({ id, text, ...(heading && { kind: 'heading' as const }) }));
}

export function openReading(pool: Pool, scope: RequestScope, documentId: string) {
  return scoped(pool, scope, async (db, owner) => {
    const { rows } = await db.query<Row>(summaries + ' and d.document_id=$2', [owner, documentId]);
    if (!rows.length) return null;
    return { ...summary(rows[0]), paragraphs: await paragraphs(db, owner, documentId) };
  });
}

type Position = { paragraphId: string; revision: number; setBookmark: boolean };
export function savePosition(pool: Pool, scope: RequestScope, sid: string, documentId: string, input: Position) {
  return scoped(pool, scope, async (db, owner) => {
    // Authorization holds the same learner lock as logout and every other device.
    // Check the session here too, after any delay receiving the request body.
    await requireSession(db, sid);
    const read = async () => (await db.query<Row>(summaries + ' and d.document_id=$2', [owner, documentId])).rows[0];
    const row = await read();
    if (!row) return null;
    const target = await db.query<{ position: number }>(`
      select position from journal.reading_paragraphs
      where learner_id=$1 and document_id=$2 and paragraph_id=$3`, [owner, documentId, input.paragraphId]);
    if (!target.rows.length) return null;
    if (row.revision !== input.revision) return { stale: true } as const;
    const reached = target.rows[0].position;
    const at = new Date().toISOString();
    const next = nextReadingPosition({
      bookmark: row.bookmark ?? undefined, lastVisit: row.visited_at?.toISOString(),
      sittingStart: row.sitting_known ? row.sitting_start : undefined, finished: row.finished,
    }, { ...input, at, forward: reached > (row.current_index ?? -1), last: reached === row.last_index });
    const changed = await db.query(`
      update journal.reading_progress set bookmark=$3, visited_at=$4, sitting_known=true, sitting_start=$5,
        finished=$6, revision=revision+1,
        visit_order=(select coalesce(max(visit_order),-1)+1 from journal.reading_progress where learner_id=$1)
      where learner_id=$1 and document_id=$2 and revision=$7`,
    [owner, documentId, next.bookmark, at, next.sittingStart, next.finished, input.revision]);
    if (changed.rowCount !== 1) throw new Error('Lost reading lock');
    return summary(await read());
  });
}

export async function recentReadings(db: PoolClient, owner: string, source: string) {
  const { rows } = await db.query<{ title: string; body: string }>(`
    select d.title,b.body from journal.reading_progress p
    join journal.readings d using (learner_id,document_id)
    join journal.reading_paragraphs b using (learner_id,document_id)
    where p.learner_id=$1 and p.visit_order is not null and b.position=0
    order by p.visited_at desc nulls last,p.visit_order desc limit 3`, [owner]);
  return rows.map(r => readingOpening(r.title, r.body, source));
}

export async function readingDiscussion(db: PoolClient, owner: string, documentId: string) {
  const { rows } = await db.query<{ title: string; bookmark: string | null }>(`
    select d.title,p.bookmark from journal.readings d join journal.reading_progress p using (learner_id,document_id)
    where d.learner_id=$1 and d.document_id=$2`, [owner, documentId]);
  if (!rows.length) throw new Error('Missing discussion source');
  return discussionSource({ title: rows[0].title, paragraphs: await paragraphs(db, owner, documentId) },
    rows[0].bookmark ?? undefined);
}
