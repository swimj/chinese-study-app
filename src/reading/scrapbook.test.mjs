import test from 'node:test';
import assert from 'node:assert/strict';
import { dailyEntries, historyDay } from '../../public/home-history.js';
import * as scrapbook from '../../public/scrapbook.js';
import { applyReadingPosition, documentsFor, initialReading, recentReadingIds, readingSummary } from './reading.ts';

// Project these editable journal fixtures the same way as a full-state response.
function publicView(state) {
  const documents = state.reading.documents.map(doc => readingSummary(doc, state.reading, state.saved));
  return { ...state, reading: { ...state.reading, documents } };
}
const buildScrapbook = (state) => scrapbook.buildScrapbook(publicView(state));
const libraryReadings = state => scrapbook.libraryReadings(publicView(state));
const kiosk = { id: 'kiosk', title: '河边的报刊亭', paragraphs: [{ id: 'p1', text: '每次路过，我总觉得亭子在等什么人。' }, { id: 'p2', text: '窗台上搁着半杯茶。' }, { id: 'p3', text: '窗子还开着。' }] };
const encore = { id: 'encore', title: '散场以后', paragraphs: [{ id: 'e1', text: '演唱会散场了。' }] };

function journal(overrides = {}) {
  return {
    threads: [{ id: 'birds', title: 'Birdwatching' }, { id: 'library', title: '在图书馆' }],
    activeThreadId: 'library',
    chat: [{ id: 'm1', role: 'user', text: '我想去外面透透气。' }],
    reflections: [{
      id: 'r1', threadId: 'birds', overview: 'You talked about watching birds.', end: 4,
      takeaways: [{ annotationId: 'r1-takeaway-0', messageId: 'b1', quote: '等着鸟来喂', text: 'Try 等着鸟来吃鸟食.' }],
    }],
    annotationThreads: [
      { id: 'r1-takeaway-0', anchor: { surface: 'chat', ownerId: 'birds', quote: '等着鸟来喂' }, messages: [{ role: 'assistant', text: 'Try 等着鸟来吃鸟食.' }] },
      { id: 'n1', anchor: { surface: 'read', ownerId: 'kiosk', quote: '等什么人' }, messages: [{ role: 'user', text: 'Why 什么人?' }, { role: 'assistant', text: 'It stays open.' }] },
    ],
    reading: { ...initialReading(), positions: { kiosk: 'p2' }, documents: [kiosk, encore] },
    saved: [
      { id: 'w1', kind: 'Word', title: '透透气', source: '图书馆太闷了', word: { pinyin: 'tòu tou qì', meaning: 'Get some air.' } },
      { id: 'w2', kind: 'Word', title: '报备', source: '', word: { pinyin: 'bàobèi', meaning: 'Notify.' } },
      { id: 'w3', kind: 'Word', title: '等', source: '', word: { pinyin: 'děng', meaning: 'Wait.' } },
    ],
    tutor: [],
    activity: [],
    practice: { mode: 'Daily mix', card: null, result: null, done: true },
    ...overrides,
  };
}
const byKey = (clusters) => Object.fromEntries(clusters.map((c) => [c.key, c]));

test('board edits hide groups and pieces in place while keeping their sources available', () => {
  const state = journal({ board: {
    archivedGroups: ['read:kiosk'], deletedGroups: ['chat:library'], deletedPieces: [{ kind: 'annotation', pieceId: 'r1-takeaway-0' }],
  } });
  const visible = byKey(buildScrapbook(state));
  assert.deepEqual(Object.keys(visible).sort(), ['chat:birds', 'loose', 'read:encore']);
  assert.deepEqual(visible['chat:birds'].scraps.map(s => [s.title, s.also]), [['等', []]]);
  assert.deepEqual(visible.loose.scraps.map(s => s.title || s.quote), ['报备', '等什么人']);
  assert.equal(state.saved.length, 3);
  assert.equal(state.reflections[0].takeaways.length, 1);
  assert.equal(offers(state).reading, undefined);
  state.board.archivedGroups = [];
  const restored = byKey(buildScrapbook(state))['read:kiosk'];
  assert.equal(restored.scraps[0].id, 'n1');
  assert.equal(restored.progress.at, 2);
});

test('material clusters by what it is about, takeaways once, words where they appeared', () => {
  const clusters = buildScrapbook(journal());
  const c = byKey(clusters);
  assert.deepEqual(c['chat:birds'].scraps.map((s) => s.kind), ['takeaway', 'word']);
  assert.equal(c['chat:birds'].overview, 'You talked about watching birds.');
  assert.equal(c['chat:birds'].scraps[0].href, '#chat/reflection/r1');
  assert.equal(c['read:encore'].title, '散场以后', 'unopened stories stay reachable from the scrapbook');
  const note = c['read:kiosk'].scraps.find((s) => s.kind === 'note');
  assert.deepEqual([note.quote, note.voice, note.replies], ['等什么人', 'yours', 1]);
  const { at, of, percent } = c['read:kiosk'].progress;
  assert.deepEqual({ at, of, percent }, { at: 2, of: 3, percent: 81 });
  assert.equal(c['chat:library'].scraps.find((s) => s.title === '透透气')?.context, '图书馆太闷了');
  assert.deepEqual(c.loose.scraps.map((s) => s.title), ['报备']);
  // 等 shows up in a conversation takeaway and in the reading: one home, one link.
  const deng = clusters.flatMap((x) => x.scraps).filter((s) => s.title === '等');
  assert.equal(deng.length, 1);
  assert.equal(deng[0].also.length, 1);
  assert.equal(clusters.at(-1).key, 'loose', 'loose ends sort last');
  assert.equal(clusters[0].key, 'chat:library', 'the open conversation sorts first');
});

test('a fresh journal still offers its readings and nothing else', () => {
  const clusters = buildScrapbook(journal({
    threads: [{ id: 'first', title: 'Conversation' }], activeThreadId: 'first', chat: [],
    reflections: [], annotationThreads: [], saved: [], reading: { positions: {}, documents: [kiosk, encore] },
  }));
  assert.deepEqual(clusters.map((c) => c.key), ['read:kiosk', 'read:encore']);
  assert.ok(clusters.every((c) => !c.scraps.length));
});

test('a historical whole-reading piece keeps its excerpt in the scrapbook', () => {
  const piece = { id: 'old-reading', kind: 'Reading', title: kiosk.title, detail: 'An earlier excerpt', source: kiosk.id };
  const clusters = buildScrapbook(journal({ saved: [piece] }));
  const scrap = clusters.flatMap(c => c.scraps).find(s => s.id === piece.id);
  assert.deepEqual([scrap.kind, scrap.title, scrap.meaning], ['saved', piece.title, piece.detail]);
});

test('an unreflected conversation restored while another thread is open has a board entry', () => {
  const state = journal();
  state.threads.push({ id: 'other', title: 'Another topic', hasTurns: true });
  state.board = { archivedGroups: ['chat:other'] };
  assert.equal(byKey(buildScrapbook(state))['chat:other'], undefined);
  state.board.archivedGroups = [];
  assert.deepEqual(byKey(buildScrapbook(state))['chat:other'].scraps, []);
});

function offers(state) {
  state.reading.recentIds = recentReadingIds(state.reading);
  return { ...scrapbook.practiceOffer(state.practice), reading: scrapbook.readingOffer(publicView(state)),
    ...scrapbook.homeEntries(state, buildScrapbook(state)) };
}

test('Home offers the current session and exact paragraph and dates only recorded visits and saves', () => {
  const state = journal({
    practice: { card: { id: 'c1' }, done: false, daily: { spentSeconds: 128, targetSeconds: 600 } },
    activity: [{ text: 'Queued practice · An older exercise' }],
  });
  const wall = offers(state);
  assert.equal(wall.practice, 'Resume practice');
  assert.equal(wall.practiceTime, '8 min to target');
  assert.equal(wall.reading.href, '#read/source/kiosk');
  assert.equal(wall.reading.paragraphId, 'p2');
  assert.equal(wall.reading.progress.percent, 81);
  assert.deepEqual(wall.entries, []);
  state.reading.bookmarkedAt.kiosk = '2026-11-25T01:00:00Z';
  state.saved.at(-1).savedAt = '2026-11-25T01:23:00Z';
  state.historyExchanges = [
    { id: 'question/2', text: 'How do I suggest another day?', at: '2026-11-24T21:30:00-04:00', more: 2 },
    { id: 'line', threadId: 'birds', text: '今天好冷。', at: '2026-11-24T03:00:00Z', more: 0 },
  ];
  assert.deepEqual(offers(state).entries.map(({ label, text, href, more }) => [label, text, href, more]), [
    ['Asked', 'How do I suggest another day?', '#home/exchange/question%2F2', 2],
    ['Saved', '等', '#home/save/saved%3Aw3', 0],
    ['Read', kiosk.title, '#read/source/kiosk', 0],
    ['Chatted', '今天好冷。', '#chat/line/line', 0],
  ]);
  state.board = { archivedGroups: ['read:kiosk'], deletedPieces: [{ kind: 'saved', pieceId: 'w3' }] };
  assert.deepEqual(offers(state).entries.map(e => e.label), ['Asked', 'Read', 'Chatted']);
  state.board.archivedGroups = [];
  assert.deepEqual(offers(state).entries.map(e => e.label), ['Asked', 'Read', 'Chatted']);
  state.practice.result = { feedback: 'Try again' };
  assert.equal(offers(state).practice, 'Continue after feedback');
});

test('Library puts unfinished bookmarks first, then unopened readings, then finished, newest additions first', () => {
  const state = journal();
  state.reading.documents.push(
    { ...encore, id: 'poem' }, { ...kiosk, id: 'essay' },
    { ...encore, id: 'letter' }, { ...encore, id: 'postcard' },
  );
  state.reading.positions = { kiosk: 'p2', essay: 'p1', encore: 'e1', postcard: 'e1' };
  state.reading.finished = { encore: true, postcard: true };
  const entries = libraryReadings(state);
  assert.deepEqual(entries.map(r => r.id), ['essay', 'kiosk', 'letter', 'poem', 'postcard', 'encore']);
  assert.equal(entries[0].progress.percent, 53);
  assert.equal(entries[1].progress.percent, 81);
  assert.deepEqual(entries.slice(2, 4), ['letter', 'poem'].map(id => ({ id, title: encore.title })));
  assert.ok(entries.slice(4).every(r => r.finished && !r.progress));
});

test('Library counts non-whitespace characters through the bookmarked paragraph for PDF and extension imports', () => {
  const state = journal();
  const paragraphs = [
    { id: 'p1', text: '𠮷'.repeat(8) }, { id: 'p2', text: '　山\t\n' }, { id: 'p3', text: '水' },
  ];
  state.reading.documents = [
    { ...kiosk, id: 'pdf', importMethod: 'pdf', paragraphs },
    { ...kiosk, id: 'article', importMethod: 'extension', sourceUrl: 'https://example.org/river', paragraphs },
  ];
  state.reading.positions = { pdf: 'p1', article: 'p2' };
  assert.deepEqual(libraryReadings(state).map(r => [r.id, r.progress.percent]), [['article', 90], ['pdf', 80]]);
});

test('Library keeps unfinished readings between 1% and 99%, including at the last paragraph', () => {
  const state = journal();
  const paragraphs = [
    { id: 'p1', text: '山' }, { id: 'p2', text: '山'.repeat(300) }, { id: 'p3', text: '水' },
  ];
  state.reading.documents = [{ ...kiosk, paragraphs }];
  for (const [id, percent] of [['p1', 1], ['p2', 99], ['p3', 99]]) {
    state.reading.positions.kiosk = id;
    assert.equal(libraryReadings(state)[0].progress.percent, percent);
  }
});

test('a sitting starts at the previous bookmark after three hours without a visit to that reading', () => {
  const reading = initialReading();
  const [story, other] = documentsFor(reading);
  const visit = (doc, index, time) =>
    applyReadingPosition(reading, doc.id, doc.paragraphs[index].id, '2026-12-13T' + time + 'Z');
  visit(story, 0, '08:00:00');
  visit(story, 1, '10:59:59');
  assert.equal(reading.sittingStarts[story.id], null);
  visit(other, 0, '13:00:00');
  visit(story, 0, '13:59:59'); // Reopening sends the first paragraph and keeps the bookmark.
  assert.equal(reading.sittingStarts[story.id], story.paragraphs[1].id);
  visit(story, 2, '14:29:59');
  assert.equal(reading.sittingStarts[story.id], story.paragraphs[1].id);
  assert.equal(reading.sittingStarts[other.id], null);
  applyReadingPosition(reading, story.id, story.paragraphs[0].id, '2026-12-13T14:30:00Z', true);
  const { exactPercent, sittingStartPercent } = readingSummary(story, reading, []).progress;
  assert.ok(exactPercent < sittingStartPercent, 'moving the bookmark back keeps the original baseline');
});

test('the Home offer banks a legacy bookmark and preserves a sub-percent advance in the same sitting', () => {
  const reading = initialReading();
  const doc = { ...kiosk, paragraphs: [
    { id: 'p1', text: '𠮷'.repeat(500) }, { id: 'p2', text: '　山\t\n' }, { id: 'p3', text: '水'.repeat(499) },
  ] };
  reading.imports.push(doc);
  reading.positions[doc.id] = 'p1';
  const at = '2026-12-13T12:00:00Z';
  reading.bookmarkedAt[doc.id] = at;
  const progress = () => offers(journal({ reading: { ...reading, documents: [doc] } })).reading.progress;
  assert.equal(progress().sittingStartPercent, undefined);
  applyReadingPosition(reading, doc.id, 'p1', at);
  assert.equal(progress().sittingStartPercent, progress().exactPercent);
  applyReadingPosition(reading, doc.id, 'p2', at);
  assert.deepEqual(progress(), { at: 2, of: 3, percent: 50, exactPercent: 50.1, sittingStartPercent: 50, bookmarkedAt: at });
});

test('Library follows archive and restore, and a missing bookmark leaves the reading available to start', () => {
  const state = journal({ board: { archivedGroups: ['read:encore'], deletedGroups: ['read:kiosk'] } });
  assert.deepEqual(libraryReadings(state), []);
  const archived = () => scrapbook.libraryReadings(publicView(state), 'archived').map(r => r.id);
  assert.deepEqual(archived(), ['encore']);
  state.board = { archivedGroups: ['read:encore', 'chat:library', 'read:kiosk'] };
  assert.deepEqual(archived(), ['kiosk', 'encore']);
  state.board.deletedGroups = ['read:kiosk'];
  state.board.archivedGroups = [];
  state.reading.positions.encore = 'missing';
  assert.deepEqual(libraryReadings(state), [{ id: encore.id, title: encore.title }]);
});

test('scrolling back and explicitly moving the bookmark both keep a finished reading finished', () => {
  const stored = initialReading();
  const documents = documentsFor(stored);
  const [doc, other] = documents;
  const state = journal({ reading: { ...stored, documents } });
  const at = '2026-11-27T12:00:00.000Z';
  const visit = (index, setBookmark = false) =>
    applyReadingPosition(stored, doc.id, doc.paragraphs.at(index).id, at, setBookmark);
  applyReadingPosition(stored, other.id, other.paragraphs[0].id, at);
  visit(2);
  visit(0);
  assert.equal(stored.positions[doc.id], doc.paragraphs[2].id);
  assert.equal(offers(state).reading.documentId, doc.id);
  visit(-1);
  visit(0);
  function assertFinishedAt(index) {
    assert.equal(stored.positions[doc.id], doc.paragraphs.at(index).id);
    assert.deepEqual(libraryReadings(state).at(-1), { id: doc.id, title: doc.title, finished: true });
    assert.equal(offers(state).reading.documentId, other.id);
    assert.equal(byKey(buildScrapbook(state))['read:' + doc.id].finished, true);
  }
  assertFinishedAt(-1);
  visit(0, true);
  assertFinishedAt(0);
  visit(1);
  assertFinishedAt(1);
});

test('Read offers the latest unfinished bookmark, then the latest visible import', () => {
  const state = journal();
  const article = { ...kiosk, id: 'article', sourceUrl: 'https://example.org/river' };
  const pdf = { ...kiosk, id: 'pdf', importMethod: 'pdf' };
  state.reading.documents.push(article, pdf);
  state.reading.positions = { kiosk: 'p1', article: 'p2', pdf: 'p3' };
  state.reading.finished.pdf = true;
  state.reading.bookmarkedAt = { kiosk: '2026-11-27T12:00:00Z', article: '2026-11-26T12:00:00Z', pdf: '2026-11-28T12:00:00Z' };
  assert.equal(offers(state).reading.documentId, kiosk.id);
  state.board = { archivedGroups: ['read:kiosk'] };
  assert.equal(offers(state).reading.documentId, article.id);
  state.reading.positions.article = 'p3';
  state.reading.finished.article = true;
  assert.equal(offers(state).reading.href, '#read/source/pdf');
  assert.equal(offers(state).reading.progress, undefined);
  state.board.deletedGroups = ['read:pdf'];
  assert.equal(offers(state).reading.documentId, article.id);
  state.board.deletedGroups.push('read:article');
  assert.equal(offers(state).reading, undefined);
});

test('moving an earlier bookmark makes it the Read offer, including back-to-back saves', () => {
  const stored = initialReading();
  const documents = documentsFor(stored);
  const [first, second] = documents;
  const state = journal({ reading: { ...stored, documents } });
  const at = '2026-11-27T12:00:00.000Z';
  applyReadingPosition(stored, first.id, first.paragraphs[0].id, at);
  applyReadingPosition(stored, second.id, second.paragraphs[0].id, at);
  assert.equal(offers(state).reading.documentId, second.id);
  applyReadingPosition(stored, first.id, first.paragraphs[1].id, at);
  assert.equal(offers(state).reading.documentId, first.id);
  assert.equal(stored.positions[second.id], second.paragraphs[0].id);
});

test('wall skips hidden pieces and invalid bookmarks and can open on a fresh journal', () => {
  const state = journal({ board: { archivedGroups: ['chat:library', 'chat:birds'], deletedPieces: [{ kind: 'annotation', pieceId: 'n1' }] } });
  state.reading.positions.kiosk = 'missing';
  const wall = offers(state);
  assert.equal(wall.reading, undefined);
  for (const piece of state.saved) piece.savedAt = '2026-11-25T01:00:00Z';
  assert.deepEqual(offers(state).entries.map(e => e.href), ['#home/save/saved%3Aw2']);
  const fresh = offers(journal({ threads: [], chat: [], reflections: [], annotationThreads: [], saved: [],
    practice: { card: null, done: false }, reading: { ...initialReading(), documents: [] } }));
  assert.equal(fresh.practice, 'Start a session');
  assert.equal(fresh.reading, undefined);
  assert.deepEqual(fresh.entries, []);
});

test('History groups by the local calendar across midnight and the new year', () => {
  const now = new Date(2026, 0, 1, 0, 1);
  assert.equal(historyDay(now.getTime(), now), 'Today');
  assert.equal(historyDay(new Date(2025, 11, 31, 23, 59), now), 'Yesterday');
  assert.equal(historyDay(new Date(2025, 11, 30, 20), now), 'Dec 30, 2025');
});

test('25 words occupy the latest save slot and keep their day key, across visits and visible sources', () => {
  const at = minute => new Date(2026, 0, 4, 12, minute).toISOString();
  const state = journal({ saved: [], historyExchanges: [
    { id: 'a', at: at(1), text: 'Question' }, { id: 'b', at: at(29), text: 'Later question' },
  ] });
  state.reading.bookmarkedAt.kiosk = at(7);
  state.annotationThreads[1].capturedAt = at(0);
  state.annotationThreads[1].messages.push({ role: 'user', text: 'A person they know' });
  state.historyWords = { 'annotation:n1': { pinyin: 'děng shénme rén', meaning: 'waiting for whom' } };
  const rows = () => dailyEntries(offers(state).entries);
  const single = rows().at(-1);
  assert.equal(single.text, '等什么人');
  assert.equal(single.words[0].href, '#read/annotation/n1');
  assert.equal(single.words[0].messages.at(-1).text, 'A person they know');
  for (let i = 0; i < 24; i++) state.saved.push({ id: 'word-' + i, title: '词' + i, kind: 'Word',
    savedAt: at(i + 2), word: { pinyin: 'cí', meaning: 'word' } });
  const result = rows();
  assert.deepEqual(result.map(r => r.label), ['Asked', 'Saved', 'Read', 'Asked']);
  assert.equal(result[1].time, Date.parse(at(25)));
  assert.equal(result[1].key, single.key);
  assert.equal(result[1].words.length, 25);
  state.board = { archivedGroups: ['read:kiosk'], deletedPieces: [{ kind: 'saved', pieceId: 'word-23' }] };
  assert.equal(rows()[1].words.length, 24);
  assert.equal(rows()[2].label, 'Read');
  state.board = { deletedGroups: ['read:kiosk'] };
  assert.deepEqual(rows().map(row => row.label), ['Asked', 'Saved', 'Asked']);
  assert.deepEqual(rows()[1].words, result[1].words);
  state.board = { deletedPieces: [{ kind: 'annotation', pieceId: 'n1' }] };
  assert.equal(rows()[1].words.length, 24);
});

test('the same two saves straddle midnight only in the current device zone', t => {
  const zone = process.env.TZ;
  t.after(() => { if (zone) process.env.TZ = zone; else delete process.env.TZ; });
  const rows = ['2026-01-02T05:01Z', '2026-01-02T04:59Z'].map(time => ({ time: Date.parse(time), word: {}, text: '行' }));
  process.env.TZ = 'America/New_York';
  assert.equal(dailyEntries(rows).length, 2);
  process.env.TZ = 'Asia/Shanghai';
  assert.equal(dailyEntries(rows).length, 1);
});

test('a word clustered by matching text keeps its History link and saved destination after a reading moves', () => {
  const state = journal({ saved: [{ id: 'tea', kind: 'Word', title: '半杯', word: { meaning: 'half a cup' },
    savedAt: '2026-01-01T00:00:00Z', source: '半杯茶' }] });
  const original = offers(state).entries;
  assert.equal(original[0].href, '#home/save/saved%3Atea');
  for (const mark of ['archivedGroups', 'deletedGroups']) {
    state.board = { [mark]: ['read:kiosk'] };
    assert.deepEqual(offers(state).entries, original);
    assert.equal(byKey(buildScrapbook(state)).loose.scraps.find(s => s.id === 'tea').title, '半杯');
  }
});

test('reading saves use recorded anchors even without a visit, keep discussions, and ignore text matches and deletions', () => {
  const at = '2026-03-01T10:00:00Z';
  const state = journal({ saved: [
    { kind: 'Word', id: 'stash', savedAt: at, title: '等', detail: 'wait', source: '等一下' },
    { kind: 'Word', id: 'from-tutor', savedAt: at, title: '报刊亭', detail: 'newsstand',
      reference: { kind: 'annotation', id: 'n1' } },
  ], historyWords: { 'annotation:n1': { meaning: 'waiting for whom' } } });
  state.reading.positions = {};
  state.annotationThreads[1].capturedAt = at;
  state.annotationThreads.push({ id: 'long', anchor: { surface: 'read', ownerId: 'kiosk', quote: kiosk.paragraphs[0].text },
    messages: [{ role: 'user', at, text: 'The whole sentence' }] });
  for (const archivedGroups of [[], ['read:kiosk']]) {
    state.board = { archivedGroups };
    const { entries, undated } = offers(state);
    assert.deepEqual(undated, []);
    const reading = entries.find(e => e.label === 'Read');
    assert.equal(reading.time, Date.parse(at));
    assert.deepEqual(reading.saves.map(s => s.key), ['annotation:n1', 'annotation:long', 'saved:from-tutor']);
    assert.equal(reading.saves[0].messages[1].text, 'It stays open.');
    assert.equal(reading.saves[1].href, '#read/annotation/long');
    assert.equal(reading.saves[2].href, '#read/annotation/n1');
    const day = dailyEntries(entries).find(e => e.words);
    assert.equal(day.words.find(w => w.key === 'annotation:n1').meaning, reading.saves[0].meaning);
    assert.equal(day.words.find(w => w.key === 'saved:stash').article, undefined);
  }
  state.board = { deletedPieces: [{ kind: 'annotation', pieceId: 'n1' }, { kind: 'saved', pieceId: 'stash' }] };
  const { entries } = offers(state);
  assert.deepEqual(entries.find(e => e.saves).saves.map(s => s.key), ['annotation:long']);
  assert.equal(entries.find(e => e.word).word.href, undefined);
  assert.equal(entries.length, 2);
  state.board.deletedGroups = ['read:kiosk'];
  assert.deepEqual(offers(state).entries.map(e => e.key), ['annotation:long', 'saved:from-tutor']);
});

test('undated pieces keep their own identities and never acquire a neighboring date', () => {
  const state = journal({ board: { deletedPieces: [{ kind: 'saved', pieceId: 'w1' }] } });
  state.reading.bookmarkedAt.kiosk = '2026-01-03T00:00Z';
  const { entries, undated } = offers(state);
  assert.deepEqual(entries.map(row => row.label), ['Read']);
  assert.deepEqual(undated.map(row => row.key).sort(), ['annotation:n1', 'saved:w2', 'saved:w3']);
  assert.equal(undated.find(row => row.key === 'annotation:n1').save.messages.length, 2);
});

test('copied tutor context does not bring deleted saves or reflection takeaways into History', () => {
  const word = { title: '再', kind: 'Word', savedAt: '2026-01-01T00:00Z', detail: 'again' };
  const state = journal({
    saved: [
      { ...word, id: 'copy', source: 'Copied from the deleted note' },
      { ...word, id: 'prior', source: 'Independent context' },
      { ...word, id: 'discussion', reference: { kind: 'annotation', id: 'n1' }, source: 'Deleted margin note' },
      { ...word, id: 'chat', reference: { kind: 'reflection', id: 'r1', label: 'Birdwatching' },
        source: '{"takeaways":["hidden"]}' },
    ],
    wordIntakes: [{ id: 'i', externalNoteId: 'deleted', context: 'Copied from the deleted note', savedIds: ['copy', 'prior'] }],
    board: { deletedPieces: [{ kind: 'saved', pieceId: 'deleted' }, { kind: 'annotation', pieceId: 'n1' }] },
  });
  const { entries } = offers(state);
  assert.deepEqual(entries.map(e => e.word.context).filter(Boolean), ['Independent context', 'Birdwatching']);
  assert.doesNotMatch(JSON.stringify(entries), /deleted note|Deleted margin|takeaways/);
});
