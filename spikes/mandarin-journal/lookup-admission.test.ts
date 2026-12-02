import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test, { type TestContext } from 'node:test';
import { openJournal } from './journal.ts';
import { LOOKUP_REVIEWS_PER_PASS, lookupReviews } from './lookup-admission.ts';
import { demoFriend, demoTutor } from './practice.ts';
import { readerLedger } from './reader-ledger.ts';
import { events } from './record.ts';
import type { TurnContext, TutorResult } from './tutor.ts';

function setup(t: TestContext, respond = (ctx: TurnContext): TutorResult => demoTutor(ctx)) {
  const folder = mkdtempSync(join(tmpdir(), 'journal-reading-practice-'));
  const path = join(folder, 'fixture.sqlite');
  const calls: TurnContext[] = [];
  const j = openJournal(path, {
    mode: 'demo', friend: async ctx => demoFriend(ctx),
    tutor: async ctx => { calls.push(ctx); return respond(ctx); },
  });
  const db = new DatabaseSync(path);
  t.after(() => { j.close(); db.close(); rmSync(folder, { recursive: true, force: true }); });
  const ledger = readerLedger(path);
  function tap(form: string, documentId: string, sentence = form + '。', sense: string | null = null, gloss = form + ' in English') {
    const start = sentence.indexOf(form);
    assert.ok(start >= 0);
    const end = start + form.length;
    return ledger.record({
      documentId, blockId: 'p1', endBlockId: 'p1', sourceEnd: start + 1,
      startedAt: new Date().toISOString(), input: { kind: 'tap', text: sentence, start, end: start + 1 },
      result: { start, end, route: sense ? 'catalog' : 'context', evidence: { selectedSenseId: sense },
        answer: { span: form, pinyin: 'pīnyīn', gloss } },
    });
  }
  async function settle() {
    for (let i = 0; j.busy() && i < 200; i++) await new Promise(r => setTimeout(r, 10));
    assert.ok(!j.busy());
  }
  async function start(mode: 'Daily mix' | 'Past mistakes' = 'Daily mix') {
    await j.act({ type: 'practice', id: randomUUID(), mode });
    await settle();
    return j.get().practice.card;
  }
  return { j, db, ledger, calls, tap, settle, start };
}

test('Daily mix teaches an admitted lookup and offers a declined lookup with its reading sentence', async t => {
  const { j, db, ledger, calls, tap, start } = setup(t);
  const sentence = '戏开场前，师傅把氍毹铺好。';
  for (const doc of ['article', 'essay']) tap('散场', doc, '散场以后，我们一起回家。');
  tap('氍毹', 'article', sentence);
  tap('氍毹', 'article', sentence);
  tap('箱子', 'essay');
  const before = [...ledger.rows()];
  const lesson = await start();
  assert.equal(lesson?.kind, 'lesson');
  assert.equal(lesson.prompt, '散场');
  assert.equal(calls.find(c => c.trigger === 'teach')?.teach?.encounter, '散场以后，我们一起回家。');
  const reviews = lookupReviews(db);
  assert.deepEqual(reviews.map(r => [r.encounter.form, r.encounter.count, r.encounter.readingCount, r.body.decisions[0].admit]),
    [['散场', 2, 2, true], ['氍毹', 2, 1, false]]);
  assert.match(reviews[0].body.decisions[0].reason, /2 readings/);
  assert.deepEqual(events(db), []);
  assert.deepEqual(j.get().saved, []);
  const next = await j.act({ type: 'next', cardId: lesson.id, id: randomUUID() });
  const reminder = next.practice.card;
  assert.equal(reminder?.kind, 'reminder');
  assert.equal(reminder.reminder?.form, '氍毹');
  assert.equal(reminder.reminder?.context, sentence);
  await j.act({ type: 'answer', cardId: reminder.id, answer: "I've got this", id: randomUUID() });
  assert.deepEqual(events(db).map(e => e.kind), ['lesson', 'reminder']);
  assert.deepEqual([...ledger.rows()], before);
});

test('a capped pass continues on the next session and reuses completed judgments on unchanged evidence', async t => {
  const { db, tap, start } = setup(t);
  for (const form of ['兰花', '梅花', '桃花', '菊花']) {
    tap(form, 'a');
    tap(form, 'b');
  }
  await start();
  assert.equal(lookupReviews(db).length, LOOKUP_REVIEWS_PER_PASS);
  await start(); // resume the same session
  assert.equal(lookupReviews(db).length, LOOKUP_REVIEWS_PER_PASS);
  await start('Past mistakes');
  await start();
  assert.equal(new Set(lookupReviews(db).map(r => r.encounter.form)).size, 4);
  await start('Past mistakes');
  await start();
  assert.equal(lookupReviews(db).length, 4);
});

test('an existing save sees individual reading senses even below the candidate threshold', async t => {
  const { j, tap, calls, settle } = setup(t);
  tap('报备', 'article', '访客要向物业报备。', 'notify');
  await j.act({ type: 'addWord', id: randomUUID(), text: '报备' });
  await settle();
  const request = calls.find(c => c.trigger === 'admit')!.admission!;
  assert.equal(request.explicit, true);
  const [reading] = request.forms[0].encounters.lookups!;
  assert.deepEqual([reading.acceptedSenseId, reading.count, reading.sentence], ['notify', 1, '访客要向物业报备。']);
});

test('a flag arriving during judgment drops the stale candidate and leaves starter practice available', async t => {
  const { tap, ledger, start, db } = setup(t, ctx => {
    if (ctx.trigger === 'admit') ledger.flag(last);
    return demoTutor(ctx);
  });
  tap('值得', 'first');
  const last = tap('值得', 'second');
  assert.equal((await start())?.kind, 'choice');
  assert.deepEqual(lookupReviews(db), []);
});

test('teaching and recall keep the admitted reading sense when a homograph is a quiet saved piece', async t => {
  const { j, tap, start, settle, calls, db } = setup(t, ctx => {
    if (ctx.trigger === 'admit' && ctx.admission?.origin !== 'lookup')
      return { admission: { decisions: [{ form: '行', admit: false, reason: 'Recognition is enough.' }] } };
    return demoTutor(ctx);
  });
  await j.act({ type: 'addWord', id: randomUUID(), text: '行', context: '我们改到周五见，行吗？' });
  await settle();
  assert.match(j.get().saved[0].word!.meaning, /acceptable/);
  const sentence = '她在这行干了十年。';
  for (const doc of ['first', 'second']) tap('行', doc, sentence, 'line-of-work', 'A line of business.');
  const lesson = await start();
  assert.equal(lesson?.kind, 'lesson');
  assert.equal(calls.find(ctx => ctx.teach)?.teach?.gloss, 'A line of business.');
  await j.act({ type: 'next', id: randomUUID(), cardId: lesson.id });
  await settle();
  const taught = events(db).find(e => e.kind === 'lesson')!;
  assert.equal(taught.context.savedWordId, undefined);
  assert.equal(j.priority()[0]?.readingSense?.acceptedSenseId, 'line-of-work');
  await start('Past mistakes');
  const recall = await start();
  assert.equal(recall?.kind, 'recall');
  assert.equal(calls.findLast(ctx => ctx.practiceWord?.title === '行')?.practiceWord?.meaning, 'A line of business.');
});

test('a later wrong flag withdraws a lookup grant and its unfinished lesson from the next session', async t => {
  const { tap, ledger, start, j } = setup(t);
  tap('值得', 'first');
  const flagged = tap('值得', 'second');
  assert.equal((await start())?.kind, 'lesson');
  ledger.flag(flagged);
  assert.equal(j.priority().length, 0);
  await start('Past mistakes');
  assert.equal((await start())?.kind, 'choice');
});
