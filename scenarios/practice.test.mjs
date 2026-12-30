import assert from 'node:assert/strict';
import test from 'node:test';
import { savedDetails } from './setup/history.mjs';
import { journal, eventually } from './setup/journal.mjs';
import { encounter, first, focus, lesson, review, word } from './setup/lesson.mjs';

const mix = { type: 'practice', mode: 'Daily mix' };
const answer = (card, text) => ({ type: 'answer', id: crypto.randomUUID(), cardId: card.id,
  shownAt: card.shownAt, answer: text, translationOpened: false });

async function learn(app) {
  const capture = { type: 'capture', id: crypto.randomUUID(), captureKind: 'word', text: word.title, context: encounter };
  const receipt = await app.act(capture);
  assert.equal(receipt.captureResult.kind, 'word');
  const ready = await eventually('word explanation on Home', async () => {
    const state = await app.state();
    return state.wordIntakes.find(item => item.id === capture.id)?.status === 'ready' && state;
  });
  const pieces = await savedDetails(app, ready);
  assert.equal(pieces.length, 1);
  const [piece] = pieces;
  assert.equal(piece.title, word.title);
  assert.equal(piece.context, encounter);
  assert.equal(piece.meaning, word.meaning);
  assert.equal(piece.pinyin, word.pinyin);
  assert.ok(ready.tutor.some(turn => turn.role === 'assistant' && turn.text.includes('attention wandered')));
  assert.equal(app.calls('wordDecision')[0].input.wordIntake.context, encounter);
  const { input } = app.calls('admission')[0];
  assert.equal(input.explicit, true);
  assert.equal(input.context, encounter);
  assert.equal(input.forms[0].gloss, word.meaning);

  // Returning to the app starts a supply check. Wait for publication before
  // opening Practice, as a learner would after leaving for a while.
  await app.restart();
  await app.prepared();
  const { practice } = await app.act(mix);
  const { card, session } = practice;
  assert.equal(card.kind, 'lesson');
  assert.equal(card.prompt, word.title);
  assert.ok(card.teaching.flatMap(b => b.parts).some(part => part.text === encounter));
  await app.json('/api/display', [{ kind: 'card', session: session.id, id: card.id }], 204);
  const { practice: recall } = await app.act({ type: 'next', cardId: card.id });
  assert.equal(recall.card.kind, 'recall');
  assert.equal(recall.card.prompt, first.prompt);
  assert.equal(recall.card.hint, first.hint);
  assert.equal(recall.result, null);
  return { card: recall.card, session, piece };
}

test('a saved word returns for first recall, then a fresh review on the next local date', async t => {
  // Learn just before 04:00 in New York. The waking day changes well
  // before the first scheduled review is due at the next local midnight.
  const reply = '分心 is what can happen when you look at your phone during class.';
  const app = await journal(t, { ...lesson(), tutor: { reply, action: null } }, '2026-02-10T08:58:00Z');
  await app.act({ type: 'timeZone', timeZone: 'America/New_York' });
  const { card, session, piece } = await learn(app);
  const comparison = app.calls('practice_curation').find(c => c.input.candidates.some(x => x.label === word.title));
  assert.ok(JSON.stringify(comparison.input.evidence).includes(encounter));
  const teacher = app.calls('beats')[0].input;
  assert.equal(teacher.target.form, word.title);
  assert.equal(teacher.target.encounter, encounter);
  assert.equal(teacher.focus, focus);
  const writer = app.calls('exercise')[0].input;
  assert.equal(writer.target.form, word.title);
  assert.equal(writer.encounter, encounter);
  assert.ok(writer.taughtWith.includes(encounter));

  await app.restart();
  const resume = await app.practice();
  assert.equal(resume.practice.session.id, session.id);
  assert.equal(resume.practice.card.id, card.id);
  assert.equal(resume.practice.card.shownAt, card.shownAt);
  await app.json('/api/practice?revision=' + resume.revision, undefined, 304);
  const submission = answer(card, word.title);
  const graded = await app.act(submission);
  assert.equal(graded.practice.result.correct, true);
  const updated = await app.json('/api/practice?revision=' + resume.revision);
  assert.equal(updated.practice.result.correct, true);
  const end = await app.act({ type: 'wrapPractice', sessionId: session.id });
  assert.equal(end.practice.session.ended, true);
  assert.equal(end.practice.session.exercises, 1);

  await app.at('2026-02-11T04:58:00Z'); // Already tomorrow in UTC.
  await app.restart();
  assert.equal((await app.state()).practice.session, null);
  const early = await app.act(mix);
  assert.equal(early.practice.card, null);
  await eventually('empty mix before midnight', async () => (await app.practice()).practice.session.availability === 'empty');
  assert.equal(app.calls('refresh').length, 0);
  assert.equal(app.calls('practice_curation').length, 1, 'no second comparison after the only word was practised');

  await app.at('2026-02-11T05:01:00Z');
  await app.restart();
  await app.prepared(true);
  const { target } = app.calls('refresh')[0].input;
  assert.equal(target.form, word.title);
  assert.ok(target.encounter.includes(encounter));
  assert.ok(target.previousPrompts.includes(first.prompt));
  const nextDay = await app.act(mix);
  assert.equal(nextDay.practice.card.kind, 'refresh');
  assert.ok(nextDay.practice.card.prompt.includes(word.title));
  const refreshed = await app.act({ type: 'refreshChoice', cardId: nextDay.practice.card.id, choice: 'remembered' });
  const fresh = refreshed.practice.card;
  assert.equal(fresh.prompt, review.prompt);
  assert.equal(fresh.hint, review.hint);

  // A retry after losing yesterday's reply must leave today's card alone.
  await app.act(submission);
  await app.act(answer(card, '无关'), 409);
  const { attempt } = await app.json('/api/practice/attempt?attemptId=' + submission.id);
  assert.equal(attempt.answer, word.title);
  assert.equal(attempt.card.prompt, first.prompt);
  assert.equal(attempt.result.correct, true);
  const ask = await app.act({ type: 'tutor', surface: 'practice', message: 'Why did this answer work?',
    source: [attempt.card.prompt, attempt.answer].join('\n'), referenceId: attempt.id,
    expectedLastTurnId: (await app.state()).tutor.at(-1).id });
  assert.equal(ask.tutor.at(-1).reference.id, attempt.id);
  assert.equal(ask.tutor.at(-1).text, reply);
  const earlier = JSON.parse(app.calls('tutor')[0].input.source);
  assert.equal(earlier.exercise.prompt, first.prompt);
  assert.equal(earlier.exercise.hint, first.hint);
  assert.equal(earlier.learnerAnswer, attempt.answer);
  const current = await app.state();
  assert.equal(current.practice.card.id, fresh.id);
  assert.equal(current.practice.result, null);
  assert.equal((await app.storedAttempts()).filter(a => a.card.id === card.id).length, 1);
  assert.equal((await savedDetails(app, current)).find(item => item.id === piece.id).context, encounter);
  assert.equal((await app.act(answer(fresh, word.title))).practice.result.correct, true);
});

const missed = { reply: '用分心。放心 means to feel reassured.', callback: null, observation: null, landed: null,
  ambiguous_cue: null, valid_alternative: null, retry: { choice: 'keep', reason: 'The two meanings differ.' } };
const variant = { wordVariant: { sentence: '做饭的时候别分心。', hint: 'lose concentration',
  translation: 'Pay attention while you cook.', pinyin: word.pinyin, accepted: [], explanation: 'Stay focused on cooking.' } };

test('a miss interrupted during grading resumes once and Wrap up keeps the retry', async t => {
  const gate = Promise.withResolvers();
  let interrupted = false;
  const app = await journal(t, { ...lesson(), wordVariant: variant,
    feedback() {
      if (interrupted) return missed;
      interrupted = true;
      return gate.promise;
    },
  });
  const { card, session } = await learn(app);
  const submission = answer(card, '放心');
  const lost = assert.rejects(app.act(submission));
  await eventually('the grader to receive the submission', () => app.calls('feedback').length);
  const gradedCue = input => {
    assert.equal(input.message, submission.answer);
    const cue = JSON.parse(input.source);
    assert.equal(cue.prompt, first.prompt);
    assert.equal(cue.hint, first.hint);
    assert.equal(cue.expected, word.title);
    assert.equal(cue.source, encounter);
    assert.ok(!input.source.includes(first.translation), 'closed translation must stay out of grading');
  };
  gradedCue(app.calls('feedback')[0].input);
  const pending = await app.practice();
  assert.equal(pending.practice.pendingRecall.id, submission.id);
  assert.equal(pending.practice.pendingRecall.answer, submission.answer);
  assert.equal(pending.practice.result, null);
  assert.equal(pending.attempts.length, 0);
  await app.act(answer(card, word.title), 409);
  const aside = { type: 'capture', captureKind: 'phrase', captureIntent: 'keep', text: '请勿打扰' };
  await app.act(aside);
  await app.restart();
  gate.resolve(missed);
  await lost;
  const result = await eventually('recovered feedback', async () => (await app.practice()).practice.result);
  gradedCue(app.calls('feedback').at(-1).input);
  assert.equal(result.correct, false);
  assert.ok(result.feedback.includes(missed.reply));
  const replay = await app.act(submission);
  assert.equal(replay.attempts.length, 1);
  assert.equal(replay.attempts[0].id, submission.id);
  assert.equal(replay.attempts[0].answer, submission.answer);
  const retry = await app.act({ type: 'wrapPractice', sessionId: session.id });

  assert.equal(retry.practice.card.kind, 'recall');
  assert.notEqual(retry.practice.card.id, card.id);
  assert.equal(retry.practice.session.wrappingUp, true);
  const correct = await app.act(answer(retry.practice.card, word.title));
  assert.equal(correct.practice.result.correct, true);
  const state = await app.state();
  assert.deepEqual((await app.storedAttempts()).map(a => a.result.correct), [false, true]);
  assert.equal((await savedDetails(app, state)).filter(s => s.title === aside.text).length, 1);
  assert.equal(correct.practice.result.oneCorrectLeft, true);
  const last = await app.act({ type: 'next', cardId: retry.practice.card.id });
  assert.equal(last.practice.card.kind, 'recall');
  const second = await app.act(answer(last.practice.card, word.title));
  assert.equal(second.practice.result.correct, true);
  const done = await app.act({ type: 'next', cardId: last.practice.card.id });
  assert.equal(done.practice.session.ended, true);
  assert.equal(done.practice.session.exercises, 3);
  const { attempt } = await app.json('/api/practice/attempt?attemptId=' + submission.id);
  assert.equal(attempt.result.correct, false);
  assert.ok(attempt.result.feedback.includes(missed.reply));
});

test('time from two tabs counts once and follows the learner across 4 a.m.', async t => {
  const start = '2026-02-10T08:58:40Z';
  const app = await journal(t, lesson(), start);
  await app.act({ type: 'timeZone', timeZone: 'America/New_York' });
  const { card, session } = await learn(app);
  const report = (from, to) => ({ sessionId: session.id,
    startMs: Date.parse(start) + from * 1000, endMs: Date.parse(start) + to * 1000 });
  const post = interval => app.json('/api/practice/time', interval, 204);
  await app.at('2026-02-10T08:59:05Z');
  await Promise.all([post(report(0, 20)), post(report(10, 25)), post(report(0, 20))]);
  assert.equal((await app.practice()).practice.daily.spentSeconds, 25);
  await app.at('2026-02-10T09:00:15Z');
  const submitted = answer(card, word.title);
  // Of the 95 seconds, 80 belong to yesterday. Losing the unreported
  // 55 seconds before 04:00 would make the session round to one minute.
  const interval = { 'x-practice-interval': JSON.stringify(report(10, 95)) };
  const graded = await app.act(submitted, 200, interval);
  assert.equal(graded.practice.daily.spentSeconds, 15);
  assert.equal(graded.practice.session.spentMinutes, 2);
  await app.restart();
  assert.equal((await app.practice()).practice.daily.spentSeconds, 15);
  await app.act(submitted, 200, interval);
  await post(report(10, 95));
  const saved = await app.state();
  assert.equal(saved.practice.daily.spentSeconds, 15);
  assert.equal(saved.practice.session.spentMinutes, 2);
  assert.equal((await app.storedAttempts()).length, 1);
  assert.equal(saved.practice.result.correct, true);
});

test('two tabs retrying one unlisted answer get one credited attempt', async t => {
  const gate = Promise.withResolvers();
  const app = await journal(t, { ...lesson(), feedback: () => gate.promise });
  const { card } = await learn(app);
  const submission = { ...answer(card, '走神'), translationOpened: true };
  const original = app.act(submission);
  await eventually('grading to start', () => app.calls('feedback').length);
  const replay = app.act(submission);
  await app.act({ ...submission, answer: word.title }, 409);
  const { input } = app.calls('feedback')[0];
  assert.ok(input.source.includes(first.translation));
  assert.equal(input.message, submission.answer);
  const reply = '走神 also works here.';
  gate.resolve({ ...missed, retry: null, reply,
    valid_alternative: { answer: submission.answer, reason: 'The learner expressed losing focus.' } });
  for (const view of await Promise.all([original, replay])) {
    assert.equal(view.practice.result.correct, true);
    assert.ok(view.practice.result.feedback.includes(reply));
  }
  await app.restart();
  assert.equal(app.calls('feedback').length, 1);
  const state = await app.state();
  assert.equal(state.practice.pendingRecall, undefined);
  assert.equal((await app.storedAttempts()).length, 1);
  const [attempt] = state.attempts;
  assert.equal(attempt.id, submission.id);
  assert.equal(attempt.answer, submission.answer);
  assert.equal(attempt.translationOpened, true);
  assert.equal(attempt.result.correct, true);
  assert.equal(state.practice.skipItems.length, 0);
});

test('removing an expression and undoing it keeps the saved word and the answered card', async t => {
  const app = await journal(t, lesson());
  const { card, piece } = await learn(app);
  const submission = answer(card, word.title);
  await app.act(submission);
  const remove = { type: 'withdrawAdmission', id: crypto.randomUUID(), form: word.title, cardId: card.id };
  const { practice } = await app.act(remove);
  assert.equal(practice.card, null);
  assert.equal(practice.undoRemoval.form, word.title);
  await app.restart();
  const state = await app.state();
  assert.equal(state.practice.undoRemoval.withdrawalId, remove.id);
  assert.equal((await savedDetails(app, state)).find(item => item.id === piece.id).context, encounter);
  assert.equal(state.attempts[0].id, submission.id);
  const undo = { type: 'undoAdmissionWithdrawal', withdrawalId: state.practice.undoRemoval.withdrawalId };
  assert.equal((await app.act(undo)).practice.undoRemoval, null);
  await app.act(remove);
  await app.act(undo, 409);
  await app.at('2026-02-11T15:00:00Z');
  await app.restart();
  await app.prepared(true);
  const restored = await app.act(mix);
  assert.ok(restored.practice.card.prompt.includes(word.title));
  const after = await app.state();
  assert.equal((await app.storedAttempts()).length, 1);
  assert.equal(after.attempts[0].result.correct, true);
  assert.equal((await savedDetails(app, after)).find(item => item.id === piece.id).meaning, word.meaning);
});
