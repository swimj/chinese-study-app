import { createHash, randomUUID } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { z } from 'zod';
import { articleUrl } from '../../import-reading.ts';
import { ImportError, legacyImportWarning, previousArticle } from '../../import-validation.ts';
import { readingCharacters } from '../../reading.ts';
import { download, type Article } from '../download.ts';
import { stage } from '../stages.ts';
import { paragraphs } from './readings.ts';
import { requireSession } from './sessions.ts';
import { scoped, type RequestScope } from './transaction.ts';

export const urlRequest = z.strictObject({
  requestId: z.uuid().toLowerCase(), url: z.string().trim().min(1).max(4096), previewId: z.uuid().optional(),
});
type Input = z.infer<typeof urlRequest>;
type Preview = { previewId: string; title: string; paragraphs: Article['paragraphs'] };
type Result = { documentId: string } | { preview: Preview };
const unavailable = () => new ImportError(422, 'That preview is no longer available. Check the address and try again.');
const conflict = () => new ImportError(422, 'This request already belongs to another import. Try again.');
const busy = () => new ImportError(429, 'Another import is in progress. Try again shortly.');

type Block = { id: string; text: string; heading: boolean; through: number };
export function snapshotDigest(title: string, source: string, kind: string, blocks: Block[]) {
  return createHash('sha256').update(JSON.stringify([title, source, kind,
    blocks.map(p => [p.id, p.text, p.heading, p.through])])).digest();
}

async function append(db: PoolClient, owner: string, article: Article) {
  const document = randomUUID();
  let through = 0;
  const blocks = article.paragraphs.map(({ text, kind }) => {
    through += readingCharacters(text);
    return { id: randomUUID(), text, heading: kind === 'heading', through };
  });
  const digest = snapshotDigest(article.title, article.sourceUrl, article.kind, blocks);
  await db.query(`
    insert into journal.readings(learner_id,document_id,position,title,kind,source_url,import_method,snapshot_digest)
    select $1::uuid,$2,coalesce(max(position),-1)+1,$3,$4,$5,'url',$6
    from journal.readings where learner_id=$1`, [owner,document,article.title,article.kind,article.sourceUrl,digest]);
  await db.query(`
    insert into journal.reading_paragraphs(learner_id,document_id,paragraph_id,position,body,heading,through_chars)
    select $1,$2,(p->>'id')::uuid,n-1,p->>'text',(p->>'heading')::boolean,(p->>'through')::integer
    from jsonb_array_elements($3) with ordinality as blocks(p,n)`, [owner,document,JSON.stringify(blocks)]);
  await db.query(`
    insert into journal.reading_progress(learner_id,document_id,sitting_known,finished)
    values ($1,$2,true,false)`, [owner,document]);
  return document;
}

async function existing(db: PoolClient, owner: string, url: URL) {
  const { rows } = await db.query<{
    id: string; sourceUrl: string; title: string; kind: string; importMethod: 'paste' | 'url' | 'extension';
  }>(`select document_id as id,source_url as "sourceUrl",title,kind,import_method as "importMethod"
    from journal.readings where learner_id=$1 and source_url=$2 order by position`, [owner,url.href]);
  const old = previousArticle(rows, url);
  if (!old || old.importMethod === 'paste') return old?.id;
  const warning = legacyImportWarning({ ...old, importMethod: undefined, paragraphs: await paragraphs(db,owner,old.id) });
  return warning ? undefined : old.id;
}

async function release(db: PoolClient, token: string) {
  const { rows } = await db.query('select journal.release_reading($1) as released', [token]);
  if (!rows[0].released) throw new ImportError(504, 'The import timed out. Try again.');
}

export async function importUrl(pool: Pool, scope: RequestScope, sid: string, input: Input,
                                fetchPage = download): Promise<Result> {
  const { requestId, previewId } = input;
  const url = articleUrl(input.url);
  const fingerprint = createHash('sha256').update(url.href).digest();
  const token = randomUUID();
  const owner = scope.learnerId;

  async function replay(db: PoolClient) {
    const { rows: [prior] } = await db.query(`
      select fingerprint_format,fingerprint,document_id,preview_id from journal.receipts
      left join journal.reading_imports using (learner_id,action_id)
      where learner_id=$1 and request_id=$2`, [owner,requestId]);
    if (!prior) return;
    if (prior.fingerprint_format !== 'hosted-url-v1' || !prior.fingerprint.equals(fingerprint)) throw conflict();
    if (previewId && previewId !== prior.preview_id) throw unavailable();
    if (!prior.document_id) throw new Error('Missing reading receipt');
    return { documentId: prior.document_id as string };
  }

  async function record(db: PoolClient, documentId: string) {
    const action = randomUUID();
    await db.query(`
      insert into journal.actions(learner_id,action_id,kind,recorded_order)
      select $1::uuid,$2,'importReading',coalesce(max(recorded_order),0)+1
      from journal.actions where learner_id=$1`, [owner,action]);
    await db.query(`
      insert into journal.receipts(learner_id,request_id,action_id,fingerprint,fingerprint_format)
      values ($1,$2,$3,$4,'hosted-url-v1')`, [owner,requestId,action,fingerprint]);
    await db.query(`
      insert into journal.reading_imports(learner_id,action_id,document_id,preview_id)
      values ($1,$2,$3,$4)`, [owner,action,documentId,previewId]);
    // Another device may have reviewed a different version of this page.
    await db.query('delete from journal.reading_previews where learner_id=$1 and source_url=$2', [owner,url.href]);
    return { documentId };
  }

  function preview(id: string, { title, paragraphs }: Article) {
    return { preview: { previewId: id, title, paragraphs } };
  }

  const ready = await scoped(pool, scope, async db => {
    await requireSession(db, sid);
    const prior = await replay(db);
    if (prior) return prior;
    if (!previewId) {
      const { rows: [pending] } = await db.query<{ preview_id: string; article: Article; session_id: string }>(`
        select preview_id,article,session_id from journal.reading_previews
        where learner_id=$1 and request_id=$2 and generation=$3 and expires_at > clock_timestamp()`,
      [owner,requestId,scope.generation]);
      if (pending) {
        if (pending.session_id !== sid || pending.article.sourceUrl !== url.href) throw unavailable();
        return preview(pending.preview_id, pending.article);
      }
    }
    const { rows } = await db.query('select journal.reserve_reading($1) as admitted', [token]);
    if (!rows[0].admitted) throw busy();
    let document;
    if (previewId) {
      // Check expiry at consumption, even if admission had to wait. Rollback
      // restores the preview if any of the subsequent writes fails.
      const { rows: [claimed] } = await db.query<{ article: Article }>(`
        delete from journal.reading_previews where learner_id=$1 and session_id=$2 and generation=$3
          and request_id=$4 and preview_id=$5 and source_url=$6 and expires_at > clock_timestamp()
        returning article`, [owner,sid,scope.generation,requestId,previewId,url.href]);
      if (!claimed) throw unavailable();
      document = await append(db, owner, claimed.article);
    } else {
      document = await existing(db, owner, url);
    }
    if (!document) return;
    await release(db, token);
    return record(db, document);
  });
  if (ready) return ready;

  // Nothing checked out or locked while the site responds. A lost lease,
  // generation change or sign-out fences publication, including previews.
  try {
    const { article, review } = await fetchPage(url);
    await stage('import.downloaded', owner);
    return await scoped(pool, scope, async db => {
      await requireSession(db, sid);
      await release(db, token);
      const prior = await replay(db);
      if (prior) return prior;
      if (article.sourceUrl !== url.href) throw new Error('Unexpected reading source');
      if (!review) return record(db, await append(db, owner, article));
      const id = randomUUID();
      await db.query(`delete from journal.reading_previews
        where learner_id=$1 and (session_id=$2 or expires_at <= clock_timestamp() or generation<>$3)`,
      [owner,sid,scope.generation]);
      await db.query(`
        insert into journal.reading_previews(learner_id,session_id,generation,request_id,preview_id,source_url,article)
        values ($1,$2,$3,$4,$5,$6,$7)`, [owner,sid,scope.generation,requestId,id,url.href,article]);
      return preview(id, article);
    });
  } catch (error) {
    await scoped(pool, scope, db => db.query('select journal.release_reading($1)', [token]));
    throw error;
  }
}
