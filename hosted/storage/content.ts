import type { PoolClient } from 'pg';
import { threadSummary, type Content } from '../../src/server/content.ts';
import { readingDocuments } from '../../src/reading/reading.ts';
import type { State } from '../../src/journal.ts';

type Turn = State['threads'][number]['turns'][number];

// Used under the same scoped transaction as the session check. No worker,
// full state construction or job submission for single-resource reads.
export function content(db: PoolClient, learner: string): Content {
  return {
    async image(kind, id) {
      const { rows } = await db.query<{ bytes: Buffer }>(
        'select bytes from journal.images where learner_id=$1 and kind=$2 and id=$3',
        [learner, kind, id],
      );
      return rows[0]?.bytes;
    },
    async paragraphs(id) {
      const builtIn = readingDocuments.find((d) => d.id === id);
      if (builtIn) return builtIn.paragraphs;
      const { rows } = await db.query<{ paragraphs: Paragraphs }>(
        "select body->'paragraphs' as paragraphs from journal.documents where learner_id=$1 and id=$2",
        [learner, id],
      );
      return rows[0]?.paragraphs;
    },
    async thread(id) {
      const {
        rows: [thread],
      } = await db.query<{ title: string; revision: string }>(
        `
        select t.title,j.revision + j.practice_revision as revision
        from journal.threads t join journal.journal_head j using(learner_id)
        where t.learner_id=$1 and t.id=$2`,
        [learner, id],
      );
      if (!thread) return null;
      const { rows } = await db.query<{
        id: string;
        role: Turn['role'];
        content: string;
        body: Omit<Turn, 'id' | 'role' | 'text'>;
      }>(
        `
        select id,role,content,body from journal.turns
        where learner_id=$1 and thread_id=$2 order by sequence`,
        [learner, id],
      );
      const turns = rows.map(({ id, role, content, body }) => ({ id, role, text: content, ...body }));
      return { ...threadSummary({ id, title: thread.title, turns }), turns, revision: Number(thread.revision) };
    },
  };
}
type Paragraphs = NonNullable<Awaited<ReturnType<Content['paragraphs']>>>;
