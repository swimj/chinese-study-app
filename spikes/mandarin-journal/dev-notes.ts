import type { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import { attachmentIdSchema } from './attachments.ts';

// Keep the snapshot opaque to the journal. Client versions may describe different screens.
const observation = z.strictObject({
  text: z.string().trim().min(1).max(4000),
  context: z.record(z.string(), z.unknown()).refine(value => Buffer.byteLength(JSON.stringify(value)) <= 64 * 1024),
  attachmentId: attachmentIdSchema.optional(),
});

// Older editors post just the observation. Keep the pull format unchanged.
export const devNoteInput = observation.extend({
  clientId: z.string().regex(/^[a-zA-Z0-9_-]{1,128}$/).optional(),
  createdAt: z.iso.datetime().optional(),
});

export const devNotePage = z.object({
  notes: z.array(observation.extend({ id: z.int().positive(), createdAt: z.iso.datetime() })),
  nextCursor: z.int().nonnegative(),
});

export type DevNote = z.infer<typeof devNotePage>['notes'][number];

export function devNotes(db: DatabaseSync) {
  db.exec(`CREATE TABLE IF NOT EXISTS dev_notes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    created_at TEXT NOT NULL,
    text TEXT NOT NULL,
    context TEXT NOT NULL,
    attachment_id TEXT,
    client_id TEXT
  )`);
  if (!db.prepare('PRAGMA table_info(dev_notes)').all().some(column => column.name === 'client_id')) {
    db.exec('ALTER TABLE dev_notes ADD COLUMN client_id TEXT');
  }
  db.exec('CREATE UNIQUE INDEX IF NOT EXISTS dev_notes_client_id ON dev_notes(client_id)');
  // A text-only keepalive can win the race. Only fill a missing screenshot on replay.
  const insert = db.prepare(`INSERT INTO dev_notes(created_at, text, context, attachment_id, client_id)
    VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(client_id) DO UPDATE SET attachment_id = coalesce(dev_notes.attachment_id, excluded.attachment_id)
    RETURNING id`);
  const select = db.prepare(`SELECT id, created_at, text, context, attachment_id
    FROM dev_notes WHERE id > ? ORDER BY id LIMIT 100`);
  return {
    save({ text, context, attachmentId, clientId, createdAt }: z.infer<typeof devNoteInput>) {
      const row = insert.get(createdAt ?? new Date().toISOString(), text, JSON.stringify(context),
        attachmentId ?? null, clientId ?? null);
      if (!row) throw new Error('Missing developer note receipt');
      return { id: Number(row.id) };
    },
    after(cursor: number): z.infer<typeof devNotePage> {
      const notes = select.all(cursor).map(row => ({
        id: Number(row.id), createdAt: String(row.created_at), text: String(row.text),
        context: JSON.parse(String(row.context)),
        ...(row.attachment_id !== null && { attachmentId: String(row.attachment_id) }),
      }));
      return { notes, nextCursor: notes.at(-1)?.id ?? cursor };
    },
  };
}
