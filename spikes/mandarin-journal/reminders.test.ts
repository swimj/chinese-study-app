import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test, { type TestContext } from 'node:test';
import { openJournal } from './journal.ts';
import { GRADUATION_VERSION } from './lifecycle.ts';
import { demoFriend, demoTutor } from './practice.ts';
import { addJudgment, appendEvent, eventById, events, judgments } from './record.ts';
import { cardSeconds } from './session.ts';
import type { TurnContext, TutorResult } from './tutor.ts';

type Journal = ReturnType<typeof openJournal>;
const quietForm = '屠龙之技';
const encounter = 'I came across 屠龙之技 in a literary footnote.';
const good = 'Good reminder';
const known = "I've got this";

function setup(t: TestContext, tutor?: (ctx: TurnContext) => TutorResult) {
  const folder = mkdtempSync(join(tmpdir(), 'journal-reminders-'));
  const path = join(folder, 'journal.db');
  const calls: TurnContext['trigger'][] = [];
  const j = openJournal(path, {
    mode: 'demo',
    friend: async ctx => demoFriend(ctx),
    tutor: async ctx => {
      calls.push(ctx.trigger);
      return tutor?.(ctx) ?? demoTutor(ctx);
    },
  });
  const record = new DatabaseSync(path);
  t.after(() => {
    record.close();
    j.close();
    rmSync(folder, { recursive: true, force: true });
  });
  return { j, record, calls };
}

async function settle(j: Journal) {
  for (let i = 0; i < 100 && j.busy(); i++) await new Promise(resolve => setTimeout(resolve, 20));
  assert.equal(j.busy(), false, 'background work should finish');
}

async function saveQuietWord(j: Journal) {
  await settle(j); // Avoid preparing other material before intake finishes.
  await j.act({ id: randomUUID(), type: 'capture', text: quietForm, context: encounter });
  await settle(j);
  const piece = j.reconcileAndGet().saved.find(item => item.title === quietForm);
  assert.ok(piece?.word?.meaning, 'the intake kept a word with its meaning');
  const reply = j.reconcileAndGet().tutor.at(-1)!;
  assert.equal(j.confirmDisplay([{ kind: 'tutor', id: reply.id! }]), 1);
  return { pieceId: piece.id, form: quietForm };
}

async function dailyMix(j: Journal) {
  await j.curate();
  await j.act({ id: randomUUID(), type: 'practice', mode: 'Daily mix' });
  await settle(j);
  return j.reconcileAndGet().practice.card;
}

async function freshDailyMix(j: Journal) {
  const past = await j.act({ id: randomUUID(), type: 'practice', mode: 'Past mistakes' });
  assert.equal(past.practice.card, null, 'reminders never appear in Past mistakes');
  return dailyMix(j);
}

test('a generated reply allows no reminder until its first confirmed display', async t => {
  const { j, record } = setup(t);
  await settle(j);
  await j.act({ id: randomUUID(), type: 'capture', text: quietForm, context: encounter });
  await settle(j);
  const reply = j.reconcileAndGet().tutor.at(-1)!;
  assert.ok(reply.id && reply.text.includes(quietForm));
  assert.equal(await dailyMix(j), null, 'the unseen explanation is not teaching');
  assert.equal(j.reconcileAndGet().practice.done, true);

  const receipt = { kind: 'tutor' as const, id: reply.id };
  assert.equal(j.confirmDisplay([receipt]), 1);
  assert.equal(j.confirmDisplay([receipt]), 0, 'a second display does not create new evidence');
  const card = await freshDailyMix(j);
  assert.equal(card?.reminder?.form, quietForm);
  const evidence = record.prepare(`SELECT t.excerpt FROM curation_servings s
    JOIN curation_decisions d ON d.id=s.decision
    JOIN opportunity_teaching o ON o.revision=d.revision AND o.teaching_id=d.body_json->>'$.taughtAt'
    JOIN teaching_events t ON t.id=o.teaching_id WHERE s.card=?`).get(card.id);
  assert.equal(evidence?.excerpt, reply.text, 'the served decision cites that exact explanation');
});

for (const [response, eligibleAt] of [
  [good, '2026-11-03T05:00:00Z'],
  [known, '2026-11-21T05:00:00Z'],
]) {
  test(`${response} records a neutral response and sets a local-day cooldown`, async t => {
    // This instant is October 31 in New York, the night before the clocks change.
    t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-11-01T03:30:00Z') });
    const { j, record, calls } = setup(t);
    await j.act({ id: randomUUID(), type: 'timeZone', timeZone: 'America/New_York' });
    const reminder = await saveQuietWord(j);
    assert.deepEqual(j.priority(), [], 'looking up the quiet word did not admit it for recall');
    const before = j.reconcileAndGet();
    const callsBefore = calls.length;

    await j.curate();
    assert.deepEqual(calls.slice(callsBefore), ['reminder'], 'background preparation writes the card');
    const card = (await j.act({ id: randomUUID(), type: 'practice', mode: 'Daily mix' })).practice.card;
    assert.ok(card?.kind === 'reminder');
    assert.notEqual(card.prompt, quietForm);
    assert.deepEqual(card.reminder, { ...reminder, meaning: 'Imagine training for years to slay dragons. With no dragons to fight, that skill is 屠龙之技.' });
    assert.deepEqual(card.answerReading, { form: quietForm, pinyin: 'túlóngzhījì' });
    assert.deepEqual(card.choices, [good, known]);
    assert.equal(cardSeconds(card), 15);
    await assert.rejects(j.act({ id: randomUUID(), type: 'reveal', cardId: card.id }), /reminder response/);
    await assert.rejects(j.act({ id: randomUUID(), type: 'answer', cardId: card.id, answer: quietForm }), /reminder response/);
    const answer = { id: randomUUID(), type: 'answer' as const, cardId: card.id, answer: response };
    const answered = await j.act(answer);
    assert.deepEqual(calls.slice(callsBefore), ['reminder'], 'serving and answering use the prepared card');
    assert.ok(answered.practice.result, 'the choice reaches the normal result state');
    assert.equal(answered.practice.result.correct ?? null, null, 'neither response has a grade');
    assert.equal(answered.attempts.at(-1)?.id, answer.id, 'the response can be flagged through its attempt');
    assert.equal(answered.attempts.at(-1)?.answer, response);
    assert.equal(answered.practice.canReviewMisses, false);
    const replayed = await j.act(answer);
    assert.equal(replayed.attempts.length, before.attempts.length + 1);
    await j.act({ id: randomUUID(), type: 'next', cardId: card.id });
    await settle(j);

    const responses = events(record).filter(e => e.kind === 'reminder');
    assert.equal(responses.length, 1, 'replaying the answer appends nothing');
    const [event] = responses;
    assert.ok(event);
    assert.equal(event.id, answer.id);
    assert.equal(event.text, response);
    assert.equal(event.context.pieceId, reminder.pieceId);
    assert.deepEqual(event.targets, []);
    assert.ok(!judgments(record).some(entry => entry.eventId === answer.id));
    assert.deepEqual(j.priority(), []);
    assert.deepEqual(j.reconcileAndGet().tutor, before.tutor, 'a reminder starts no tutor follow-up');
    assert.equal(j.reconcileAndGet().notice, before.notice);
    assert.equal(event.context.form, quietForm);
    assert.equal(event.context.headline, card.prompt);
    assert.notEqual(j.reconcileAndGet().practice.card?.kind, 'reminder', 'the session does not repeat its only reminder');

    t.mock.timers.setTime(Date.parse(eligibleAt) - 60_000);
    assert.notEqual((await freshDailyMix(j))?.kind, 'reminder', 'still cooling down a minute before local midnight');
    t.mock.timers.setTime(Date.parse(eligibleAt));
    const returned = await freshDailyMix(j);
    assert.equal(returned?.kind, 'reminder', 'the same saved word returns on its eligible local day');
    assert.equal(returned?.reminder?.pieceId, reminder.pieceId);
  });
}

test('a rejected incomplete card goes back to the writer with its original wording and reason', async t => {
  const requests: TurnContext[] = [];
  const previousAttempt = { headline: '', body: 'A skill you can never use.' };
  const { j } = setup(t, ctx => {
    if (ctx.trigger !== 'reminder') return demoTutor(ctx);
    requests.push(ctx);
    return requests.length === 1 ? { reminder: previousAttempt } : demoTutor(ctx);
  });
  await saveQuietWord(j);
  await j.curate();
  assert.equal(requests.length, 2);
  assert.deepEqual(requests[1].preparationRetry?.rejectedDraft, { reminder: previousAttempt });
  assert.match(requests[1].preparationRetry!.reason, /headline and a body/);
});

test('a flagged reminder response has no effect on when its piece can return', async t => {
  let drafts = 0;
  const { j, record } = setup(t, ctx => ctx.trigger === 'reminder'
    ? { reminder: { headline: 'A useless skill ' + ++drafts, body: '屠龙之技 describes a skill with no practical use.' } }
    : demoTutor(ctx));
  const piece = await saveQuietWord(j);
  const card = await dailyMix(j);
  assert.ok(card?.kind === 'reminder');
  assert.equal(card.reminder?.pieceId, piece.pieceId);
  const attemptId = randomUUID();
  await j.act({ id: attemptId, type: 'answer', cardId: card.id, answer: known });
  const flagId = randomUUID();
  const flagged = await j.act({ id: flagId, type: 'flagExercise', attemptId });
  assert.ok(flagged.attempts.find(attempt => attempt.id === attemptId)?.flagged);
  assert.equal(eventById(record, flagId)?.ref, attemptId);
  assert.equal(eventById(record, attemptId)?.kind, 'reminder', 'flagging preserves the response in the record');
  await j.curate();
  assert.ok(drafts > 1, 'another headline was prepared for the same word');
  await j.act({ id: randomUUID(), type: 'next', cardId: card.id });
  await settle(j);
  assert.notEqual(j.reconcileAndGet().practice.card?.kind, 'reminder', 'flagging does not repeat the card in the same session');
  assert.equal((await freshDailyMix(j))?.reminder?.pieceId, piece.pieceId);
  assert.deepEqual(j.priority(), []);
});

test('skipping a tracked word today excludes an already written reminder with a different headline', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-10T18:00:00Z') });
  const { j, record } = setup(t);
  await saveQuietWord(j);
  await j.curate();
  const prepared = record.prepare("SELECT card FROM curation_preparations WHERE status='ready'").get()!;
  const card = JSON.parse(String(prepared.card));
  assert.notEqual(card.prompt, quietForm);
  assert.equal(card.reminder.form, quietForm);
  appendEvent(record, { id: randomUUID(), at: new Date().toISOString(), kind: 'skip',
    surface: 'practice', text: '', targets: [quietForm] });
  assert.equal((await j.act({ id: randomUUID(), type: 'practice', mode: 'Daily mix' })).practice.card, null);
  await settle(j);
  assert.equal(record.prepare("SELECT card->>'id' id FROM curation_preparations WHERE status='ready'").get()?.id, card.id);
  t.mock.timers.tick(86_400_000);
  assert.equal((await dailyMix(j))?.id, card.id);
});

test('a reminder cannot block a lesson earned by a later encounter', async t => {
  let admit = false;
  const { j } = setup(t, ctx => ctx.trigger === 'admit'
    ? { admission: { decisions: [{ form: quietForm, admit, reason: 'Reviewed this encounter.' }] } }
    : demoTutor(ctx));
  await saveQuietWord(j);
  const card = await dailyMix(j);
  assert.ok(card?.kind === 'reminder');
  await j.act({ id: randomUUID(), type: 'answer', cardId: card.id, answer: known });
  await j.act({ id: randomUUID(), type: 'next', cardId: card.id });
  await settle(j);
  admit = true;
  await j.act({ id: randomUUID(), type: 'addWord', text: quietForm, context: '我们又聊到了屠龙之技。' });
  await settle(j);
  const lesson = await freshDailyMix(j);
  assert.equal(lesson?.kind, 'lesson');
  assert.equal(lesson?.prompt, quietForm);
});

test('a saved margin passage informs the writer without appearing between headline and body', async t => {
  const { j } = setup(t, ctx => {
    if (ctx.trigger === 'reminder') {
      assert.ok(ctx.reminder?.encounter?.includes(block.text));
      assert.equal(ctx.reminder?.teaching, '旧报刊亭 means an old newspaper kiosk.');
      return { reminder: { headline: 'An old newsstand', body: '那家旧报刊亭还在卖报纸。 The old kiosk still sells newspapers.' } };
    }
    if (ctx.trigger === 'ask') return { reply: '旧报刊亭 means an old newspaper kiosk.', action: {
      kind: 'stash', title: '旧报刊亭', detail: 'An old newspaper kiosk.',
    } };
    if (ctx.trigger === 'practice') return { reply: '', action: null };
    return demoTutor(ctx);
  });
  const doc = j.reconcileAndGet().reading.documents.find(d => d.id === 'riverside-kiosk')!;
  const block = j.readingParagraphs(doc.id)![0];
  const quote = '旧报刊亭';
  const start = block.text.indexOf(quote);
  const annotation = randomUUID();
  await j.act({ id: annotation, type: 'annotationPost', message: 'Save 旧报刊亭', askTutor: true,
    anchor: { surface: 'read', ownerId: doc.id, startId: block.id, endId: block.id,
      startOffset: start, endOffset: start + quote.length, quote } });
  await settle(j);
  assert.equal(j.confirmDisplay([{ kind: 'annotation', id: annotation, index: 1 }]), 1);
  const card = await dailyMix(j);
  assert.equal(card?.prompt, 'An old newsstand');
  assert.equal(card.reminder?.form, quote);
  assert.equal(card.reminder.context, undefined);
  assert.match(card.reminder.meaning, /still sells newspapers/);
});

test('a due recall comes first and the newly taught word’s read check preserves its schedule', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-11-24T12:00:00Z') });
  const form = '值得';
  const { j, record } = setup(t, ctx => {
    if (ctx.trigger !== 'practice') return demoTutor(ctx);
    if (ctx.practiceWord?.title !== form) return { reply: '', action: null };
    return { reply: '', action: { kind: 'practice', title: 'Recall', detail: 'Review this expression.', exercise: {
      kind: 'recall', prompt: 'Be worth doing.', answer: form, choices: [], accepted: [], explanation: 'Use 值得.',
    } } };
  });
  await j.act({ id: randomUUID(), type: 'timeZone', timeZone: 'UTC' });
  await j.act({ id: randomUUID(), type: 'addWord', text: form });
  await settle(j);
  assert.equal(j.priority().find(row => row.target.form === form)?.purpose, 'teach');

  // A previous lesson and same-day recall leave a scheduled recall for tomorrow.
  const lessonAt = '2026-11-24T12:10:00.000Z';
  const recallAt = '2026-11-24T12:15:00.000Z';
  const earlierRecallId = randomUUID();
  appendEvent(record, { id: randomUUID(), at: lessonAt, kind: 'lesson', surface: 'practice', text: '', targets: [form],
    context: { graduation: { policy: 'B', version: GRADUATION_VERSION } } });
  appendEvent(record, { id: earlierRecallId, at: recallAt, kind: 'answer', surface: 'practice', text: form,
    targets: [form], context: { kind: 'recall', stage: 'first' } });
  addJudgment(record, { id: randomUUID(), at: recallAt, eventId: earlierRecallId, source: 'rule:recall-v1',
    body: { correct: true, targets: [form] } });

  t.mock.timers.setTime(Date.parse('2026-11-25T12:00:00Z'));
  assert.equal(j.priority()[0]?.stage, 'scheduled');
  const recall = await dailyMix(j);
  assert.ok(recall?.kind === 'recall');
  assert.equal(recall.purpose, 'settle');
  const answered = await j.act({ id: randomUUID(), type: 'answer', cardId: recall.id, answer: form });
  assert.equal(answered.practice.result?.correct, true);
  await j.act({ id: randomUUID(), type: 'next', cardId: recall.id });
  await settle(j);

  const nextDue = new Date('2026-11-28T12:00:00Z');
  const priority = j.priority(nextDue);
  assert.equal(priority.find(row => row.target.form === form)?.life?.clean, 1);
  assert.equal(j.priority().find(row => row.target.form === form), undefined);
  const read = await freshDailyMix(j);
  assert.ok(read?.kind === 'read');
  assert.equal(read.readCheck?.form, form);
  assert.equal(read.readCheck.context, undefined, 'the lesson has no recorded encounter sentence');
  await j.act({ id: randomUUID(), type: 'reveal', cardId: read.id });
  await j.act({ id: randomUUID(), type: 'answer', cardId: read.id, answer: "Didn't know" });
  await settle(j);
  assert.equal(j.reconcileAndGet().practice.canReviewMisses, false);
  assert.equal(j.priority().find(row => row.target.form === form), undefined);
  assert.deepEqual(j.priority(nextDue), priority, 'recognition changes neither priority nor lifecycle when the recall is due');
  // A later session can offer a missed word, but a known word also rests from reminders.
  const again = await freshDailyMix(j);
  assert.ok(again?.kind === 'read');
  await j.act({ id: randomUUID(), type: 'reveal', cardId: again.id });
  await j.act({ id: randomUUID(), type: 'answer', cardId: again.id, answer: 'Knew it' });
  const reminder = await freshDailyMix(j);
  assert.notEqual(reminder?.reminder?.form, form);
  assert.notEqual(reminder?.readCheck?.form, form);
  assert.deepEqual(j.priority(nextDue), priority);
});
