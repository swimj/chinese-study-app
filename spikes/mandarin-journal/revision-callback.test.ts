import './test/enable-open-writing.ts';
import assert from 'node:assert/strict';
import { checkWriting } from './test/card-writing.ts';
import { promptVersions } from './situations/index.ts';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test, { type TestContext } from 'node:test';
import { answerEvidenceReport } from './answer-evidence-report.ts';
import { openJournal } from './journal.ts';
import { demoFriend, demoTutor } from './practice.ts';
import { eventById, events, judgments } from './record.ts';
import { validateTurn } from './situations/index.ts';
import type { TurnContext } from './tutor.ts';
import { scriptedQueued, seedQueued } from './test/queued.ts';

const original = '我可不可以先用英文说吗？';
const flawed = '我可不可以明天再交吗？';
const context: TurnContext = {
  trigger: 'answer', surface: 'practice', source: JSON.stringify({ kind: 'open', prompt: 'Ask permission to explain in English.' }),
  message: original, tutorHistory: [], chatHistory: [], saved: [], callbackAvailable: true,
};

test('only fresh, short revisions with evidence of the feedback point can accompany open feedback', () => {
  const response = demoTutor(context);
  const callback = validateTurn('feedback', response, context).callback;
  assert.ok(callback && 'kind' in callback && callback.kind === 'revision');
  assert.equal(callback.sentence, flawed);
  const standalone = validateTurn('feedback', { ...response, callback: null }, context);
  for (const change of [
    { sentence: original }, { sentence: '其实' + original }, { sentence: '我可不可以明天再交？' },
    { sentence: flawed.repeat(2) }, { sentence: '我'.repeat(80) + flawed },
    { point: 'A different point.' }, { issueParts: [] }, { issueParts: ['吗', '可不可以'] },
    { issueParts: ['明天'] }, { fixes: [] }, { fixes: [flawed] }, { fixes: ['我可不可以后天再交吗？'] },
    { fixes: ['今天下雨。'] }, { fixes: ['Can I hand it in tomorrow?'] }, { instruction: 'One line.\nAnother line.' },
  ]) assert.deepEqual(validateTurn('feedback', { ...response, callback: { ...callback, ...change } }, context), standalone);
  for (const ctx of [{ ...context, callbackAvailable: false },
    { ...context, previousPrompts: ['Make this natural: 我可不可以明天再交吗?  '] }])
    assert.deepEqual(validateTurn('feedback', response, ctx), standalone);
  assert.equal(validateTurn('feedback', { ...response, reply: response.reply + ' For instance, ' + callback.fixes[0] }, context).callback, null);
  const miss: TurnContext = { ...context, trigger: 'miss', source: JSON.stringify({ kind: 'recall' }) };
  assert.equal(validateTurn('feedback', { ...response, landed: null }, miss).callback, null);
  const clean = { ...context, message: '我能先用英语讲一遍吗？' };
  assert.equal(validateTurn('feedback', demoTutor(clean), clean).callback, null);
});

test('a revision verdict identifies the submitted answer, needs feedback on a miss, and cannot credit a copy', () => {
  const ctx: TurnContext = { ...context, trigger: 'miss', message: '我明天再交行不行？',
    source: JSON.stringify({ kind: 'revision', prompt: flawed }) };
  const credit = { valid_alternative: { untested: [], answer: ctx.message, reason: 'This asks permission naturally.' } };
  assert.equal(validateTurn('feedback', credit, ctx).valid_alternative?.answer, ctx.message);
  assert.throws(() => validateTurn('feedback', credit, { ...ctx, message: '不行' }), /did not echo/);
  assert.throws(() => validateTurn('feedback', { valid_alternative: { ...credit.valid_alternative, answer: flawed } },
    { ...ctx, message: flawed }), /unchanged revision/);
  assert.throws(() => validateTurn('feedback', { reply: '   ' }, ctx), /needs feedback/);
});

async function startFixture(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'journal-revision-'));
  const path = join(dir, 'fixture.sqlite');
  const feedbackCalls: TurnContext[] = [];
  const backend = { mode: 'demo' as const, friend: async (ctx: TurnContext) => demoFriend(ctx),
    tutor: async (ctx: TurnContext) => {
      if (ctx.trigger === 'miss') feedbackCalls.push(ctx);
      return demoTutor(ctx);
    } };
  const journal = openJournal(path, backend);
  const db = new DatabaseSync(path, { readOnly: true });
  t.after(() => { journal.close(); db.close(); rmSync(dir, { recursive: true, force: true }); });
  seedQueued(path, ['asking permission', '责任分配', '毫无关系'].map(topic => scriptedQueued(topic, 'Can I ask a question?')));
  const opener = (await journal.act({ type: 'practice', id: 'start', mode: 'Daily mix' })).practice.card;
  assert.equal(opener?.kind, 'open');
  const first = await journal.act({ type: 'answer', id: 'original', cardId: opener.id, answer: original });
  assert.equal(first.practice.result?.landed, true);
  assert.match(first.practice.result.feedback, /可不可以.*吗.*redundant/);
  assert.deepEqual(first.practice.skipItems, []);
  return { journal, db, opener, path, feedbackCalls };
}

for (const [submission, correct, gradeSource] of [
  ['我可不可以明天再交？', true, 'rule'], ['我可以明天再交吗？', true, 'rule'],
  ['我明天再交行不行？', true, 'tutor'], ['我可以明天再交吗?', true, 'tutor'], [flawed, false, 'tutor'],
] as const) {
  test('a spaced revision grades ' + submission + ' by ' + gradeSource, async t => {
    const { journal, db, opener, path, feedbackCalls } = await startFixture(t);
    const originalEvent = eventById(db, 'original');
    const [reservation] = events(db).filter(e => e.kind === 'callback');
    assert.equal(reservation.ref, 'original');
    assert.deepEqual(reservation.targets, []);
    const next = (cardId: string) => journal.act({ type: 'next', id: 'next-' + cardId, cardId });
    let state = await next(opener.id);
    for (const answer of ['责任分配', '毫无关系']) {
      const spacer = state.practice.card;
      assert.equal(spacer?.kind, 'recall');
      const result = await journal.act({ type: 'answer', id: answer, cardId: spacer.id, answer });
      assert.equal(result.practice.result?.correct, true);
      state = await next(spacer.id);
    }
    const card = state.practice.card;
    assert.equal(card?.kind, 'revision');
    assert.equal(card.id, reservation.context.cardId);
    const written = checkWriting(path, card.id, promptVersions.feedback);
    assert.equal(card.prompt, flawed);
    assert.equal(card.instruction, 'Make the request sound natural.');
    assert.deepEqual(state.practice.removalForms, []);
    assert.deepEqual(state.practice.skipItems, []);
    const action = { type: 'answer', id: 'revision', cardId: card.id, answer: submission } as const;
    const graded = await journal.act(action);
    assert.equal(graded.practice.result?.correct, correct);
    assert.equal(graded.attempts.at(-1)?.card.source, 'Can I ask a question?');
    assert.deepEqual((await journal.act(action)).practice.result, graded.practice.result);
    assert.equal(feedbackCalls.length, gradeSource === 'rule' ? 0 : 1);
    if (gradeSource === 'tutor') {
      const [call] = feedbackCalls;
      assert.equal(call.message, submission);
      assert.equal(call.callbackAvailable, false);
      assert.equal(call.retryTarget, undefined);
      assert.match(JSON.parse(call.source).explanation, /可不可以.*吗/);
      if (!correct) assert.match(graded.practice.result.feedback, /可不可以.*吗.*redundant/);
    }
    const event = eventById(db, 'revision');
    assert.equal(event?.context.correct, correct);
    assert.equal(event.context.gradeSource, gradeSource);
    assert.equal(event.context.followUpTo, opener.id);
    checkWriting(path, 'revision', promptVersions.feedback, written);
    assert.doesNotMatch(JSON.stringify(feedbackCalls), /writerVersion|writtenAt/);
    assert.equal(event.context.sourceAnswerId, 'original');
    assert.deepEqual(event.targets, []);
    assert.deepEqual(eventById(db, 'original'), originalEvent);
    assert.equal(events(db).filter(e => e.kind === 'callback').length, 1);
    assert.ok(judgments(db).filter(row => row.eventId === 'revision').every(row => ['rule', 'tutor'].includes(row.source)));
    assert.doesNotMatch(answerEvidenceReport(path), /我可不可以明天再交/);
    assert.equal(graded.practice.canReviewMisses, false);
    assert.deepEqual(graded.practice.skipItems, []);
    const later = await journal.act({ type: 'practice', id: 'past', mode: 'Past mistakes' });
    assert.equal(later.practice.card, null);
  });
}

test('replacing the session during the gap leaves the revision behind', async t => {
  const { journal, db, opener } = await startFixture(t);
  await journal.act({ type: 'next', id: 'gap', cardId: opener.id });
  await journal.act({ type: 'practice', id: 'replace', mode: 'Past mistakes' });
  await journal.act({ type: 'practice', id: 'restart', mode: 'Daily mix' });
  const [reservation] = events(db).filter(e => e.kind === 'callback');
  const row = db.prepare('SELECT practice, pending FROM practice_state').get()!;
  const practice = JSON.parse(String(row.practice));
  assert.notEqual(practice.session.id, reservation.context.sessionId);
  assert.ok(!JSON.stringify([JSON.parse(String(row.pending)), practice.cards]).includes(String(reservation.context.cardId)));
});

test('Skip exercise closes a targetless revision during wrap without grading it', async t => {
  const { journal, db } = await startFixture(t);
  const wrap = await journal.actPractice({ id: 'wrap', type: 'wrapPractice', sessionId: journal.get().practice.session!.id });
  assert.equal(wrap.practice.card?.kind, 'revision');
  const result = await journal.actPractice({ id: 'skip', type: 'skipExercise', cardId: wrap.practice.card.id });
  assert.equal(result.practice.session?.ended, true);
  assert.deepEqual(result.attempts.map(a => a.id), ['original']);
  assert.deepEqual(eventById(db, 'skip')?.targets, []);
  assert.equal(eventById(db, 'skip')?.context.kind, 'revision');
});
