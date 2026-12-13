import type { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import { attachmentIdSchema } from './attachments.ts';

// Keep the snapshot opaque to the journal. Client versions may describe different screens.
export const devNoteInput = z.strictObject({
  text: z.string().trim().min(1).max(4000),
  context: z.record(z.string(), z.unknown()).refine(value => Buffer.byteLength(JSON.stringify(value)) <= 64 * 1024),
  attachmentId: attachmentIdSchema.optional(),
});

export const devNotePage = z.object({
  notes: z.array(devNoteInput.extend({ id: z.int().positive(), createdAt: z.iso.datetime() })),
  nextCursor: z.int().nonnegative(),
});

export type DevNote = z.infer<typeof devNotePage>['notes'][number];

export function devNotes(db: DatabaseSync) {
  db.exec(`CREATE TABLE IF NOT EXISTS dev_notes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    created_at TEXT NOT NULL,
    text TEXT NOT NULL,
    context TEXT NOT NULL,
    attachment_id TEXT
  )`);
  const insert = db.prepare('INSERT INTO dev_notes(created_at, text, context, attachment_id) VALUES (?, ?, ?, ?)');
  const select = db.prepare(`SELECT id, created_at, text, context, attachment_id
    FROM dev_notes WHERE id > ? ORDER BY id LIMIT 100`);
  return {
    save({ text, context, attachmentId }: z.infer<typeof devNoteInput>) {
      const result = insert.run(new Date().toISOString(), text, JSON.stringify(context), attachmentId ?? null);
      return { id: Number(result.lastInsertRowid) };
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
