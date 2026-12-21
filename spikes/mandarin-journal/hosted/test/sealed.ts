import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { saveAttachment } from '../../attachments.ts';
import { readingSource } from '../../reading.ts';
import { appendEvent } from '../../record.ts';
import { openJournal, type State } from '../../journal.ts';
import { openLanguageRelease } from '../../reader-language-release.ts';
import { seal, sha256 } from '../source/manifest.ts';
import { image } from './fixture.ts';

export async function sealedJournal(release = 'v1', marker = 80, legacyProgress = false) {
  const root = mkdtempSync(join(realpathSync(tmpdir()), 'sealed-'));
  const copy = join(root, 'copy'), manifest = join(root, 'manifest.json');
  mkdirSync(copy);
  const path = join(copy, 'journal.sqlite');
  const jpeg = image(marker - 1), attachmentId = saveAttachment(path, jpeg);
  const tutorJpeg = image(marker), tutorShot = saveAttachment(path, tutorJpeg);
  const visible = randomUUID(), hidden = randomUUID(), legacy = randomUUID(), deletion = randomUUID();
  const pending = randomUUID(), external = randomUUID(), word = randomUUID(), deleted = randomUUID();
  const intake = randomUUID(), reply = randomUUID(), generation = randomUUID();
  const media = randomUUID(), work = randomUUID();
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
    const reference = { kind: 'reading' as const, id: 'after-the-show/opening', label: 'Concert', quote: '演唱会' };
    state.saved.push(
      { id: legacy, kind: 'Note', title: 'Earlier', detail: 'Saved from a reading', source: 'My excerpt', attachmentId,
        reference, triage: { status: 'pending', requestId: pending } },
      { id: external, kind: 'Note', title: 'Where the umbrella went', detail: 'Later explanation', source: 'External tutor',
        triage: { status: 'done', reason: 'A word', material: true, corrections: [], words: [{ form: '伞', intakeId: intake }] } },
      { id: word, kind: 'Word', title: '伞', detail: 'A noun', source: 'A rainy day',
        word: { pinyin: 'sǎn', meaning: 'umbrella', example: '带把伞。', translation: 'Take an umbrella.' } },
      { id: deleted, kind: 'Note', title: 'Deleted reading', detail: '', source: '',
        reference: { ...reference, id: 'after-the-show' } });
    appendEvent(db, { id: external, at, kind: 'externalLearningMoment', surface: 'externalTutor',
      ref: external, text: quote, context: { source: 'ChatGPT', explicitSave: true, forms: ['伞'] } });
    state.board.archivedGroups.push('chat:' + state.activeThreadId);
    state.board.deletedGroups.push('read:after-the-show');
    const request = { type: 'addWord', id: randomUUID(), text: 'pending' };
    db.prepare('insert into receipts values (?,?)').run(request.id, sha256(Buffer.from(JSON.stringify(request))));
    state.wordIntakes.push(
      { id: intake, text: '伞', externalNoteId: external, status: 'ready', intent: 'save', firstClarificationId: reply,
        history: [{ question: 'Which one?', suggestions: ['伞','散'], reply: 'The first' }],
        requestId: generation, savedIds: [word, legacy] },
      { id: request.id, requestId: request.id, text: request.text, status: 'pending', history: [] },
      { id: randomUUID(), requestId: randomUUID(), text: 'clarify', status: 'clarify', history: [], question: 'Which?' });
    // Reuse local keys across learners. The content and image can differ.
    const threadId = state.activeThreadId;
    const line = '  我刚到。\n' + marker;
    state.threads[0].turns.push(
      { id: 'line', role: 'user', text: line, attachmentId, source: 'Original', reference },
      { id: 'answer', role: 'assistant', text: '来得正好！', source: 'Original' });
    const sourceUrl = 'https://example.test/article';
    state.reading.imports.push(
      { id: 'doc', title: 'Article', kind: 'PDF', importMethod: 'pdf', paragraphs: [
        { id: 'p1', text: '今天下雨。' }, { id: 'p2', text: '窗外的雨。'.repeat(1400) }, { id: 'p3', text: '雨停了。' },
      ] },
      { id: 'web', title: '雨后的街道', kind: 'Article', sourceUrl, paragraphs: [
        { id: 'p1', text: '  雨后  ', kind: 'heading' },
        ...Array.from({ length: 12 }, (_, i) => ({ id: 'body' + i, text: i + ' ·  𠮷\n' + '石板路上，一把蓝伞。'.repeat(8) })),
      ] },
      { id: 'paste', title: '街角', kind: 'Article', sourceUrl, importMethod: 'paste',
        paragraphs: [{ id: 'p1', text: '街角的灯。' }] },
      { id: 'extension', title: '来自浏览器', kind: 'Article', sourceUrl, importMethod: 'extension',
        paragraphs: [{ id: 'p1', text: '窗台' + marker + '𠮷'.repeat(230) }, { id: 'p2', text: '完' }] });
    state.reading.positions = { 'riverside-kiosk': 'key', doc: 'p3', web: 'body2', extension: 'p1' };
    state.reading.bookmarkedAt = { doc: at, extension: at };
    state.reading.sittingStarts = { doc: 'p1', extension: null };
    state.reading.finished = { doc: true };
    const importId = randomUUID();
    db.prepare('insert into receipts values (?,?)').run(importId, sha256(Buffer.from(importId)));
    db.prepare('insert into reading_import_receipts values (?,?)').run(importId, 'web');
    state.reading.annotations.push({ id: 'margin', documentId: 'doc', paragraphId: 'p1', quote: '下雨', text: 'Rain' });
    state.annotationThreads.push({ id: 'passage', capturedAt: at,
      anchor: { surface: 'read', ownerId: 'doc', startId: 'p1', endId: 'p1', startOffset: 2, endOffset: 4, quote: '下雨' },
      messages: [{ role: 'user', text: 'Rain?' }] });
    state.threads.push({ id: 'quick', title: 'Aside', quickChatAt: at, hiddenFromBar: true,
      turns: [{ id: 'aside', role: 'user', text: '好久不见！', source: 'Before rename' }] },
      { id: 'empty', title: 'Empty', source: 'A free-form source', turns: [] },
      { id: 'builtin', title: '散场以后', source: readingSource(state.reading, 'after-the-show'), turns: [] },
      { id: 'open', title: 'Train', quickChatAt: at, turns: [
        { id: 'station', role: 'user', text: '我到车站了。' + marker, source: 'Train' },
        { id: 'train', role: 'assistant', text: '赶上了吗？', source: 'Train' },
      ] },
      { id: 'discussion', title: 'Article', source: 'doc',
        turns: [{ id: 'read', role: 'user', text: '下雨了吗？', source: 'doc' }] });
    const reflection = { kind: 'reflection' as const, id: 'reflection', threadId, label: 'Conversation', quote: '刚到' };
    state.reflections.push({ id: reflection.id, threadId, end: 2, overview: 'Arrival',
      takeaways: [{ annotationId: 'note', messageId: 'line', quote: reflection.quote, text: 'Just arrived' }] });
    state.annotationThreads.push({ id: 'note', anchor: { surface: 'chat', ownerId: threadId, startId: 'line',
      endId: 'line', startOffset: 3, endOffset: 5, quote: reflection.quote }, messages: [] });
    state.saved.find(item => item.id === word)!.reference = reflection;
    state.tutor.push(
      { role: 'assistant', text: 'Earlier' },
      { id: 'photo', role: 'user', text: '哪儿？' + marker, captureKind: 'photo', attachmentId: tutorShot,
        focus: { x: 0, y: 0.25, width: 1, height: 0.5 } },
      { id: 'question', role: 'assistant', text: '哪一行？', captureQuestionId: 'photo', captureResolved: true },
      { id: 'follow', role: 'user', text: '第二行', captureOriginId: 'photo' },
      { id: 'response', role: 'assistant', text: 'A word', wordIntakeId: intake, wordRequestId: generation },
      { id: 'observation', role: 'assistant', kind: 'observation', text: 'An observation',
        reference: { kind: 'annotation', id: 'note', threadId, label: 'Line', quote: reflection.quote } },
      { id: 'summary', role: 'assistant', kind: 'observation', text: 'Arrival', reference: reflection },
      { id: 'previous', role: 'assistant', text: 'Previous generation', wordIntakeId: intake, wordRequestId: reply });
    state.board.deletedPieces.push({ kind: 'line', pieceId: 'line', actionId: randomUUID() }, { kind: 'observation', pieceId: 'observation', actionId: randomUUID() });
    const interrupted = { type: 'tutor', id: randomUUID(), message: 'Keep', surface: 'home', source: '' };
    db.prepare('insert into receipts values (?,?)').run(interrupted.id, sha256(Buffer.from(JSON.stringify(interrupted))));
    db.prepare("insert into tutor_action_confirmations values (?,'note',?,null)").run(interrupted.id,
      JSON.stringify({ request: interrupted, reply: 'Pending', source: '', action: { kind: 'note', title: 'Held', detail: '' } }));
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
    if (legacyProgress) db.exec(`update journal set body=json_remove(body,
      '$.reading.bookmarkedAt','$.reading.sittingStarts','$.reading.finished')`);
    db.prepare('update events set at=null where id=?').run(hidden);
  } finally { db.close(); }
  const language = openLanguageRelease(release);
  try {
    seal(copy, manifest, { revision: '1'.repeat(40), timeZone: 'America/New_York', release: language.identity });
  } finally { language.close(); }
  return { copy, manifest, text, jpeg, tutorJpeg, tutorShot, visible, hidden, legacy, pending, external, quote, word, deleted, intake, reply, generation, media, work,
    cleanup: () => rmSync(root, { recursive: true, force: true }) };
}
