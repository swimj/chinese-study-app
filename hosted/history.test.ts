import assert from 'node:assert/strict';
import test from 'node:test';
import { gzipSync } from 'node:zlib';
import { openReaderCatalog } from '../src/reading/reader-catalog.ts';
import { openJournal } from '../src/journal.ts';
import { dailyEntries, homeEntries } from '../src/reading/history-page.ts';
import { historyFixture } from './test/history-benchmark.ts';

const zone = 'America/New_York';

test('Home sends only 15 headers at 10× volume and resolves only the requested day’s decisions', t => {
  function measure(days: number) {
    const db = historyFixture(days);
    const receipts: string[] = [];
    const workspace = { db, lookupRevision: 0n };
    const catalog = openReaderCatalog(workspace);
    const lookup = catalog.historyLookup;
    catalog.historyLookup = () => {
      const resolve = lookup();
      return id => { receipts.push(id); return resolve(id); };
    };
    const unexpected = () => assert.fail('History reads must not start dictionary growth');
    const growth = Object.assign(unexpected, { stash: unexpected, busy: () => false });
    const journal = openJournal(workspace, undefined, undefined, undefined, undefined, { catalog, growth });
    t.after(() => journal.close());
    const view = journal.getHome(zone);
    for (const field of ['saved', 'historyExchanges', 'historyWords', 'activity', 'pending', 'photoSession']) assert.ok(!(field in view));
    const { history } = view;
    assert.equal(history.entries.length, 15);
    assert.ok(history.next);
    const bytes = Buffer.from(JSON.stringify(history));
    assert.ok(bytes.length < 4000 && gzipSync(bytes).length < 1400);
    assert.equal(journal.getHistory({ progress: String(history.revision) }), null);
    const second = journal.getHistory({ zone, after: history.next });
    assert.ok(second && 'entries' in second);
    assert.equal(second.entries.length, 15);
    assert.deepEqual(receipts, []);
    const day = second.entries.find(r => r.wordCount);
    assert.ok(day?.key);
    const opened = journal.getHistory({ zone, open: day.key });
    assert.ok(opened && 'detail' in opened && opened.detail?.words);
    assert.ok(opened.detail.words.every(word => word.meaning));
    assert.deepEqual(receipts, [...db.lookups.values()].filter(row => Date.parse(row.completedAt) === day.time).map(row => row.id));
    assert.equal(receipts.length, 1);
    return bytes.length;
  }
  const small = measure(40);
  assert.ok(measure(400) <= small * 1.1);
});

test('Home and a save send bounded practice answers at 10× volume', async t => {
  async function measure(days: number) {
    const db = historyFixture(days);
    const journal = openJournal({ db, lookupRevision: 0n });
    t.after(() => journal.close());
    const latest = db.attempts.at(-1)!.id;
    const first = db.attempts[0].id;
    const load = journal.getHome(zone);
    const save = await journal.actHome({ id: 'keep', type: 'capture', captureKind: 'phrase',
      captureIntent: 'keep', text: '请勿打扰' }, zone);
    for (const view of [load, save]) {
      assert.deepEqual(view.attempts.map(a => a.id), [latest]);
      assert.ok(Buffer.byteLength(JSON.stringify(view.attempts)) < 1500);
    }
    assert.equal(journal.getAttempt(first)?.attempt.id, first);
    assert.equal(journal.get().attempts.length, days * 6);
    return [load, save].map(view => Buffer.byteLength(JSON.stringify(view.attempts)));
  }
  const small = await measure(40);
  const large = await measure(400);
  large.forEach((bytes, i) => assert.ok(bytes <= small[i] * 1.1));
});

test('a refresh choice stays with its card even when a later answer exists', t => {
  const db = historyFixture(1);
  const choice = db.attempts[0];
  choice.card = { id: choice.card.id, choices: [], explanation: '', source: '', kind: 'refresh', prompt: '我分心了。', answer: '分心',
    refreshChoice: 'checked', refresher: { note: 'Lose focus.', callback: 'Try again.' } };
  choice.answer = 'checked';
  choice.result = { correct: null, feedback: '' };
  db.practice.cards = [choice.card];
  const journal = openJournal({ db, lookupRevision: 0n });
  t.after(() => journal.close());
  for (const view of [journal.getHome(zone), journal.getPractice()!]) {
    assert.equal(view.practice.result, null);
    assert.equal(view.practice.card?.refreshChoice, 'checked');
    assert.deepEqual(view.attempts.map(a => a.id), [choice.id, db.attempts.at(-1)!.id]);
  }
});

test('all pages preserve full row order, ties and contents across sources', t => {
  const db = historyFixture(12);
  const newest = db.journal.saved.at(-1)!.savedAt!;
  db.journal.annotationThreads.push({ id: 'margin', capturedAt: newest,
    anchor: { surface: 'chat', ownerId: db.journal.activeThreadId, startId: 'a', endId: 'a',
      startOffset: 0, endOffset: 1, quote: '你' }, messages: [{ role: 'user', text: 'Polite?' }] });
  db.journal.saved.push({ kind: 'Note', id: 'photo', title: 'Photo', source: 'Bus stop', detail: '',
    attachmentId: 'a'.repeat(64), savedAt: newest });
  for (let i = 0; i < 25; ++i) db.journal.saved.push({ id: 'same-' + i, kind: 'Word',
    title: '第' + i, source: '', savedAt: newest, detail: 'another word' });
  const journal = openJournal({ db, lookupRevision: 0n });
  t.after(() => journal.close());
  const expected = dailyEntries(homeEntries(journal.get()).entries, zone);
  const actual = [];
  let after: string | undefined;
  do {
    const page = journal.getHistory({ zone, after });
    assert.ok(page && 'entries' in page);
    for (const row of page.entries) {
      const open = row.key ?? row.href;
      const result = journal.getHistory({ zone, open });
      assert.ok(result && 'detail' in result);
      actual.push(result.detail);
      assert.ok(actual.length <= expected.length);
    }
    after = page.next;
  } while (after);
  assert.deepEqual(actual, expected);
  const bigDay = journal.getHome(zone).history.entries.find(row => row.wordCount === 27);
  assert.ok(bigDay?.text.endsWith('…') && bigDay.text.split('、').length === 3);
  assert.deepEqual(new Set(expected.map(row => row.label)), new Set(['Asked', 'Chatted', 'Read', 'Saved', 'Noted']));
});
