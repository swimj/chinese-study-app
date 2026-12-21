import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { saveAttachment } from '../../attachments.ts';
import { appendEvent } from '../../record.ts';
import { openJournal, type State } from '../../journal.ts';
import { openLanguageRelease } from '../../reader-language-release.ts';
import { seal, sha256 } from '../source/manifest.ts';
import { image } from './fixture.ts';

export async function sealedJournal(release = 'v1') {
  const root = mkdtempSync(join(realpathSync(tmpdir()), 'sealed-'));
  const copy = join(root, 'copy'), manifest = join(root, 'manifest.json');
  mkdirSync(copy);
  const path = join(copy, 'journal.sqlite');
  const jpeg = image(79), attachmentId = saveAttachment(path, jpeg);
  const visible = randomUUID(), hidden = randomUUID(), legacy = randomUUID(), deletion = randomUUID();
  const pending = randomUUID(), external = randomUUID(), word = randomUUID(), deleted = randomUUID();
  const intake = randomUUID(), reply = randomUUID(), media = randomUUID(), work = randomUUID();
  const quote = '  我把伞放在这儿。\n  可以吗？  ';
  const at = '2026-01-10T17:03:00.000Z';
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
    // Seed historical and unfinished records after closing the app. No
    // local worker can pick them up or finish them during the rehearsal.
    const state: State = JSON.parse(String(db.prepare('select body from journal').get()!.body));
    const reference = { kind: 'reading' as const, id: 'riverside-kiosk/opening', label: 'Kiosk', quote: '河边' };
    state.saved.push(
      { id: legacy, kind: 'Note', title: 'Earlier', detail: 'Saved from a reading', source: 'My excerpt', attachmentId,
        reference, triage: { status: 'pending', requestId: pending } },
      { id: external, kind: 'Note', title: 'Where the umbrella went', detail: 'Later explanation', source: 'External tutor',
        triage: { status: 'done', reason: 'A word', material: true, corrections: [], words: [{ form: '伞', intakeId: intake }] } },
      { id: word, kind: 'Word', title: '伞', detail: 'A noun', source: 'A rainy day',
        word: { pinyin: 'sǎn', meaning: 'umbrella', example: '带把伞。', translation: 'Take an umbrella.' } },
      { id: deleted, kind: 'Note', title: 'Deleted reading', detail: '', source: '',
        reference: { ...reference, id: 'after-the-show/opening' } });
    appendEvent(db, { id: external, at, kind: 'externalLearningMoment', surface: 'externalTutor',
      ref: external, text: quote, context: { source: 'ChatGPT', explicitSave: true, forms: ['伞'] } });
    state.board.archivedGroups.push('chat:' + state.activeThreadId);
    state.board.deletedGroups.push('read:after-the-show');
    const request = { type: 'addWord', id: randomUUID(), text: 'pending' };
    db.prepare('insert into receipts values (?,?)').run(request.id, sha256(Buffer.from(JSON.stringify(request))));
    state.wordIntakes.push(
      { id: intake, text: '伞', externalNoteId: external, status: 'ready', intent: 'save', firstClarificationId: reply,
        history: [{ question: 'Which one?', suggestions: ['伞','散'], reply: 'The first' }],
        requestId: randomUUID(), savedIds: [word, legacy] },
      { id: request.id, requestId: request.id, text: request.text, status: 'pending', history: [] },
      { id: randomUUID(), requestId: randomUUID(), text: 'clarify', status: 'clarify', history: [], question: 'Which?' });
    const anchor = { kind: 'word' as const, id: word };
    const judgment = { referent: 'concrete', senseMatch: 'entity', addedValue: 'recognition', truthfulness: 'real',
      tone: 'fits', reasons: { referent: 'a', senseMatch: 'b', addedValue: 'c', truthfulness: 'd', tone: 'e' } } as const;
    state.media.push({ id: media, anchor, kind: 'image', origin: 'system', caption: '伞', createdAt: at,
      source: { provider: 'wikidata-commons', pageUrl: 'https://example.test/source', thumbUrl: 'https://example.test/image' },
      credit: { author: 'Example', text: 'Example photographer' }, license: { code: 'CC0', url: 'https://example.test/license' },
      reactions: { kept: at }, ceiling: 'placed', judgment });
    const removed = randomUUID();
    state.media.push({ ...state.media[0], id: removed, caption: 'Removed media' });
    state.board.deletedPieces.unshift({ kind: 'media', pieceId: removed, actionId: randomUUID() });
    state.mediaDecisions.push({ at, anchor, judgment, ceiling: 'placed', mediaId: media },
      { at, anchor: { kind: 'reading', id: 'riverside-kiosk' }, judgment, ceiling: 'none' });
    state.mediaJobs.push({ id: work, anchor, status: 'pending', queuedAt: at });
    state.settings.pictures = 'quiet';
    db.prepare('update journal set body=?').run(JSON.stringify(state));
    db.prepare('update events set at=null where id=?').run(hidden);
  } finally { db.close(); }
  const language = openLanguageRelease(release);
  try {
    seal(copy, manifest, { revision: '1'.repeat(40), timeZone: 'America/New_York', release: language.identity });
  } finally { language.close(); }
  return { copy, manifest, text, jpeg, visible, hidden, legacy, pending, external, quote, word, deleted, intake, reply, media, work,
    cleanup: () => rmSync(root, { recursive: true, force: true }) };
}
