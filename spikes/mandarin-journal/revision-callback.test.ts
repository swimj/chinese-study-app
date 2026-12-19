import assert from 'node:assert/strict';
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

const original = '我可不可以先用英文说吗？';
const flawed = '我可不可以明天再交吗？';
const context: TurnContext = {
  trigger: 'answer', surface: 'practice', source: JSON.stringify({ kind: 'open', prompt: 'Ask permission to explain in English.' }),
  message: original, tutorHistory: [], chatHistory: [], saved: [], callbackAvailable: true,
};

test('only fresh, short revisions with evidence of the feedback point can accompany open feedback', () => {
  const response = demoTutor(context);
  const { followUp: request, reply } = validateTurn('feedback', response, context);
  assert.ok(request?.kind === 'revision');
  const writer: TurnContext = { ...context, trigger: 'followUp', followUp: { request, reply, contrast: false } };
  const result = demoTutor(writer);
  const exercise = result.exercise;
  assert.ok(exercise && 'kind' in exercise);
  assert.equal(exercise.sentence, flawed);
  assert.deepEqual(validateTurn('followUp', result, writer), { ...exercise, point: request.point });
  assert.equal(validateTurn('feedback', { ...response, followUp: { ...request, point: 'A different point.' } }, context).followUp, null);
  for (const change of [
    { sentence: original }, { sentence: '其实' + original }, { sentence: '我可不可以明天再交？' },
    { sentence: flawed.repeat(2) }, { sentence: '我'.repeat(80) + flawed },
    { issueParts: [] }, { issueParts: ['吗', '可不可以'] },
    { issueParts: ['明天'] }, { fixes: [] }, { fixes: [flawed] }, { fixes: ['我可不可以后天再交吗？'] },
    { fixes: ['今天下雨。'] }, { fixes: ['Can I hand it in tomorrow?'] }, { instruction: 'One line.\nAnother line.' },
  ]) assert.throws(() => validateTurn('followUp', { exercise: { ...exercise, ...change } }, writer));
  assert.equal(validateTurn('feedback', response, { ...context, callbackAvailable: false }).followUp, null);
  assert.throws(() => validateTurn('followUp', result, { ...writer, previousPrompts: ['Make this natural: 我可不可以明天再交吗?  '] }));
  assert.throws(() => validateTurn('followUp', result, { ...writer,
    followUp: { request, reply: reply + ' For instance, ' + exercise.fixes[0], contrast: false } }));
  const miss: TurnContext = { ...context, trigger: 'miss', source: JSON.stringify({ kind: 'recall' }) };
  assert.equal(validateTurn('feedback', { ...response, landed: null }, miss).followUp, null);
  const clean = { ...context, message: '我能先用英语讲一遍吗？' };
  assert.equal(validateTurn('feedback', demoTutor(clean), clean).followUp, null);
});

test('a revision verdict identifies the submitted answer, needs feedback on a miss, and cannot credit a copy', () => {
  const ctx: TurnContext = { ...context, trigger: 'miss', message: '我明天再交行不行？',
    source: JSON.stringify({ kind: 'revision', prompt: flawed }) };
  const credit = { valid_alternative: { answer: ctx.message, reason: 'This asks permission naturally.' } };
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
  for (const topic of ['asking permission', '责任分配', '毫无关系']) {
    await journal.act({ type: 'tutor', id: 'queue-' + topic, message: 'Queue practice for ' + topic, surface: 'home', source: 'Can I ask a question?' });
  }
  const opener = (await journal.act({ type: 'practice', id: 'start', mode: 'Daily mix' })).practice.card;
  assert.equal(opener?.kind, 'open');
  const first = await journal.act({ type: 'answer', id: 'original', cardId: opener.id, answer: original });
  assert.equal(first.practice.result?.landed, true);
  assert.match(first.practice.result.feedback, /可不可以.*吗.*redundant/);
  assert.deepEqual(first.practice.skipItems, []);
  for (let n = 0; journal.busy() && n < 100; n++) await new Promise(resolve => setTimeout(resolve, 10));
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

for (const scenario of ['no request', 'writer failed', 'wrap and resume', 'during gap'] as const) {
  test('writing feedback can stand alone: ' + scenario, { timeout: 5000 }, async t => {
    const dir = mkdtempSync(join(tmpdir(), 'journal-writing-'));
    const path = join(dir, 'fixture.sqlite');
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    let start!: (ctx: TurnContext) => void;
    const started = new Promise<TurnContext>(resolve => { start = resolve; });
    const calls: string[] = [];
    const journal = openJournal(path, { mode: 'demo', friend: async ctx => demoFriend(ctx), tutor: async ctx => {
      if (ctx.trigger === 'answer' || ctx.trigger === 'followUp') calls.push(ctx.trigger);
      if (ctx.trigger === 'followUp') {
        start(ctx);
        await gate;
        if (scenario === 'writer failed') throw new Error('No exercise available');
      }
      return demoTutor(ctx);
    } });
    const db = new DatabaseSync(path, { readOnly: true });
    t.after(() => { release(); journal.close(); db.close(); rmSync(dir, { recursive: true, force: true }); });
    for (const topic of ['asking permission', '责任分配', '毫无关系'])
      await journal.act({ type: 'tutor', id: topic, message: 'Queue practice for ' + topic, surface: 'home', source: '' });
    const { card, session } = (await journal.act({ type: 'practice', id: 'start', mode: 'Daily mix' })).practice;
    const answer = scenario === 'no request' ? '我能先用英语讲一遍吗？' : original;
    const first = await journal.actPractice({ type: 'answer', id: 'original', cardId: card!.id, answer });
    assert.equal(first.practice.result?.landed, true);
    assert.equal(!!first.practice.followUpPending, scenario !== 'no request');
    if (scenario !== 'no request') {
      const writer = await started;
      assert.equal(writer.message, answer);
      assert.equal(writer.followUp?.reply, first.practice.result.feedback);
      assert.equal(JSON.parse(writer.source).prompt, card!.prompt);
      assert.ok(writer.previousPrompts?.includes(card!.prompt));
    }
    if (scenario === 'wrap and resume') {
      const end = await journal.act({ type: 'wrapPractice', id: 'end', sessionId: session!.id });
      assert.ok(end.practice.session?.ended);
      await journal.act({ type: 'practice', id: 'resume', mode: 'Daily mix' });
    } else await journal.actPractice({ type: 'next', id: 'next', cardId: card!.id });
    const shown = journal.get().practice.card!;
    assert.equal(shown.kind, 'recall');
    release();
    for (let n = 0; journal.busy() && n < 100; n++) await new Promise(resolve => setTimeout(resolve, 10));
    assert.equal(journal.busy(), false);
    assert.deepEqual(calls, scenario === 'no request' ? ['answer'] : ['answer', 'followUp']);
    assert.deepEqual(journal.getAttempt('original')?.attempt.result, first.practice.result);
    assert.equal(journal.get().practice.card?.id, shown.id);
    const reserved = events(db).filter(e => e.kind === 'callback' && e.ref === 'original');
    assert.deepEqual(reserved.map(e => e.context.prompt), scenario === 'during gap' ? [flawed] : []);
  });
}
