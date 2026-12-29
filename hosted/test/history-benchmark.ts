// Synthetic only. No provider calls or journal files.
import { gzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { openJournal } from '../../src/journal.ts';
import { catalogue } from '../../src/practice/practice.ts';
import { fresh } from '../storage/journal.ts';

export function historyFixture(days: number) {
  const db = fresh('America/New_York');
  const s = db.journal;
  let seq = 0;
  const id = () => createHash('sha256').update(String(++seq)).digest('hex').slice(0, 32)
    .replace(/(.{8})(.{4}).(.{3}).(.{3})(.{12})/, '$1-$2-4$3-8$4-$5');
  const words = [
    ['车站', 'chēzhàn', 'station'], ['路口', 'lùkǒu', 'intersection'], ['酒店', 'jiǔdiàn', 'hotel'],
    ['书店', 'shūdiàn', 'bookshop'], ['码头', 'mǎtóu', 'pier'], ['公园', 'gōngyuán', 'park'],
  ];
  for (let i = 0; i < days; i++) {
    const at = new Date(Date.UTC(2026, 11, 20 + i - days, 14)).toISOString();
    const [title, pinyin, meaning] = words[i % words.length];
    const [place, sound, gloss] = words[(i + 1) % words.length];
    const sentence = title + '离' + place + '有多远？';
    function event(kind: string, surface: string, text: string) {
      const item = id();
      db.rows.events.push({ id: item, seq: ++db.highWater.events, at, kind, surface, text, ref: null,
        context_json: '{}', targets_json: '[]' });
      return item;
    }
    const messageId = event('ask', 'tutor', sentence);
    s.tutor.push({ id: messageId, at, role: 'user', text: sentence }, { id: id(), role: 'assistant',
      text: 'Use 离 to express distance from a landmark. Try ' + sentence + ' Then you can ask 走路要多久？' });
    const threadId = id();
    s.activeThreadId = threadId;
    s.threads.push({ id: threadId, title: 'Making plans at the ' + meaning, turns: [
      { id: event('chat', 'chat', sentence), at, role: 'user', text: sentence },
      { id: id(), role: 'assistant', text: '不太远，走过去十分钟就到了。' },
    ] });
    const lookup = id();
    const source = { kind: 'tutor' as const, messageId };
    db.lookups.set(lookup, { id: lookup, version: 1, source, completedAt: at, startedAt: at, feedback: null,
      input: { kind: 'tap', text: sentence, start: 0, end: 1 },
      result: { route: 'context', start: 0, end: title.length, evidence: {}, answer: { span: title, pinyin, gloss: meaning } } });
    s.saved.push({ id: id(), savedAt: at, title, kind: 'Message', source: sentence, detail: '',
      message: { source, sentence, start: 0, end: title.length, author: 'learner' } });
    const intake = event('addWord', 'tutor', place);
    const saved = id();
    s.wordIntakes.push({ id: intake, requestId: intake, status: 'ready', text: place, savedIds: [saved], history: [] });
    s.saved.push({ id: saved, savedAt: at, title: place, kind: 'Word', detail: gloss, source: sentence,
      word: { pinyin: sound, meaning: gloss, example: sentence, translation: 'How far is the ' + meaning + ' from the ' + gloss + '?' } });
    s.saved.push({ id: id(), savedAt: at, title: 'Asking about distance to the ' + meaning,
      kind: 'Note', detail: sentence + '\n\nTry a question about walking time instead.', source: 'External tutor · ChatGPT' });
    s.activity.push({ id: id(), at, text: 'Saved ' + title, source: sentence });
    if (i % 4 === 0) {
      const doc = id();
      const text = sentence + '不太远，走过去十分钟就到了。';
      s.reading.imports.push({ id: doc, kind: 'Article', title: '第' + (i + 1) + '课 · 问路', sourceUrl: 'https://example.org/' + i,
        paragraphs: [{ id: 'intro', text }, { id: 'body', text: text.repeat(12) }] });
      s.reading.bookmarkedAt[doc] = at;
      s.reading.positions[doc] = 'intro';
      s.annotationThreads.push({ id: id(), capturedAt: at, anchor: { surface: 'read', ownerId: doc,
        startId: 'intro', endId: 'intro', startOffset: 0, endOffset: sentence.length, quote: sentence },
        messages: [{ id: event('annotation', 'read', 'Why 离?'), at, role: 'user', text: 'Why 离?' },
          { id: id(), role: 'assistant', text: '离 marks the starting point for this distance.' }] });
    }
    for (let n = 0; n < 6; n++) {
      const card = { ...catalogue[(i + n) % catalogue.length], id: id() };
      db.attempts.push({ id: event('answer', 'practice', card.answer), card, answer: card.answer,
        result: { correct: true, feedback: card.explanation } });
    }
  }
  return db;
}

function median(work: () => unknown) {
  work();
  const samples = Array.from({ length: 21 }, () => {
    const start = performance.now();
    work();
    return performance.now() - start;
  });
  return Number(samples.sort((a, b) => a - b)[10].toFixed(3));
}

if (import.meta.main) for (const days of [40, 400]) {
  const db = historyFixture(days);
  const workspace = { db, lookupRevision: 0n };
  const journal = openJournal(workspace);
  const state = journal.getHome('America/New_York');
  const metrics = Object.entries({ ...state, total: state }).map(([key, value]) => {
    const encode = () => Buffer.from(JSON.stringify(value));
    const bytes = encode();
    return { key, bytes: bytes.length, gzip: gzipSync(bytes).length, ms: median(encode) };
  });
  console.log({ days, get: median(() => journal.getHome('America/New_York')), build: median(() => Buffer.from(JSON.stringify(journal.getHome('America/New_York')))) });
  console.table(metrics);
  journal.close();
}

import { database } from './database.ts';
import { provision } from '../storage/admin.ts';
import { hydrate, insertJournal } from '../storage/records.ts';
import { queue, scoped } from '../storage/transaction.ts';
if (import.meta.main && process.env.JOURNAL_TEST_SOCKET) {
  let cleanup: () => Promise<void>;
  const pools = await database({ after(callback) { cleanup = callback; } });
  try {
    for (const days of [40, 400]) {
      const db = historyFixture(days);
      const owner = crypto.randomUUID();
      const zone = db.journal.settings.timeZone!;
      await provision(pools.migrator, owner, zone);
      const scope = (await queue(pools.worker)).find(s => s.learnerId === owner)!;
      await scoped(pools.worker, scope, async client => {
        await insertJournal(client, owner, db);
        await client.query('update journal.settings set initialized=true');
      });
      const samples = [];
      for (let i = 0; i <= 7; ++i) {
        const start = performance.now();
        await scoped(pools.worker, scope, client => hydrate(client, owner, zone, true, { workingSet: true }));
        if (i) samples.push(performance.now() - start);
      }
      console.log({ days, hydrate: samples.sort((a,b) => a - b)[3] });
    }
  } finally { await cleanup!(); }
}
