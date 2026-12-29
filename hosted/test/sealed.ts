import { recordOldReminder } from '../../test/legacy-reminders.ts';
import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { saveAttachment, saveJpeg } from '../../src/storage/attachments.ts';
import { buildFixture } from '../../src/tools/fixture.ts';
import { activityStep, createActivity } from '../../src/activity/activity.ts';
import { devNotes } from '../../src/server/dev-notes.ts';
import { beginRecallShadow, recallShadowJob } from '../../src/activity/recall-shadow-activity.ts';
import { openReaderCatalog } from '../../src/reading/reader-catalog.ts';
import { readerLedger } from '../../src/reading/reader-ledger.ts';
import { confirmDisplay, syncTeaching } from '../../src/practice/teaching-events.ts';
import { readingSource } from '../../src/reading/reading.ts';
import { addJudgment, appendEvent, upsertTarget } from '../../src/storage/record.ts';
import { openJournal, readJournal, type State } from '../../src/journal.ts';
import { openLanguageRelease } from '../../src/reading/reader-language-release.ts';
import { seal, sha256 } from '../source/manifest.ts';
import { image } from './fixture.ts';

// At 23:58 in New York the UTC date has already changed. Replaying this
// lesson should schedule the next recall for the learner's midnight.
function scheduleReview(db: DatabaseSync) {
  const at = '2026-02-10T04:58:00.000Z';
  const targets = ['修复'];
  upsertTarget(db, { form: '修复', origin: 'noticed', at, gloss: 'restore' });
  appendEvent(db, { id: randomUUID(), at, kind: 'lesson', surface: 'practice', text: '', targets,
    context: { graduation: { policy: 'A', version: 'graduation-v1' }, sentences: ['修复文件。'] } });
  const id = randomUUID();
  const attempt: State['attempts'][number] = {
    id, answer: '修复', result: { correct: true, feedback: 'Correct' }, gradeSource: 'rule',
    card: { id: randomUUID(), kind: 'recall', prompt: '技术员负责____数据。', hint: 'restore',
      translation: 'A technician restores the data.', choices: [], answer: '修复', explanation: 'restore',
      source: '修复文件。', targets },
  };
  appendEvent(db, { id, at, kind: 'answer', surface: 'practice', text: attempt.answer, ref: attempt.card.id, targets,
    context: { kind: 'recall', prompt: attempt.card.prompt, reference: attempt.card.answer } });
  addJudgment(db, { id: randomUUID(), eventId: id, at, source: 'rule:recall-v1', body: { correct: true, targets } });
  db.prepare('insert into practice_attempts(id,body) values(?,?)').run(id, JSON.stringify(attempt));
  syncTeaching(db);
}

// A week of ordinary offline practice plus history and interrupted work that
// a running journal would immediately resume. No provider or network required.
export async function sealedJournal(release = 'seed', { pending = true, marker = 80, operator = true, legacyPictures = false } = {}) {
  const root = mkdtempSync(join(realpathSync(tmpdir()), 'sealed-'));
  const copy = join(root, 'copy'), manifest = join(root, 'manifest.json');
  mkdirSync(copy);
  const path = join(copy, 'journal.sqlite');
  const week = await buildFixture(path);
  const devJpeg = image(marker + 1), devShot = operator ? saveJpeg(path + '.dev-notes', devJpeg) : undefined;
  const jpeg = image(marker - 1), attachmentId = saveAttachment(path, jpeg);
  const tutorJpeg = image(marker), tutorShot = saveAttachment(path, tutorJpeg);
  const visible = randomUUID(), hidden = randomUUID(), legacy = randomUUID(), deletion = randomUUID();
  const reviewId = randomUUID(), external = randomUUID(), word = randomUUID(), deleted = randomUUID();
  const intake = randomUUID(), reply = randomUUID(), generation = randomUUID();
  const media = randomUUID(), work = randomUUID();
  const quote = '  我把伞放在这儿。\n  可以吗？  ';
  const at = '2026-01-10T17:03:00.000Z';
  const text = '这是什么？\n第二行 · PRIVATE_SYNTHETIC';
  const unexpected = async (): Promise<never> => { throw new Error('Unexpected model call'); };
  const journal = openJournal(path, { mode: 'demo', tutor: unexpected, friend: unexpected });
  try {
    const { id: attemptId, card } = week.attempts.find(a => a.card.prompt.startsWith('水壶'))!;
    await journal.act({ id: randomUUID(), type: 'capturePractice', note: 'kitchen words', selection: {
      cardId: card.id, visit: { attemptId }, part: 'prompt', text: card.prompt, start: 0, end: 2, quote: '水壶',
    } });
    await journal.act({ id: visible, type: 'capture', text, attachmentId, captureKind: 'photo', captureIntent: 'keep' });
    await journal.act({ id: hidden, type: 'capture', text: '', attachmentId, captureKind: 'photo', captureIntent: 'keep' });
    await journal.act({ id: deletion, type: 'deletePiece', kind: 'saved', pieceId: hidden });
  } finally { journal.close(); }
  const db = new DatabaseSync(path);
  const language = openLanguageRelease(release);
  const lookup = readerLedger(path);
  const catalog = openReaderCatalog(path, language);
  // Mark earlier fixture decisions as settled to avoid triggering catalog
  // growth when this journal opens under a provider-enabled worker.
  for (const row of lookup.rows()) {
    catalog.commit({ id: row.id, form: row.result.answer!.span, expectedHash: catalog.snapshot().hash, flagged: () => false,
      model: null, promptHash: null, instantMatch: false, choice: { kind: 'occurrence', reason: 'Fixture' } });
  }
  const passage = '2 ·  𠮷\n' + '石板路上，一把蓝伞。'.repeat(8);
  const start = passage.indexOf('伞'), end = start + 1;
  const gesture = {
    documentId: 'web', blockId: 'body2', endBlockId: 'body2', sourceEnd: end, startedAt: at,
    input: { text: passage, kind: 'tap' as const, start, end },
    result: { route: 'context', start, end, answer: { span: '伞', gloss: 'rain umbrella', pinyin: 'sǎn' }, evidence: {} },
  };
  const lookupId = lookup.record(gesture);
  const flaggedId = lookup.record({ ...gesture, trigger: 'check_in_context', previousDecisionId: lookupId });
  lookup.flag(flaggedId);
  catalog.commit({ id: lookupId, form: '伞', expectedHash: catalog.snapshot().hash, flagged: () => false,
    model: null, promptHash: null, instantMatch: false,
    choice: { kind: 'add', label: 'rain umbrella', pinyin: 'sǎn', notes: [], reason: 'Fixture' } });
  catalog.commit({ id: flaggedId, form: '伞', expectedHash: catalog.snapshot().hash, flagged: () => true,
    model: null, promptHash: null, instantMatch: false,
    choice: { kind: 'occurrence', reason: 'Fixture' } });
  try {
    // Seed historical and unfinished records after closing the app. No
    // local worker can pick them up or finish them during the rehearsal.
    const state: State = JSON.parse(String(db.prepare('select body from journal').get()!.body));
    const reference = { kind: 'reading' as const, id: 'after-the-show/opening', label: 'Concert', quote: '演唱会' };
    state.saved.push(
      { id: legacy, kind: 'Note', title: 'Earlier', detail: 'Saved from a reading', source: 'My excerpt', attachmentId,
        reference, ...(pending && { triage: { status: 'pending' as const, requestId: reviewId } }) },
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
    if (pending) db.prepare('insert into receipts values (?,?)').run(request.id, sha256(Buffer.from(JSON.stringify(request))));
    state.wordIntakes.push(
      { id: intake, text: '伞', externalNoteId: external, status: 'ready', intent: 'save', firstClarificationId: reply,
        history: [{ question: 'Which one?', suggestions: ['伞','散'], reply: 'The first' }],
        requestId: generation, savedIds: [word, legacy] },
      { id: randomUUID(), requestId: randomUUID(), text: 'clarify', status: 'clarify', history: [], question: 'Which?' });
    if (pending) state.wordIntakes.push({
      id: request.id, requestId: request.id, text: request.text, status: 'pending', history: [],
    });
    // Reuse local keys across learners. The content and image can differ.
    const threadId = 'arrivals';
    const line = '  我刚到。\n' + marker;
    state.threads.push({ id: threadId, title: 'Arrival', turns: [
      { id: 'line', role: 'user', text: line, attachmentId, source: 'Original', reference },
      { id: 'answer', role: 'assistant', text: '来得正好！', source: 'Original' },
    ] });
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
    Object.assign(state.reading.positions, { doc: 'p3', web: 'body2', extension: 'p1' });
    state.reading.bookmarkedAt = { ...state.reading.bookmarkedAt, doc: at, web: at, extension: at };
    state.reading.sittingStarts = { ...state.reading.sittingStarts, doc: 'p1', extension: null };
    state.reading.finished = { ...state.reading.finished, doc: true };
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
      { id: 'photo', role: 'user', at, text: '哪儿？' + marker, captureKind: 'photo', attachmentId: tutorShot,
        focus: { x: 0, y: 0.25, width: 1, height: 0.5 } },
      { id: 'question', role: 'assistant', text: '哪一行？', captureQuestionId: 'photo', captureResolved: true },
      { id: 'follow', role: 'user', text: '第二行', captureOriginId: 'photo' },
      { id: 'response', role: 'assistant', text: 'A word', wordIntakeId: intake, wordRequestId: generation },
      { id: 'observation', role: 'assistant', kind: 'observation', text: 'An observation',
        reference: { kind: 'annotation', id: 'note', threadId, label: 'Line', quote: reflection.quote } },
      { id: 'summary', role: 'assistant', kind: 'observation', text: 'Arrival', reference: reflection },
      { id: 'previous', role: 'assistant', text: 'Previous generation', wordIntakeId: intake, wordRequestId: reply });
    state.board.deletedPieces.push({ kind: 'line', pieceId: 'line', actionId: randomUUID() }, { kind: 'observation', pieceId: 'observation', actionId: randomUUID() });
    if (pending) {
      const interrupted = { type: 'tutor', id: randomUUID(), message: 'Keep', surface: 'home', source: '' };
      db.prepare('insert into receipts values (?,?)').run(interrupted.id, sha256(Buffer.from(JSON.stringify(interrupted))));
      db.prepare("insert into tutor_action_confirmations values (?,'note',?,null)").run(interrupted.id,
        JSON.stringify({ request: interrupted, reply: 'Pending', source: '', action: { kind: 'note', title: 'Held', detail: '' } }));
    }
    state.learning = [{ text: 'Early lesson', source: 'Archive' }];
    if (legacyPictures) {
      const anchor = { kind: 'word', id: word };
      const picture = { id: media, anchor, kind: 'image', origin: 'system', caption: 'PRIVATE_SYNTHETIC',
        source: { provider: 'wikidata-commons', pageUrl: 'https://example.test/source' }, reactions: { kept: at } };
      const removed = randomUUID();
      Object.assign(state, {
        media: [picture, { ...picture, id: removed }],
        mediaDecisions: [{ at, anchor, mediaId: media }, { at, anchor: { kind: 'reading', id: 'riverside-kiosk' } }],
        mediaJobs: [{ id: work, anchor, status: 'pending', queuedAt: at }],
        settings: { ...state.settings, pictures: 'quiet' },
        board: { ...state.board, deletedPieces: [
          { kind: 'media', pieceId: removed, actionId: randomUUID() }, ...state.board.deletedPieces,
        ] },
      });
    }
    db.prepare('update journal set body=?').run(JSON.stringify(state));
    db.prepare('update events set at=null where id=?').run(hidden);
    appendEvent(db, { id: randomUUID(), at, kind: 'admissionWithdrawn', surface: 'practice',
      text: '', targets: ['葡萄'] });
    if (operator) devNotes(db).save({ text: 'Private UI observation', context: { room: 'home' },
      attachmentId: devShot, clientId: randomUUID() });
    const activity = createActivity(db);
    const answer = week.attempts.find(item => !item.result.correct)!;
    await activity.action('Answer practice card', answer.id, async () => {
      activity.link(recallShadowJob, answer.id);
      await activityStep('model', 'Fixture', async span => {
        span.usage({ model: 'offline', usage: { input_tokens: 3, output_tokens: 2 } });
      });
    });
    beginRecallShadow(db, answer.id, 'fixture', true);
    db.prepare('insert into activity_reader_comparisons values (?,?,?,?,?)').run(
      flaggedId, lookupId, 1, at, JSON.stringify({
        policyVersion: 1, outcome: 'accepted', questionType: 'singleton', threshold: 0.8,
        category: 'not comparable (flagged answer)', selectedSenseId: null,
        contextModel: 'offline', probability: 0.9, growth: null, linkedSenseId: null,
      }));
    confirmDisplay(db, [{ kind: 'card', id: week.practice.card!.id, session: week.practice.session!.id },
      ...week.attempts.map(({ id }) => ({ kind: 'feedback' as const, id }))]);
    db.prepare('update practice_state set practice_time=?').run(JSON.stringify([
      { at, seconds: 41.5, sessionId: week.practice.session!.id },
    ]));
    if (pending) {
      scheduleReview(db);
      recordOldReminder(db);
      const card = { ...JSON.parse(String(db.prepare('select body from practice_attempts where id=?').get(answer.id)!.body)).card,
        id: randomUUID() };
      const receipt = { id: randomUUID(), type: 'answer', cardId: card.id, answer: '待定' };
      db.prepare('insert into receipts values (?,?)').run(receipt.id, sha256(Buffer.from(JSON.stringify(receipt))));
      db.prepare(`update practice_state set practice=json_set(practice,
        '$.cards[0]',json(?), '$.index',0, '$.pendingRecall',json(?))`)
        .run(JSON.stringify(card), JSON.stringify({ id: receipt.id, answer: receipt.answer, at, card, grader: { pid: 123, until: 456 } }));
      db.exec(`update activity_spans set ownerPid=123, finishedAt=null, outcome=null where kind='model';
        update curation_worker set pid=123,owner='old',review_pid=456,review_owner='old'`);
    }
  } finally { db.close(); }
  const { view } = readJournal(path);
  try {
    seal(copy, manifest, { revision: '1'.repeat(40), timeZone: 'America/New_York', release: language.identity });
  } finally { language.close(); }
  return { copy, manifest, view, text, jpeg, attachmentId, tutorJpeg, tutorShot, visible, hidden, legacy, reviewId, external,
    quote, word, deleted, intake, reply, generation, media, work, lookupId, flaggedId, devShot, devJpeg,
    cleanup: () => rmSync(root, { recursive: true, force: true }) };
}
