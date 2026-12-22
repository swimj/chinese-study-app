import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import test, { type TestContext } from 'node:test';
import { openJournal } from './journal.ts';
import { events, judgments, targetByForm } from './record.ts';
import { promptVersions, validateTurn } from './situations/index.ts';
import { checkWriting } from './test/card-writing.ts';
import { seedQueued } from './test/queued.ts';
import { answerAndNext, demo, sandbox, settle, wrapPractice } from './test/session.ts';
import type { TutorResult, TurnContext } from './tutor.ts';

const phrase = '一次从外看不出来的全面升级';
const original = {
  kind: 'recall' as const, prompt: '厂家把这次改动称为____。', hint: 'a complete upgrade you can’t see from the outside',
  translation: 'The manufacturer called this a complete upgrade you can’t see from the outside.',
  answer: phrase, choices: [], accepted: [], explanation: '称为 introduces a description of the change.',
};
const upgrade = {
  form: '全面升级', reason: 'Name the change after 一次.', recall: {
    prompt: '图书馆刚完成了一次____。', hint: 'complete upgrade', translation: 'The library just completed a full upgrade.',
    accepted: ['全面升級'], explanation: '全面升级 names a comprehensive upgrade.',
  },
};
const visibility = {
  form: '看不出来', reason: 'Explain that a change is not visible.', recall: {
    prompt: '我换了眼镜，你____吗？', hint: 'can’t tell', translation: 'I changed glasses. Can’t you tell?',
    accepted: [], explanation: '看不出来 means you can’t tell by looking.',
  },
};
const feedback = {
  reply: '升级了 describes an event. Name the change after 称为 with ' + phrase + '.',
  retry: { choice: 'focus' as const, reason: 'Retrieve the smaller units.' },
  callback: { parts: [upgrade, visibility] },
};
const context: TurnContext = {
  trigger: 'miss', surface: 'practice', message: '升级了', source: JSON.stringify({ ...original, expected: phrase }),
  retryTarget: phrase, callbackAvailable: true, partsAvailable: true, tutorHistory: [], chatHistory: [], saved: [],
};

test('parts require an eligible miss, one or two distinct smaller forms in the reply and fresh clozes', () => {
  const validate = (parts: typeof feedback.callback.parts) =>
    validateTurn('feedback', { ...feedback, callback: { parts } }, context).callback;
  assert.deepEqual(validate([upgrade]), { parts: [upgrade] });
  assert.deepEqual(validate([upgrade, visibility]), feedback.callback);
  for (const parts of [
    [], [upgrade, visibility, upgrade], [upgrade, upgrade], [upgrade, { ...visibility, form: '升级' }],
    [{ ...upgrade, form: phrase }], [{ ...upgrade, form: '升级了' }], [upgrade, { ...visibility, reason: '' }],
    [{ ...upgrade, recall: { ...upgrade.recall, prompt: original.prompt } }],
    [upgrade, { ...visibility, recall: { ...visibility.recall, accepted: [upgrade.form] } }],
    [upgrade, { ...visibility, recall: upgrade.recall }],
  ]) assert.equal(validate(parts), null);
  for (const change of [{ partsAvailable: false }, { callbackAvailable: false }, { previousPrompts: [visibility.recall.prompt] }])
    assert.equal(validateTurn('feedback', feedback, { ...context, ...change }).callback, null);
  assert.equal(validateTurn('feedback', { ...feedback, reply: 'Try 全面升级.' }, context).callback, null);
  assert.equal(validateTurn('feedback', { ...feedback, callback: upgrade }, context).callback, null);
  assert.equal(validateTurn('feedback', { ...feedback, retry: null }, context).callback, null);
  assert.equal(validateTurn('feedback', { ...feedback, valid_alternative: { untested: [], answer: context.message, reason: 'Fits.' } }, context).callback, null);
});

async function start(t: TestContext, response: TutorResult = feedback, target = phrase) {
  const box = sandbox();
  const calls: TurnContext[] = [];
  const backend = { ...demo, tutor: async (ctx: TurnContext) => {
    if (ctx.trigger !== 'miss') return demo.tutor(ctx);
    calls.push(ctx);
    return response;
  } };
  let journal = openJournal(box.path, backend);
  const db = new DatabaseSync(box.path);
  t.after(() => { journal.close(); db.close(); box.done(); });
  seedQueued(db, [{ ...original, targets: [target] },
    { kind: 'recall', prompt: 'Air-dry', answer: '晾干', choices: [], explanation: 'Dry in air.' },
    { kind: 'recall', prompt: 'Return a borrowed item', answer: '归还', choices: [], explanation: 'Give back.' }]);
  const card = (await journal.act({ type: 'practice', id: 'start', mode: 'Daily mix' })).practice.card!;
  assert.equal(card.prompt, original.prompt);
  const result = await journal.act({ type: 'answer', id: 'miss', cardId: card.id, answer: context.message });
  assert.equal(calls[0].partsAvailable, true);
  assert.equal(result.practice.result?.correct, false);
  assert.equal(result.practice.result.feedback, phrase + '\n' + feedback.reply);
  return { journal, db, path: box.path, cardId: card.id, calls, restart: async () => {
    await settle(journal);
    journal.close();
    journal = openJournal(box.path, backend);
    return journal;
  } };
}

test('two focused recalls survive restart, wait two cards and each settle once', async t => {
  const { db, path, cardId, restart } = await start(t);
  const j = await restart();
  const callbacks = events(db).filter(e => e.kind === 'callback' && e.ref === 'miss');
  assert.deepEqual(callbacks.map(e => e.targets), [[upgrade.form], [visibility.form]]);
  const writtenAt = checkWriting(path, String(callbacks[0].context.cardId), promptVersions.feedback);
  checkWriting(path, String(callbacks[1].context.cardId), promptVersions.feedback, writtenAt);
  assert.doesNotMatch(JSON.stringify(j.get()), /writerVersion|writtenAt/);
  for (const { form } of feedback.callback.parts) assert.ok(targetByForm(db, form));
  assert.deepEqual(j.get().practice.skipItems.map(item => item.form), [upgrade.form, visibility.form]);
  await j.act({ type: 'next', cardId, id: 'next' });
  assert.equal(j.get().practice.card?.prompt, 'Air-dry');
  assert.equal((await answerAndNext(j, '晾干')).practice.card?.prompt, 'Return a borrowed item');
  await answerAndNext(j, '归还');
  for (const [i, part] of feedback.callback.parts.entries()) {
    assert.equal(j.get().practice.card?.id, callbacks[i].context.cardId);
    assert.equal(j.get().practice.card?.prompt, part.recall.prompt);
    const state = await answerAndNext(j, part.form);
    const answerId = state.attempts.at(-1)!.id;
    checkWriting(path, answerId, promptVersions.feedback, writtenAt);
    const row = db.prepare("SELECT body->'$.card.writing' AS writing FROM practice_attempts WHERE id=?").get(answerId)!;
    assert.deepEqual(JSON.parse(String(row.writing)), { writtenAt, writerVersion: promptVersions.feedback });
  }
  await settle(j);
  assert.equal(j.get().practice.card, null);
  assert.equal(j.get().practice.done, true);
});

test('a focused recall can be the tracked expression inside the blank without inheriting the original retry', async t => {
  const { journal: j } = await start(t, { ...feedback, callback: { parts: [upgrade] } }, upgrade.form);
  assert.equal((await wrapPractice(j)).practice.card?.prompt, upgrade.recall.prompt);
  assert.equal((await answerAndNext(j, upgrade.form)).practice.session?.ended, true);
});

test('an explicit keep can retain the full retry alongside both parts', async t => {
  const { journal: j } = await start(t, { ...feedback, retry: { choice: 'keep', reason: 'Also combine both modifiers.' } });
  await wrapPractice(j);
  for (const { form, recall } of feedback.callback.parts) {
    assert.equal(j.get().practice.card?.prompt, recall.prompt);
    await answerAndNext(j, form);
  }
  assert.equal(j.get().practice.card?.prompt, original.prompt);
  assert.equal((await answerAndNext(j, phrase)).practice.session?.ended, true);
});

for (const action of ['skipForToday', 'withdrawAdmission', 'skipExercise', 'flagExercise'] as const) {
  test(action + ' leaves the other part owed during wrap-up', async t => {
    const { journal: j, path, cardId, calls } = await start(t);
    if (action === 'skipForToday' || action === 'withdrawAdmission') {
      await j.act({ type: action, id: 'remove', cardId, form: visibility.form, attemptId: 'miss' });
      let wrapped = await wrapPractice(j);
      if (action === 'withdrawAdmission') {
        // Withdrawal advances to the next card, which Wrap up keeps on screen.
        assert.equal(wrapped.practice.card?.prompt, 'Air-dry');
        wrapped = await answerAndNext(j, '晾干');
      }
      assert.equal(wrapped.practice.card?.prompt, upgrade.recall.prompt);
      checkWriting(path, wrapped.practice.card.id, promptVersions.feedback);
      assert.equal((await answerAndNext(j, upgrade.form)).practice.session?.ended, true);
    } else {
      const first = (await wrapPractice(j)).practice.card!;
      assert.equal(first.prompt, upgrade.recall.prompt);
      if (action === 'skipExercise') await j.act({ type: action, cardId: first.id, id: 'skip' });
      else {
        await j.act({ type: 'answer', cardId: first.id, id: 'part-miss', answer: '变化' });
        assert.equal(calls[1].partsAvailable, undefined);
        await j.act({ type: action, id: 'flag', attemptId: 'part-miss' });
        await j.act({ type: 'next', id: 'next', cardId: first.id });
      }
      assert.equal(j.get().practice.card?.prompt, visibility.recall.prompt);
      assert.equal((await answerAndNext(j, visibility.form)).practice.session?.ended, true);
    }
  });
}

test('an invalid second cue keeps the original retry and the feedback without a partial reservation', async t => {
  const { journal: j, db } = await start(t, { ...feedback, callback: { parts: [upgrade, { ...visibility, reason: '' }] } });
  assert.deepEqual(events(db).filter(e => e.kind === 'callback'), []);
  assert.ok(judgments(db).some(row => (row.body as { effectiveChoice?: string }).effectiveChoice === 'keep'));
  assert.equal((await wrapPractice(j)).practice.card?.prompt, original.prompt);
});

test('a deliberately kept retry already covering a part gives one Skip control for that form', async t => {
  const { journal: j } = await start(t, { ...feedback, retry: { choice: 'keep', reason: 'Retrieve the whole label.' } }, upgrade.form);
  assert.deepEqual(j.get().practice.skipItems.map(item => item.form), [visibility.form, upgrade.form]);
  assert.equal((await wrapPractice(j)).practice.card?.prompt, visibility.recall.prompt);
  assert.equal((await answerAndNext(j, visibility.form)).practice.card?.prompt, original.prompt);
  assert.equal((await answerAndNext(j, phrase)).practice.session?.ended, true);
});

test('a replay in Past mistakes cannot open new part recalls', async t => {
  const { journal: j, db, calls } = await start(t);
  await wrapPractice(j);
  await answerAndNext(j, upgrade.form);
  await answerAndNext(j, visibility.form);
  const replay = (await j.act({ type: 'practice', id: 'review', mode: 'Past mistakes' })).practice.card!;
  assert.equal(replay.prompt, original.prompt);
  const reviewed = await j.act({ type: 'answer', cardId: replay.id, id: 'replay', answer: context.message });
  assert.equal(calls[1].partsAvailable, undefined);
  assert.deepEqual(reviewed.practice.skipItems, []);
  assert.ok(!events(db).some(e => e.kind === 'callback' && e.ref === 'replay'));
});
