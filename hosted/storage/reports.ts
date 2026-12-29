import type { PoolClient } from 'pg';
import { z } from 'zod';

// Shape Manipulator's collection contract. Only the server chooses the
// operation, the journal and the paths used for attachments.
const list = '/sm/reports';
const maxEntries = 20, maxPage = 1024 * 1024, maxBody = 256 * 1024, maxSummary = 280;
const envelopeBytes = Buffer.byteLength('{"entries":[]}');
export const confirmation = z.strictObject({ ids: z.array(z.string().min(1).max(128)).min(1).max(maxEntries) });
export const confirmationBytes = 16 * 1024;

export function reportRoute(method: string | undefined, url: string) {
  if (method === 'POST' && url === list + '/confirm') return { kind: 'confirm' } as const;
  if (method !== 'GET') return;
  if (url === list) return { kind: 'read' } as const;
  if (!url.startsWith(list + '/')) return;
  const file = /^([0-9a-f-]{36,64})\.(jpg|txt)$/.exec(url.slice(list.length + 1));
  if (file) return { kind: 'file', id: file[1], extension: file[2] } as const;
}

type Note = {
  id: string; report_id: string; created_at: string; text: string; context: string;
  saved: Date | null; screenshot: boolean | null;
};

const pending = `select n.id,n.report_id,n.created_at,n.text,n.context,
  case when n.created_at ~ '^[0-9]{4}-' and pg_input_is_valid(n.created_at, 'timestamptz')
    then n.created_at::timestamptz end as saved,
  case when n.report_has_image is not null then n.report_has_image and i.id is not null end as screenshot
  from journal.dev_notes n left join journal.images i
    on i.learner_id=n.learner_id and i.kind='developer' and i.id=n.attachment_id
  where n.learner_id=$1 and n.collected_at is null`;

function encodeEntry(note: Note) {
  const id = note.report_id, path = list + '/' + id;
  const line = note.text.replace(/[\p{C}\p{Z}]+/gu, ' ').trim();
  const summary = Array.from(`Dev note #${note.id} · ${line.slice(0, 2 * maxSummary)}`).slice(0, maxSummary).join('');
  const missing = note.screenshot === false ? '\n\nScreenshot unavailable.' : '';
  // Imports predate the editor's ISO time validation. Keep a bad original
  // value visible without blocking the entire queue or guessing a date.
  const time = note.saved ? '' : '\n\nUnknown save time. Original value ' + note.created_at;
  const full = note.text + '\n\nContext\n' + note.context + missing + time;
  const at = (note.saved ?? new Date(0)).toISOString();
  const attachments: { url: string; type: string }[] = [];
  if (note.screenshot) attachments.push({ url: path + '.jpg', type: 'image/jpeg' });
  const encode = (body: string) => JSON.stringify({ id, at, summary, body, attachments });
  if (Buffer.byteLength(full) <= maxBody) {
    const encoded = encode(full);
    if (envelopeBytes + Buffer.byteLength(encoded) <= maxPage) return { encoded };
  }
  // The editor admits 4,000 characters and 64 KiB of context. Even an
  // oversized import must fit on its own page without losing the original.
  attachments.push({ url: path + '.txt', type: 'text/plain' });
  return { encoded: encode('Full note and context attached.' + missing), file: full };
}

export async function reports(db: PoolClient, owner: string) {
  const { rows } = await db.query<Note>(pending + ' order by saved nulls first,n.id limit $2', [owner, maxEntries]);
  const entries: string[] = [];
  let bytes = envelopeBytes;
  for (const note of rows) {
    const { encoded } = encodeEntry(note);
    bytes += Buffer.byteLength(encoded) + (entries.length ? 1 : 0);
    if (bytes > maxPage) break;
    entries.push(encoded);
  }
  return '{"entries":[' + entries.join(',') + ']}';
}

export async function reportFile(db: PoolClient, owner: string, id: string, extension: string) {
  if (extension === 'txt') {
    const { rows } = await db.query<Note>(pending + ' and n.report_id=$2', [owner, id]);
    const body = rows[0] && encodeEntry(rows[0]).file;
    if (body) return { body, type: 'text/plain' };
    return;
  }
  const { rows } = await db.query<{ bytes: Buffer }>(`
    select i.bytes from journal.dev_notes n join journal.images i
      on i.learner_id=n.learner_id and i.kind='developer' and i.id=n.attachment_id
    where n.learner_id=$1 and n.report_id=$2 and n.report_has_image and n.collected_at is null`, [owner, id]);
  if (rows[0]) return { body: rows[0].bytes, type: 'image/jpeg' };
}

export async function confirmReports(db: PoolClient, ids: string[]) {
  await db.query('select journal.confirm_reports($1)', [ids]);
}
