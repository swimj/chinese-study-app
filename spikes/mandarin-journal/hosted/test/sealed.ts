import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { saveAttachment } from '../../attachments.ts';
import { openJournal } from '../../journal.ts';
import { openLanguageRelease } from '../../reader-language-release.ts';
import { seal } from '../source/manifest.ts';
import { image } from './fixture.ts';

export async function sealedJournal(release = 'v1') {
  const root = mkdtempSync(join(realpathSync(tmpdir()), 'sealed-'));
  const copy = join(root, 'copy'), manifest = join(root, 'manifest.json');
  mkdirSync(copy);
  const path = join(copy, 'journal.sqlite');
  const jpeg = image(79), attachmentId = saveAttachment(path, jpeg);
  const visible = randomUUID(), hidden = randomUUID(), legacy = randomUUID(), deletion = randomUUID();
  const pending = randomUUID();
  const text = '这是什么？\n第二行 · PRIVATE_SYNTHETIC';
  const unexpected = async (): Promise<never> => { throw new Error('Unexpected model call'); };
  const journal = openJournal(path, { mode: 'demo', tutor: unexpected, friend: unexpected });
  try {
    await journal.act({ id: visible, type: 'capture', text, attachmentId, captureIntent: 'keep' });
    await journal.act({ id: hidden, type: 'capture', text: '', attachmentId, captureIntent: 'keep' });
    await journal.act({ id: deletion, type: 'deletePiece', kind: 'saved', pieceId: hidden });
  } finally { journal.close(); }
  const db = new DatabaseSync(path);
  try {
    db.prepare("update journal set body=json_insert(body,'$.saved[#]',json(?))")
      .run(JSON.stringify({ id: legacy, kind: 'Note', title: 'Earlier', detail: '', source: '',
        triage: { status: 'pending', requestId: pending } }));
    db.prepare('update events set at=null where id=?').run(hidden);
  } finally { db.close(); }
  const language = openLanguageRelease(release);
  try {
    seal(copy, manifest, { revision: '1'.repeat(40), timeZone: 'America/New_York', release: language.identity });
  } finally { language.close(); }
  return { copy, manifest, text, jpeg, visible, hidden, legacy, pending,
    cleanup: () => rmSync(root, { recursive: true, force: true }) };
}
