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
import { appendEvent, events } from './record.ts';
import { recordReadReveal } from './teaching-events.ts';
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
  let gestureTime = Date.now() - 60_000;
  function tap(form: string, source: string | { cardId: string; part: string }, sentence = form + '。', sense: string | null = null, gloss = 'A short English gloss.') {
    const start = sentence.indexOf(form);
    assert.ok(start >= 0);
    const end = start + form.length;
    return ledger.record({
      ...(typeof source === 'string' ? { documentId: source, blockId: 'p1', endBlockId: 'p1', sourceEnd: start + 1 }
        : { source: { kind: 'practice' as const, ...source } }),
      startedAt: new Date(++gestureTime).toISOString(), input: { kind: 'tap', text: sentence, start, end: start + 1 },
      result: { start, end, route: sense ? 'catalog' : 'context', evidence: { selectedSenseId: sense },
        answer: { span: form, pinyin: 'pīnyīn', gloss } },
    });
  }
  async function settle() {
    for (let i = 0; j.busy() && i < 200; i++) await new Promise(r => setTimeout(r, 10));
    assert.ok(!j.busy());
  }
  async function start(mode: 'Daily mix' | 'Past mistakes' = 'Daily mix') {
    if (mode === 'Daily mix') await j.curate();
    await j.act({ type: 'practice', id: randomUUID(), mode });
    await settle();
    return j.reconcileAndGet().practice.card;
  }
  return { j, db, ledger, calls, tap, settle, start };
}

test('Daily mix teaches an admitted lookup and offers a declined lookup with its reading sentence', async t => {
  const { j, db, ledger, calls, tap, start } = setup(t);
  const sentence = '戏开场前，师傅把氍毹铺好。';
  // Independent earlier read help, left before self-assessment. Repeated
  // taps on a single reading do not themselves establish teaching.
  const meaning = 'A carpet for a stage.';
  recordReadReveal(db, { mode: 'Daily mix', index: 0, result: null, cards: [{
    id: 'earlier', kind: 'read', readCheck: { form: '氍毹', meaning }, readRevealed: true,
    choices: [], prompt: '氍毹', answer: '', explanation: '', source: 'Earlier reading',
  }] });
  for (const doc of ['article', 'essay']) tap('散场', doc, '散场以后，我们一起回家。');
  tap('氍毹', 'article', sentence, null, meaning);
  tap('氍毹', 'article', sentence, null, meaning);
  tap('箱子', 'essay');
  const before = [...ledger.rows()];
  const lesson = await start();
  assert.equal(lesson?.kind, 'lesson');
  assert.equal(lesson.prompt, '散场');
  const encounter = calls.find(c => c.trigger === 'teach')?.teach?.encounter;
  assert.equal(encounter, '散场以后，我们一起回家。');
  const reviews = lookupReviews(db);
  assert.deepEqual(reviews.map(r => [r.encounter.form, r.encounter.count, r.encounter.readingCount, r.body.decisions[0].admit]),
    [['散场', 2, 2, true], ['氍毹', 2, 1, false]]);
  assert.match(reviews[0].body.decisions[0].reason, /2 readings/);
  assert.deepEqual(events(db), []);
  assert.deepEqual(j.reconcileAndGet().saved, []);
  const next = await j.act({ type: 'next', cardId: lesson.id, id: randomUUID() });
  const reminder = next.practice.card;
  assert.equal(reminder?.kind, 'reminder');
  assert.equal(reminder.reminder?.form, '氍毹');
  assert.equal(calls.find(c => c.trigger === 'reminder' && c.reminder?.forms.includes('氍毹'))?.reminder?.encounter, sentence);
  assert.equal(reminder.reminder?.context, undefined);
  assert.equal(reminder.reminder?.meaning, meaning);
  await j.act({ type: 'answer', cardId: reminder.id, answer: "I've got this", id: randomUUID() });
  assert.deepEqual(events(db).map(e => e.kind), ['lesson', 'reminder']);
  assert.deepEqual([...ledger.rows()], before);
});

test('a capped review continues on the next comparison and reuses completed judgments on unchanged evidence', async t => {
  const { j, db, tap, start } = setup(t);
  for (const form of ['兰花', '梅花', '桃花', '菊花']) {
    tap(form, 'a');
    tap(form, 'b');
  }
  await start();
  assert.equal(lookupReviews(db).length, LOOKUP_REVIEWS_PER_PASS);
  await j.act({ id: randomUUID(), type: 'practice', mode: 'Daily mix' }); // resume without a fresh comparison
  assert.equal(lookupReviews(db).length, LOOKUP_REVIEWS_PER_PASS);
  await start('Past mistakes');
  await start();
  assert.equal(new Set(lookupReviews(db).map(r => r.encounter.form)).size, 4);
  await start('Past mistakes');
  await start();
  assert.equal(lookupReviews(db).length, 4);
});

test('mixed and practice-only candidates share the pass cap and a read check quotes its card sentence', async t => {
  const { j, db, tap, start } = setup(t);
  const a = { cardId: 'a', part: 'prompt' };
  const b = { cardId: 'b', part: 'explanation' };
  tap('氍毹', 'b', '舞台上的毯子叫氍毹。');
  tap('兰花', a);
  tap('兰花', { ...a, part: 'feedback' });
  tap('梅花', 'one');
  tap('梅花', 'two');
  tap('散场', a, '散场了。', 'disperse');
  tap('散场', b, '散场了。', 'disperse');
  // The latest gesture supplies the source sentence, even when the two IDs match.
  const sentence = '师傅把氍毹卷起来。';
  tap('氍毹', b, '散场了。' + sentence + '我们也走了。');
  const lesson = await start();
  const reviews = lookupReviews(db);
  assert.equal(reviews.length, LOOKUP_REVIEWS_PER_PASS);
  assert.deepEqual(new Set(reviews.map(r => r.encounter.form)), new Set(['散场', '梅花', '氍毹']));
  assert.match(reviews.find(r => r.encounter.form === '氍毹')!.body.decisions[0].reason, /one reading and one practice card/);
  const review = reviews.find(r => r.encounter.form === '散场')!;
  assert.match(review.body.decisions[0].reason, /2 practice cards/);
  assert.equal(review.encounter.acceptedSenseId, 'disperse');
  assert.deepEqual('source' in review.encounter && review.encounter.source, { kind: 'practice', ...b });
  assert.equal(lesson?.kind, 'lesson');
  assert.deepEqual(events(db), []);
  const next = await j.act({ type: 'next', cardId: lesson.id, id: randomUUID() });
  assert.equal(next.practice.card?.kind, 'read');
  assert.equal(next.practice.card.readCheck?.context, sentence);
  await start('Past mistakes');
  await start();
  const rotated = lookupReviews(db);
  assert.equal(rotated.length, 4);
  assert.equal(rotated[3].encounter.form, '兰花');
  assert.equal(rotated[3].encounter.practiceCardCount, 1);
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

test('a flag arriving during judgment drops the stale candidate and leaves the pool empty', async t => {
  const { j, tap, ledger, start, db } = setup(t, ctx => {
    if (ctx.trigger === 'admit') ledger.flag(last);
    return demoTutor(ctx);
  });
  tap('值得', 'first');
  const last = tap('值得', 'second');
  assert.equal(await start(), null);
  assert.equal(j.reconcileAndGet().practice.done, true);
  assert.equal(j.reconcileAndGet().practice.session?.stopped, 'exhausted');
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
  assert.match(j.reconcileAndGet().saved[0].word!.meaning, /acceptable/);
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
  assert.equal(await start(), null);
  assert.equal(j.reconcileAndGet().practice.done, true);
  assert.equal(j.reconcileAndGet().practice.session?.stopped, 'exhausted');
});


test('a fresh positive lookup review cannot readmit a learner-removed spelling', async t => {
  const { j, db, tap, start } = setup(t);
  const form = '散场';
  appendEvent(db, { id: 'removed', at: new Date().toISOString(), kind: 'admissionWithdrawn', surface: 'practice',
    text: '', targets: [form], context: { cardId: 'starter', attemptId: null } });
  for (const doc of ['article', 'essay']) tap(form, doc, '散场以后，我们一起回家。');
  const shown = await start();
  assert.deepEqual(lookupReviews(db).map(r => [r.encounter.form, r.body.decisions[0].admit]), [[form, true]]);
  assert.ok(!j.priority().some(r => r.target.form === form));
  assert.notEqual(shown?.prompt, form);
  assert.notEqual(shown?.readCheck?.form, form);
  assert.deepEqual(events(db).map(e => e.kind), ['admissionWithdrawn']);
});

test('an additional lookup preserves a prepared lesson, but flagging its source retires it', async t => {
  const { j, db, ledger, tap, settle, calls } = setup(t);
  tap('散场', 'article', '散场以后，我们一起回家。');
  const source = tap('散场', 'essay', '散场以后，我们一起回家。');
  await settle();
  const plan = db.prepare("SELECT decision,card FROM curation_preparations WHERE status='ready' AND card->>'kind'='lesson'");
  const first = plan.get()!;
  assert.ok(first);
  tap('散场', 'book', '刚散场，大家都还没走。');
  j.lookupFlagged(); // Recheck the ledger before the new encounter gets a review.
  assert.deepEqual(plan.get(), first);
  await j.curate();
  assert.deepEqual(plan.get(), first);
  assert.equal(calls.filter(c => c.teach).length, 1);
  ledger.flag(source);
  j.lookupFlagged();
  assert.equal(plan.get(), undefined);
  assert.equal(db.prepare('SELECT status FROM curation_preparations WHERE decision=?').get(first.decision)?.status, 'invalidated');
});
