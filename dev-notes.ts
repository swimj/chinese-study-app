import type { DatabaseSync } from 'node:sqlite';
import { isUnit, type Store, type Unit } from './src/storage/unit.ts';
import { z } from 'zod';
import { attachmentIdSchema } from './src/storage/attachments.ts';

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

function localNotes(db: DatabaseSync) {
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
    save(row: NoteInput) {
      const saved = insert.get(row.created_at, row.text, row.context, row.attachment_id, row.client_id);
      if (!saved) throw new Error('Missing developer note receipt');
      return Number(saved.id);
    },
    after: (cursor: number) => select.all(cursor),
  };
}

type NoteInput = Omit<Unit['rows']['dev_notes'][number], 'id'>;

function stagedNotes(db: Unit) {
  return {
    save(row: NoteInput) {
      db.dirty = true;
      const prior = row.client_id && db.rows.dev_notes.find(note => note.client_id === row.client_id);
      if (prior) {
        prior.attachment_id ??= row.attachment_id;
        return prior.id;
      }
      const id = db.next('dev_notes');
      db.rows.dev_notes.push({ ...row, id });
      return id;
    },
    after: (cursor: number) => db.rows.dev_notes.filter(row => row.id > cursor).slice(0, 100),
  };
}

export function devNotes(db: Store) {
  const notes = isUnit(db) ? stagedNotes(db) : localNotes(db);
  return {
    save({ text, context, attachmentId, clientId, createdAt }: z.infer<typeof devNoteInput>) {
      return { id: notes.save({ created_at: createdAt ?? new Date().toISOString(), text, context: JSON.stringify(context),
        attachment_id: attachmentId ?? null, client_id: clientId ?? null }) };
    },
    after(cursor: number): z.infer<typeof devNotePage> {
      const page = notes.after(cursor).map(row => ({
        id: Number(row.id), createdAt: String(row.created_at), text: String(row.text),
        context: JSON.parse(String(row.context)),
        ...(row.attachment_id !== null && { attachmentId: String(row.attachment_id) }),
      }));
      return { notes: page, nextCursor: page.at(-1)?.id ?? cursor };
    },
  };
}
