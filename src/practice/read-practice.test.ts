import '../../test/enable-open-writing.ts';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test, { type TestContext } from 'node:test';
import { demoCuration } from '../tools/demo-curation.ts';
import { openJournal } from '../journal.ts';
import { demoFriend, demoTutor } from './practice.ts';
import { lookupReviews } from '../intake/lookup-admission.ts';
import { readerLedger } from '../reading/reader-ledger.ts';
import { appendEvent, eventById, events, judgments } from '../storage/record.ts';
import { evidenceOfTeaching } from './teaching-events.ts';
import type { TurnContext, TutorResult } from '../tutor/tutor.ts';
import { seedFinishedSession, seedQueued } from '../../test/queued.ts';

const known = 'Knew it';
const notKnown = "Didn't know";

function setup(t: TestContext, respond?: (turn: TurnContext) => TutorResult | undefined,
  catalogReading?: (form: string) => string | undefined, recognitionOnly = false) {
  const dir = mkdtempSync(join(tmpdir(), 'journal-read-practice-'));
  const path = join(dir, 'fixture.sqlite');
  const calls: TurnContext['trigger'][] = [];
  const j = openJournal(path, {
    mode: 'demo',
    // Prioritize read checks to exercise the cap and form reservations.
    compare: input => demoCuration({ ...input, candidates: [
      ...input.candidates.filter(c => c.readCheck), ...input.candidates.filter(c => !recognitionOnly && !c.readCheck),
    ] }),
    friend: async ctx => demoFriend(ctx),
    tutor: async ctx => {
      calls.push(ctx.trigger);
      const response = respond?.(ctx);
      if (response) return response;
      if (ctx.trigger === 'practice') return { reply: '', action: null };
      if (ctx.trigger === 'admit' && ctx.admission) return { admission: {
        decisions: ctx.admission.forms.map(({ form }) => ({ form, admit: false, reason: 'Recognition is sufficient.' })),
      } };
      return demoTutor(ctx);
    },
  }, undefined, undefined, catalogReading && (() => catalogReading));
  const db = new DatabaseSync(path);
  t.after(() => {
    j.close();
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const ledger = readerLedger(path);
  let gestureTime = Date.now() - 60_000;
  function tap(form: string, source: string, sentence = form + '。', meaning = 'Recognition gloss', pinyin = 'pīnyīn') {
    const start = sentence.indexOf(form);
    assert.ok(start >= 0);
    return ledger.record({
      documentId: source, blockId: 'p1', endBlockId: 'p1', sourceEnd: start + 1,
      startedAt: new Date(++gestureTime).toISOString(),
      input: { kind: 'tap', text: sentence, start, end: start + 1 },
      result: { start, end: start + form.length, route: 'context', evidence: {},
        answer: { span: form, pinyin, gloss: meaning } },
    });
  }
  async function settle() {
    for (let i = 0; i < 100 && j.busy(); i++) await new Promise(resolve => setTimeout(resolve, 20));
    assert.equal(j.busy(), false, 'background work should finish');
  }
  async function start() {
    await j.curate();
    await j.act({ id: randomUUID(), type: 'practice', mode: 'Daily mix' });
    await settle();
    return j.get().practice.card;
  }
  async function freshDailyMix() {
    seedFinishedSession(db);
    return start();
  }
  function reveal(cardId: string) {
    return j.act({ id: randomUUID(), type: 'reveal', cardId });
  }
  async function next(cardId: string) {
    await j.act({ id: randomUUID(), type: 'next', cardId });
    await settle();
    return j.get().practice.card;
  }
  function prepared() {
    return db.prepare("SELECT card FROM curation_preparations WHERE status='ready'").all()
      .map(row => JSON.parse(String(row.card)) as { id: string; kind: string; readCheck?: { form: string } });
  }
  return { j, db, calls, tap, settle, start, freshDailyMix, reveal, next, prepared };
}

test('a Read check needs distinct sources and records recognition only after reveal', async t => {
  // The learner starts on October 31, before the clocks change in New York.
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-11-01T03:30:00Z') });
  const { j, db, calls, tap, start, freshDailyMix, reveal, next } = setup(t, undefined, undefined, true);
  await j.act({ id: randomUUID(), type: 'timeZone', timeZone: 'America/New_York' });
  const form = '氍毹';
  const meaning = 'A carpet used on a stage.';
  const pinyin = 'qúshū';
  const context = '戏开场前，师傅把氍毹铺好。';
  tap(form, 'article', context, meaning, pinyin);
  tap(form, 'article', context, meaning, pinyin);
  assert.notEqual((await start())?.kind, 'read', 'two taps on the same reading supply one source');

  tap(form, 'essay', context, meaning, pinyin);
  const card = await freshDailyMix();
  assert.ok(card?.kind === 'read');
  assert.deepEqual(card.readCheck, { form, context });
  assert.equal(card.readRevealed, undefined);
  const answer = { id: randomUUID(), type: 'answer' as const, cardId: card.id, answer: known };
  await assert.rejects(j.act(answer), /reveal the word/i);
  assert.deepEqual(j.get().attempts, []);
  assert.deepEqual(events(db), []);

  assert.deepEqual(evidenceOfTeaching(db, [form], []), [], 'a lookup and an assigned card teach nothing by themselves');
  const before = calls.length;
  const revealed = await reveal(card.id);
  assert.equal(revealed.practice.card?.id, card.id);
  assert.ok(revealed.practice.card?.kind === 'read');
  assert.equal(revealed.practice.card.readRevealed, true);
  assert.deepEqual(revealed.practice.card.readCheck, { form, context, meaning, pinyin });
  assert.equal(revealed.practice.result, null);
  assert.deepEqual(revealed.attempts, []);
  assert.deepEqual(events(db), []);

  const delivered = evidenceOfTeaching(db, [form], []);
  assert.deepEqual(delivered.map(e => e.excerpt), [meaning], 'an explicit reveal teaches before any grade');
  const answered = await j.act(answer);
  assert.ok(answered.practice.result);
  assert.equal(answered.practice.result.correct, null);
  assert.equal(answered.attempts.at(-1)?.id, answer.id);
  assert.equal((await j.act(answer)).attempts.length, 1, 'replaying the same answer is idempotent');
  const event = eventById(db, answer.id);
  assert.ok(event);
  assert.deepEqual([event.kind, event.ref, event.text, event.targets], ['answer', card.id, known, [form]]);
  assert.equal(event.context.kind, 'read');
  assert.equal(event.context.recognition, 'known');
  assert.deepEqual(events(db).map(row => row.id), [answer.id]);
  assert.ok(!judgments(db).some(row => row.eventId === answer.id));
  assert.deepEqual(calls.slice(before), [], 'revealing and answering need no tutor');
  await next(card.id);

  t.mock.timers.setTime(Date.parse('2026-11-07T04:59:00Z'));
  assert.notEqual((await freshDailyMix())?.kind, 'read', 'still cooling down a minute before local midnight');
  t.mock.timers.setTime(Date.parse('2026-11-07T05:00:00Z'));
  assert.equal(await freshDailyMix(), null, 'cooldown expiry alone does not put the word back');
  const mistake = () => appendEvent(db, { kind: 'answer', id: randomUUID(), at: new Date().toISOString(),
    surface: 'practice', targets: [form], text: '', context: { kind: 'recall', correct: false } });
  mistake();
  const returned = await freshDailyMix();
  assert.ok(returned?.kind === 'read');
  assert.equal(returned.readCheck?.form, form);

  await reveal(returned.id);
  const flaggedAnswer = randomUUID();
  await j.act({ id: flaggedAnswer, type: 'answer', cardId: returned.id, answer: known });
  const flagId = randomUUID();
  await j.act({ id: flagId, type: 'flagExercise', attemptId: flaggedAnswer });
  assert.equal(eventById(db, flagId)?.ref, flaggedAnswer);
  assert.deepEqual(evidenceOfTeaching(db, [form], []), delivered, 'the flagged card no longer counts as teaching');
  assert.notEqual((await next(returned.id))?.kind, 'read', 'a flag still leaves the form served in this session');

  assert.equal(await freshDailyMix(), null, 'a flagged exercise does not reopen the word');
  mistake();
  const afterFlag = await freshDailyMix();
  assert.ok(afterFlag?.kind === 'read', 'the flagged answer imposes no cooldown');
  assert.equal(afterFlag.readCheck?.form, form);
  await reveal(afterFlag.id);
  const notKnownId = randomUUID();
  const answeredWithoutKnowing = await j.act({ id: notKnownId, type: 'answer', cardId: afterFlag.id, answer: notKnown });
  assert.equal(answeredWithoutKnowing.practice.result?.correct, null);
  assert.equal(eventById(db, notKnownId)?.context.recognition, 'not_known');
  assert.equal(eventById(db, notKnownId)?.text, notKnown);
  assert.ok(!judgments(db).some(row => row.eventId === notKnownId));
  assert.notEqual((await next(afterFlag.id))?.kind, 'read', 'the same form waits for a new session');
  const sameDay = await freshDailyMix();
  assert.ok(sameDay?.kind === 'read');
  assert.equal(sameDay.readCheck?.form, form, "a response of Didn't know can return on the same day");
  assert.deepEqual(j.priority(), []);
});

test('reveal can supply a missing pronunciation from the local practice catalog', async t => {
  const { tap, start, reveal } = setup(t, undefined, form => form === '摞' ? 'luò' : undefined);
  for (const source of ['first', 'second']) tap('摞', source, '把碗摞起来。', 'stack up', '');
  const card = await start();
  assert.ok(card?.readCheck);
  assert.equal(card.readCheck.pinyin, undefined);
  assert.equal((await reveal(card.id)).practice.card?.readCheck?.pinyin, 'luò');
});

test('removing a read check keeps the form out of practice after new reading evidence earns admission', async t => {
  const form = '屠龙之技';
  let admit = false;
  const { j, db, tap, settle, start, freshDailyMix, next, reveal } = setup(t, ctx => {
    if (admit && ctx.admission?.forms[0]?.form === form)
      return { admission: { decisions: [{ form, admit: true, reason: 'Useful beyond this reading.' }] } };
  });
  for (const word of [form, '蜘蛛']) {
    await j.act({ id: randomUUID(), type: 'addWord', text: word });
    await settle();
    assert.equal(j.confirmDisplay([{ kind: 'tutor', id: j.get().tutor.at(-1)!.id! }]), 1);
  }
  for (const source of ['first', 'second']) tap(form, source);
  const read = await start();
  assert.ok(read?.readCheck?.form === form);
  const removed = await j.act({ id: randomUUID(), type: 'withdrawAdmission', cardId: read.id });
  assert.deepEqual(removed.attempts, []);
  assert.equal(removed.practice.card, null);
  admit = true;
  tap(form, 'third');
  for (const source of ['first', 'second']) tap('屠龙', source);
  const component = await freshDailyMix();
  assert.ok(lookupReviews(db).some(r => r.encounter.form === form && r.body.decisions[0]?.admit));
  assert.ok(!j.priority().some(row => row.target.form === form));
  assert.ok(component?.readCheck?.form === '屠龙');
  await reveal(component.id);
  await j.act({ id: randomUUID(), type: 'answer', cardId: component.id, answer: known });
  assert.equal(await next(component.id), null, 'no read check or lesson for the removed spelling');
});

test('A resumed sitting keeps the same session cap', async t => {
  const { j, tap, settle, start, freshDailyMix, reveal, next } = setup(t);
  const shared = '屠龙之技';
  const reads = [shared, '氍毹', '糖葫芦'];
  const savedOnly = '蜘蛛';
  for (const form of [shared, savedOnly]) {
    await j.act({ id: randomUUID(), type: 'addWord', text: form, context: '我看到了' + form + '。' });
    await settle();
    assert.equal(j.confirmDisplay([{ kind: 'tutor', id: j.get().tutor.at(-1)!.id! }]), 1);
  }
  assert.ok(j.get().saved.some(item => item.title === savedOnly && item.word?.meaning));
  for (const form of reads) {
    tap(form, 'one');
    tap(form, 'two');
  }

  const seen = new Set<string>();
  let card = await start();
  for (let i = 0; i < reads.length; i++) {
    assert.ok(card?.kind === 'read');
    assert.ok(card.readCheck);
    seen.add(card.readCheck.form);
    await reveal(card.id);
    await j.act({ id: randomUUID(), type: 'answer', cardId: card.id, answer: known });
    card = await next(card.id);
  }
  assert.deepEqual(seen, new Set(reads));
  assert.equal(card, null, 'a displayed explanation alone adds no extra card');

  const added = '砂锅';
  tap(added, 'one');
  tap(added, 'two');
  assert.notEqual((await start())?.kind, 'read', 'resuming retains the three Reads already served');
  const fresh = await freshDailyMix();
  assert.ok(fresh?.kind === 'read');
  assert.equal(fresh.readCheck?.form, added);
});

test('an open-answer callback takes the place of an already prepared Read on its form', async t => {
  const form = '透透气';
  const cue = 'Say you need to step outside for a breath of fresh air.';
  const { j, db, tap, settle, start, next, prepared } = setup(t, ctx => {
    if (ctx.trigger === 'answer') return { landed: false, reply: '你可以说“出去透透气”。', callback: {
      form, reason: 'The learner reached for a breath of fresh air.',
      recall: { prompt: cue, accepted: [], explanation: 'Get a breath of fresh air.' },
    } };
  });
  seedQueued(db, [{
    kind: 'open', format: 'express', title: 'Plans after class', rationale: 'Answer a friend.',
    prompt: '下课以后，你打算做什么？',
    accepted: [], choices: [], answer: '出去走走。', explanation: 'Tell your friend what you want to do.',
  }]);
  await settle();
  tap(form, 'one', '出去透透气。');
  tap(form, 'two', '我出去透透气。');
  const opener = await start();
  assert.ok(opener?.kind === 'open');
  const queued = prepared().find(card => card.kind === 'read' && card.readCheck?.form === form);
  assert.ok(queued, 'the light exercise was ready behind the open prompt');

  const answer = randomUUID();
  await j.act({ id: answer, type: 'answer', cardId: opener.id, answer: '我想出去拿空气。' });
  await settle();
  const callback = events(db).find(event => event.kind === 'callback' && event.ref === answer);
  assert.deepEqual(callback?.targets, [form]);
  const nextCard = await next(opener.id);
  assert.ok(!db.prepare('SELECT 1 FROM curation_servings WHERE card=?').get(queued.id),
    'the prepared Read is withheld when the target has open recall work');
  assert.ok(nextCard?.kind === 'recall');
  assert.equal(nextCard.prompt, cue);
  const recalled = await j.act({ id: randomUUID(), type: 'answer', cardId: nextCard.id, answer: form });
  assert.equal(recalled.practice.result?.correct, true);
  assert.equal(await next(nextCard.id), null, 'the earlier Read cannot follow its callback in this sitting');
});

const explanation = 'Here 荤 adds a risqué tone to the otherwise neutral word 段子.';

test('an English explanation counts as a lookup but an earlier Mandarin use supplies the read check', async t => {
  const { tap, start } = setup(t, undefined, undefined, true);
  const context = '他在 Zoom 上讲了个荤段子。';
  tap('荤', 'story', context, 'off-color', 'hūn');
  tap('荤', 'note', explanation, 'off-color', 'hūn');
  assert.deepEqual((await start())?.readCheck, { form: '荤', context });
});

test('a waiting read check drops the stored explanation and can still reveal and record a response', async t => {
  const { tap, j, db, reveal } = setup(t, undefined, undefined, true);
  tap('荤', 'first', '这里的“荤”是指低俗的内容。', 'off-color', 'hūn');
  tap('荤', 'second', explanation, 'off-color', 'hūn');
  await j.curate();
  const ready = db.prepare("SELECT card FROM curation_preparations WHERE status='ready' AND card->>'kind'='read'").get()!;
  const saved = JSON.parse(String(ready.card));
  assert.equal(saved.readCheck.context, undefined);
  db.prepare("UPDATE curation_preparations SET card=json_set(card,'$.readCheck.context',?,'$.readCheck.contextStart',?,'$.source',?) WHERE card=?")
    .run(explanation, explanation.indexOf('荤'), explanation, ready.card);
  const card = (await j.act({ id: randomUUID(), type: 'practice', mode: 'Daily mix' })).practice.card!;
  assert.equal(card.id, saved.id);
  assert.deepEqual(card.readCheck, { form: '荤', context: undefined });
  assert.doesNotMatch(JSON.stringify(card), /risqué/);
  assert.equal((await reveal(card.id)).practice.card?.readCheck?.meaning, 'off-color');
  const result = await j.act({ type: 'answer', id: randomUUID(), cardId: card.id, answer: known });
  assert.equal(result.attempts.at(-1)?.answer, known);
  assert.equal(events(db).find(e => e.kind === 'answer')?.context.recognition, 'known');
});
