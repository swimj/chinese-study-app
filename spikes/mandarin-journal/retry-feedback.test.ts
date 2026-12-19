import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test, { type TestContext } from 'node:test';
import { setTimeout } from 'node:timers/promises';
import { answerEvidenceReport } from './answer-evidence-report.ts';
import { openJournal } from './journal.ts';
import { GRADUATION_VERSION } from './lifecycle.ts';
import { demoFriend, demoTutor } from './practice.ts';
import { priorityReport } from './priority-report.ts';
import { signalsFrom } from './priority.ts';
import { appendEvent, eventById, events, judgments, upsertTarget } from './record.ts';
import type { TurnContext, TutorResult } from './tutor.ts';

const construction = '把…看得太绝对';
const expected = '把这个问题看得太绝对';
const listed = '把这事看得太绝对';
const unlisted = '把事情看得太绝对';
const avoidsConstruction = '一概而论';
const phoneCue = '孩子该不该用手机？我觉得不能____，还得看孩子多大。';
const exercises = [
  { answer: expected, prompt: phoneCue, hint: 'take too absolute a view of this issue',
    translation: 'Should children use phones? I don’t think we can take such an absolute view of it. It depends on their age.', accepted: [listed], explanation: 'Use 把…看得太绝对 (to see something in overly absolute terms).' },
  { answer: '晾干', prompt: '把刚洗的衣服____。', hint: 'air-dry', translation: 'Air-dry the freshly washed clothes.', accepted: [], explanation: '晾干 means to air-dry.' },
  { answer: '归还', prompt: '今天要把借来的书____。', hint: 'return', translation: 'I need to return the borrowed book today.', accepted: [], explanation: '归还 means to return something borrowed.' },
];
const offline = { mode: 'demo' as const, friend: async (ctx: TurnContext) => demoFriend(ctx) };

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>(done => { resolve = done; });
  return { promise, resolve };
}

async function settle(journal: ReturnType<typeof openJournal>) {
  for (let i = 0; journal.busy() && i < 100; i++) await setTimeout(10);
  assert.equal(journal.busy(), false, 'background work settled');
}

async function phoneRecall(t: TestContext, grade: (ctx: TurnContext) => TutorResult | Promise<TutorResult> = demoTutor) {
  const dir = mkdtempSync(join(tmpdir(), 'journal-recall-grade-'));
  const path = join(dir, 'fixture.sqlite');
  const calls: TurnContext[] = [];
  const journal = openJournal(path, { ...offline, tutor: async ctx => {
    if (ctx.trigger === 'miss') {
      calls.push(ctx);
      return grade(ctx);
    }
    if (ctx.trigger === 'ask') {
      const exercise = exercises.find(card => card.answer === ctx.message);
      assert.ok(exercise);
      return { reply: 'Queued.', action: { kind: 'practice', title: exercise.answer, detail: exercise.explanation,
        exercise: { kind: 'recall', choices: [], ...exercise } } };
    }
    return demoTutor(ctx);
  } });
  const db = new DatabaseSync(path, { readOnly: true });
  t.after(() => { journal.close(); db.close(); rmSync(dir, { recursive: true, force: true }); });
  for (const { answer } of exercises)
    await journal.act({ type: 'tutor', id: 'queue-' + answer, message: answer, surface: 'home', source: '' });
  await settle(journal);

  // A queued practice request doesn't carry a tracked target. Set up a first
  // recall whose grade can close the learning record for a taught construction.
  {
    using fixture = new DatabaseSync(path);
    const row = fixture.prepare('SELECT pending FROM practice_state WHERE id=1').get()!;
    const pending = JSON.parse(String(row.pending)) as { targets?: string[]; purpose?: string; stage?: string }[];
    Object.assign(pending[0], { targets: [construction], purpose: 'settle', stage: 'first' });
    fixture.prepare('UPDATE practice_state SET pending=?, revision=revision+1 WHERE id=1').run(JSON.stringify(pending));
    const at = new Date().toISOString();
    upsertTarget(fixture, { form: construction, kind: 'construction', origin: 'imported', at });
    appendEvent(fixture, { id: 'phone-lesson', kind: 'lesson', at, text: '', surface: 'practice', targets: [construction],
      context: { graduation: { policy: 'A', version: GRADUATION_VERSION } } });
  }

  const card = (await journal.act({ type: 'practice', mode: 'Daily mix', id: 'start' })).practice.card;
  assert.equal(card?.prompt, phoneCue);
  assert.equal(card.kind, 'recall');
  const answer = (text: string) => ({ type: 'answer', id: 'phone-answer', cardId: card.id, answer: text } as const);
  const next = (cardId: string) => journal.act({ type: 'next', id: 'next-' + cardId, cardId });
  const signals = (id: string) => signalsFrom(judgments(db), new Map(events(db).map(event => [event.id, event])))
    .filter(signal => signal.eventId === id)
    .map(({ form, role, exercise }) => ({ form, role, exercise }));
  const gradeState = () => priorityReport(path).experiment.rows.find(row => row.form === construction)?.under.A.state;
  const advance = async () => {
    await next(card.id);
    for (const exercise of exercises.slice(1)) {
      const filler = journal.get().practice.card;
      assert.equal(filler?.prompt, exercise.prompt);
      await journal.act({ type: 'answer', id: 'answer-' + filler.id, cardId: filler.id, answer: exercise.answer });
      await next(filler.id);
    }
    return journal.get().practice.card;
  };
  return { path, journal, card, db, calls, answer, next, signals, gradeState, advance };
}

test('an unlisted rendering stays pending until the tutor accepts it and earns first recall credit', { timeout: 5000 }, async t => {
  const started = deferred();
  const held = deferred();
  const { path, journal, card, db, calls, answer, next, signals, gradeState, advance } = await phoneRecall(t, async ctx => {
    started.resolve();
    await held.promise;
    return demoTutor(ctx);
  });
  const at = new Date();
  const before = priorityReport(path, at);
  assert.equal(gradeState(), 'first');
  const action = answer(unlisted);
  const submission = journal.act(action);
  let replay: typeof submission | undefined;
  try {
    await Promise.race([started.promise, submission.then(() => assert.fail('Submission finished before the tutor call.'))]);
    const pending = journal.get();
    assert.equal(pending.practice.card?.id, card.id);
    assert.deepEqual(pending.practice.pendingRecall, { id: action.id, answer: unlisted });
    assert.equal(pending.practice.result, null);
    assert.deepEqual(pending.attempts, []);
    assert.equal(eventById(db, action.id), undefined);
    assert.deepEqual(judgments(db).filter(row => row.eventId === action.id), []);
    assert.equal(events(db).some(row => row.kind === 'callback' && row.ref === action.id), false);
    assert.equal(answerEvidenceReport(path), 'No recall answer evidence recorded.');
    assert.deepEqual(pending.practice.skipItems, []);
    assert.equal(pending.practice.canReviewMisses, false);
    const row = db.prepare('SELECT practice FROM practice_state WHERE id=1').get()!;
    const practice = JSON.parse(String(row.practice)) as {
      index: number; cards: { retry?: unknown; followUp?: unknown }[]; wordLapses?: unknown[];
    };
    assert.deepEqual(practice.wordLapses ?? [], []);
    assert.equal(practice.cards[practice.index].retry, undefined);
    assert.equal(practice.cards[practice.index].followUp, undefined);
    assert.deepEqual(priorityReport(path, at), before);

    assert.equal(calls[0].message, unlisted);
    const cue = JSON.parse(calls[0].source);
    assert.equal(cue.hint, exercises[0].hint);
    assert.ok(!('translation' in cue));
    assert.ok(!JSON.stringify(calls[0]).includes(exercises[0].translation));
    assert.deepEqual({ prompt: cue.prompt, expected: cue.expected, accepted: cue.accepted, targets: cue.targets },
      { prompt: phoneCue, expected, accepted: [listed], targets: [construction] });
    replay = journal.act(action);
    await assert.rejects(next(card.id));
    await assert.rejects(journal.act({ ...action, id: 'another-answer', answer: expected }));
    await assert.rejects(journal.act({ type: 'reveal', id: 'reveal', cardId: card.id }));
    await assert.rejects(journal.act({ type: 'practice', mode: 'Past mistakes', id: 'change-mode' }));
    assert.equal(calls.length, 1, 'replaying the submission joins the in-flight call');

    held.resolve();
    const [completed, joined] = await Promise.all([submission, replay]);
    assert.equal(completed.practice.result?.correct, true);
    assert.deepEqual(joined.practice.result, completed.practice.result);
    assert.equal(completed.practice.pendingRecall, undefined);
    assert.deepEqual(completed.practice.skipItems, []);
    assert.equal(completed.practice.canReviewMisses, false);
    const event = eventById(db, action.id);
    assert.equal(event?.context.correct, true);
    assert.equal(event.context.gradeSource, 'tutor');
    assert.equal(event.context.tutorVerdict, 'valid_alternative');
    assert.equal(event.context.stage, 'first');
    assert.equal(event.text, unlisted);
    assert.deepEqual(signals(action.id), [{ form: construction, role: 'correct', exercise: 'recall' }]);
    assert.equal(gradeState(), 'settling');
    assert.match(answerEvidenceReport(path), /Valid alternative · tutor/);
    assert.notEqual((await advance())?.prompt, phoneCue, 'a valid first response does not queue a retry');
    await journal.act(action);
    assert.equal(calls.length, 1);
    assert.equal(events(db).filter(row => row.id === action.id).length, 1);
    assert.deepEqual(eventById(db, action.id), event);
  } finally {
    held.resolve();
    await Promise.allSettled(replay ? [submission, replay] : [submission]);
  }
});

test('a second opener joins the first tutor verdict and preserves concurrent journal updates', { timeout: 5000 }, async t => {
  const started = deferred();
  const held = deferred();
  const { path, journal, calls, answer } = await phoneRecall(t, async ctx => {
    started.resolve();
    await held.promise;
    return { reply: '', valid_alternative: { answer: ctx.message, reason: '事情 fills the object slot after 把.' } };
  });
  const action = answer(unlisted);
  const first = journal.act(action);
  await started.promise;
  let otherCalls = 0;
  const other = openJournal(path, { ...offline, tutor: async ctx => {
    if (ctx.trigger === 'miss') {
      otherCalls++;
      throw new Error('The other tutor is unavailable');
    }
    return demoTutor(ctx);
  } });
  t.after(() => other.close());
  const replay = other.act(action);
  try {
    await other.act({ type: 'settings', id: 'pictures', pictures: 'off' });
    assert.equal(journal.get().practice.result, null);
    held.resolve();
    const [graded, joined] = await Promise.all([first, replay]);
    assert.equal(calls.length, 1);
    assert.equal(otherCalls, 0);
    assert.equal(graded.practice.result?.correct, true);
    assert.ok(graded.practice.result.feedback.includes('事情 fills the object slot'));
    assert.equal(graded.settings.pictures, 'off');
    assert.deepEqual(joined.attempts, graded.attempts);
  } finally {
    held.resolve();
    await Promise.allSettled([first, replay]);
  }
});

test('a snapshot with an expired tutor call records the fallback and unlocks practice', async t => {
  const { path, db, card } = await phoneRecall(t);
  const copyPath = path + '.snapshot';
  db.prepare('VACUUM INTO ?').run(copyPath);
  using copy = new DatabaseSync(copyPath);
  const pending = { id: 'interrupted', at: new Date().toISOString(), answer: unlisted,
    card: JSON.parse(String(copy.prepare("SELECT json_extract(practice,'$.cards[0]') card FROM practice_state").get()!.card)),
    grader: { pid: process.pid, until: Date.now() - 1 } };
  copy.prepare("UPDATE practice_state SET practice=json_set(practice,'$.pendingRecall',json(?)), revision=revision+1").run(JSON.stringify(pending));
  let calls = 0;
  const reopened = openJournal(copyPath, { ...offline, tutor: async ctx => {
    if (ctx.trigger === 'miss') calls++;
    return demoTutor(ctx);
  } });
  t.after(() => reopened.close());
  await settle(reopened);
  assert.equal(calls, 0);
  assert.equal(eventById(copy, pending.id)?.context.gradeSource, 'rule_fallback');
  const state = await reopened.act({ type: 'next', id: 'after-timeout', cardId: card.id });
  assert.notEqual(state.practice.card?.id, card.id);
});

for (const text of [expected, listed]) {
  test('a rule match bypasses the tutor: ' + text, async t => {
    const { journal, db, calls, answer, signals, gradeState } = await phoneRecall(t);
    const action = answer(text);
    const state = await journal.act(action);
    assert.equal(calls.length, 0);
    assert.equal(state.practice.result?.correct, true);
    const event = eventById(db, action.id);
    assert.equal(event?.context.gradeSource, 'rule');
    assert.equal(event.context.tutorVerdict, undefined);
    assert.deepEqual(signals(action.id), [{ form: construction, role: 'correct', exercise: 'recall' }]);
    assert.equal(gradeState(), 'settling');
  });
}

test('fluent wording that avoids the construction misses, and an unlisted valid retry closes the work', async t => {
  const { journal, db, calls, answer, next, signals, advance } = await phoneRecall(t);
  const action = answer(avoidsConstruction);
  const missed = await journal.act(action);
  assert.equal(missed.practice.result?.correct, false);
  assert.match(missed.practice.result.feedback, /一概而论/);
  assert.match(missed.practice.result.feedback, /把.{1,20}看得太绝对/);
  assert.deepEqual(missed.practice.skipItems, [{ form: construction, attemptId: action.id }]);
  assert.equal(missed.practice.canReviewMisses, true);
  const miss = eventById(db, action.id);
  assert.equal(miss?.context.gradeSource, 'tutor');
  assert.equal(miss.context.tutorVerdict, 'miss');
  assert.deepEqual(signals(action.id), [{ form: construction, role: 'missed', exercise: 'recall' }]);

  const retry = await advance();
  assert.equal(retry?.prompt, phoneCue);
  assert.notEqual(retry.id, action.cardId);
  const recovery = await journal.act({ type: 'answer', id: 'recover', cardId: retry.id, answer: unlisted });
  assert.equal(recovery.practice.result?.correct, true);
  assert.deepEqual(recovery.practice.skipItems, []);
  assert.equal(eventById(db, 'recover')?.context.tutorVerdict, 'valid_alternative');
  assert.equal(eventById(db, 'recover')?.context.sourceAnswerId, action.id);
  assert.deepEqual(signals('recover'), [{ form: construction, role: 'correct', exercise: 'recall' }]);
  assert.notEqual((await next(retry.id)).practice.card?.prompt, phoneCue);
  assert.deepEqual(calls.map(ctx => ctx.message), [avoidsConstruction, unlisted]);
});

for (const error of [new Error('Provider unavailable'), new DOMException('Provider deadline expired', 'TimeoutError')]) {
  test('failed recall judgment commits the rule fallback once: ' + error.name, async t => {
    const { journal, db, calls, answer, signals } = await phoneRecall(t, () => { throw error; });
    const action = answer(unlisted);
    const state = await journal.act(action);
    assert.equal(state.practice.result?.correct, false);
    assert.equal(state.practice.pendingRecall, undefined);
    assert.match(state.notice, /Tutor feedback is unavailable/);
    assert.ok(state.practice.result.feedback.includes(exercises[0].explanation));
    assert.deepEqual(state.practice.skipItems, [{ form: construction, attemptId: action.id }]);
    const event = eventById(db, action.id);
    assert.equal(event?.context.correct, false);
    assert.equal(event.context.gradeSource, 'rule_fallback');
    assert.equal(event.context.tutorVerdict, undefined);
    assert.deepEqual(signals(action.id), [{ form: construction, role: 'missed', exercise: 'recall' }]);
    await journal.act(action);
    assert.equal(calls.length, 1);
    assert.equal(events(db).filter(row => row.id === action.id).length, 1);
  });
}

test('an ambiguous cue records its interpretation and uses the requested retry disposition', async t => {
  const { journal, db, answer, signals, advance, path } = await phoneRecall(t, ctx => ({
    reply: '“一概而论” fits the general opinion. 把这个问题看得太绝对 expresses the intended construction.',
    ambiguous_cue: {
      answer: ctx.message,
      learnerReading: 'Give an opinion about phone use for children.',
      intendedReading: 'Use 把 to describe how the speaker views the issue.',
      reason: 'The sentence frame alone never asks for a particular construction.',
    },
    retry: { choice: 'release', reason: 'The cue leaves the answer open to any natural expression of the opinion.' },
  }));
  const action = answer(avoidsConstruction);
  const state = await journal.act(action);
  assert.equal(state.practice.result?.correct, false);
  assert.ok(state.practice.result.outcome !== 'revealed' && state.practice.result.retryReleased);
  assert.equal(eventById(db, action.id)?.context.gradeSource, 'tutor');
  assert.equal(eventById(db, action.id)?.context.tutorVerdict, 'ambiguous_cue');
  assert.deepEqual(signals(action.id), [{ form: construction, role: 'missed', exercise: 'recall' }]);
  assert.match(answerEvidenceReport(path), /Ambiguous cue · tutor/);
  assert.notEqual((await advance())?.prompt, phoneCue);
});

for (const decision of ['omit', 'keep', 'invalid contrast', 'flag contrast'] as const) {
  test(`a same-target callback on a typed miss follows the retry decision: ${decision}`, async t => {
    const dir = mkdtempSync(join(tmpdir(), 'journal-retry-callback-'));
    const path = join(dir, 'fixture.sqlite');
    const form = '让人觉得';
    const fresh = '听说那间屋子____很温暖。';
    const journal = openJournal(path, { mode: 'demo', friend: async ctx => demoFriend(ctx), tutor: async ctx => {
      if (ctx.trigger === 'followUp') return { exercise: {
          prompt: decision === 'invalid contrast' ? fresh.replace('____', form) : fresh,
          hint: 'makes visitors feel', translation: 'I hear the house makes people feel warm.',
          accepted: [], explanation: '让人觉得 describes how a visitor feels.',
        } };
      if (ctx.trigger !== 'miss') return demoTutor(ctx);
      const choice = decision === 'keep' ? 'keep' : 'contrast';
      return {
        reply: '让人觉得 describes a general impression.',
        ...(decision !== 'omit' && { retry: { choice, reason: 'Practise the general impression.' } }),
        followUp: { kind: 'recall', form, reason: 'Report the reaction of other visitors.' },
      };
    } });
    const db = new DatabaseSync(path, { readOnly: true });
    t.after(() => { journal.close(); db.close(); rmSync(dir, { recursive: true, force: true }); });
    await journal.act({ type: 'tutor', id: 'queue', surface: 'home', source: '', message: 'Queue practice for ' + form });
    const opener = (await journal.act({ type: 'practice', mode: 'Daily mix', id: 'start' })).practice.card!;
    await journal.act({ type: 'answer', cardId: opener.id, id: 'miss', answer: '让我感觉' });
    await settle(journal);
    const callbacks = events(db).filter(e => e.kind === 'callback' && e.ref === 'miss');
    const requested = judgments(db).filter(j => j.eventId === 'miss' && j.source === 'tutor' &&
      (j.body as { kind?: string }).kind === 'retry').map(j => j.body);
    if (decision === 'omit' || decision === 'flag contrast') {
      assert.equal(callbacks.length, 1);
      assert.equal(callbacks[0].context.prompt, fresh);
      if (decision === 'omit') assert.deepEqual(requested, []);
      else {
        const flagged = await journal.act({ type: 'flagExercise', attemptId: 'miss', id: 'flag' });
        assert.deepEqual(flagged.practice.skipItems, []);
        assert.notEqual((await journal.act({ type: 'next', cardId: opener.id, id: 'next' })).practice.card?.prompt, fresh);
      }
    } else {
      assert.equal(callbacks.length, 0);
      assert.deepEqual(journal.get().practice.skipItems, [{ form, attemptId: 'miss' }]);
      const [judgment] = requested as { choice: string; effectiveChoice?: string }[];
      assert.equal(judgment.effectiveChoice ?? judgment.choice, 'keep');
    }
  });
}

test('reopening resumes the pending grade and commits exactly one answer', { timeout: 5000 }, async t => {
  const dir = mkdtempSync(join(tmpdir(), 'journal-resume-feedback-'));
  const path = join(dir, 'fixture.sqlite');
  const started = deferred();
  const held = deferred();
  const first = openJournal(path, { ...offline, tutor: async ctx => {
    if (ctx.trigger === 'miss') { started.resolve(); await held.promise; }
    return demoTutor(ctx);
  } });
  const db = new DatabaseSync(path, { readOnly: true });
  let closed = false;
  let reopened: ReturnType<typeof openJournal> | undefined;
  t.after(() => {
    if (!closed) first.close();
    reopened?.close();
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });
  await first.act({ type: 'tutor', id: 'queue', surface: 'home', source: '', message: 'Queue practice for 毫无关系' });
  const card = (await first.act({ type: 'practice', id: 'start', mode: 'Daily mix' })).practice.card!;
  const answer = { type: 'answer' as const, id: 'resume-answer', cardId: card.id, answer: '毫不相关' };
  const oldResponse = first.act(answer);
  try {
    await Promise.race([started.promise, oldResponse.then(() => assert.fail('Submission finished before the tutor call.'))]);
    assert.equal(eventById(db, answer.id), undefined);
    first.close();
    closed = true;
    let calls = 0;
    reopened = openJournal(path, { ...offline, tutor: async ctx => {
      if (ctx.trigger === 'miss') calls++;
      return demoTutor(ctx);
    } });
    await settle(reopened);
    const { practice, attempts } = await reopened.act(answer);
    assert.equal(calls, 1);
    assert.equal(attempts.length, 1);
    assert.equal(practice.result?.correct, true);
    assert.deepEqual(practice.skipItems, []);
    const event = eventById(db, answer.id);
    assert.equal(event?.context.correct, true);
    assert.equal(event.context.gradeSource, 'tutor');
    assert.equal(event.context.tutorVerdict, 'valid_alternative');

    held.resolve();
    await Promise.allSettled([oldResponse]);
    assert.deepEqual(eventById(db, answer.id), event);
    assert.equal(events(db).filter(row => row.id === answer.id).length, 1);
  } finally {
    held.resolve();
    await Promise.allSettled([oldResponse]);
  }
});

for (const scenario of ['ready', 'failed', 'rejected', 'visible', 'replaced', 'flagged', 'withdrawn', 'skipped', 'restart'] as const) {
  test('background contrast after a committed miss: ' + scenario, { timeout: 5000 }, async t => {
    const dir = mkdtempSync(join(tmpdir(), 'journal-follow-up-'));
    const path = join(dir, 'fixture.sqlite');
    const started = deferred();
    const gate = deferred();
    let grades = 0;
    let writes = 0;
    const backend = { ...offline, tutor: async (ctx: TurnContext) => {
      if (ctx.trigger === 'miss') {
        grades++;
        assert.equal(ctx.previousPrompts, undefined);
        assert.ok(!('translationOpened' in ctx));
      }
      if (ctx.trigger === 'followUp') {
        writes++;
        started.resolve();
        await gate.promise;
        if (scenario === 'failed') throw new Error('Writer unavailable');
        if (scenario === 'rejected') return { exercise: { prompt: '让人觉得', explanation: 'Leaked answer.', accepted: [] } };
      }
      const response = demoTutor(ctx);
      const exercise = response.action?.exercise;
      if (ctx.trigger === 'ask' && exercise?.answer === form && 'hint' in exercise) {
        exercise.hint = 'makes you feel';
        exercise.translation = 'The empty station makes you feel a little uneasy.';
      }
      return response;
    } };
    let journal = openJournal(path, backend);
    const db = new DatabaseSync(path, { readOnly: true });
    t.after(() => { gate.resolve(); journal.close(); db.close(); rmSync(dir, { recursive: true, force: true }); });
    const form = '让人觉得';
    for (const topic of [form, '责任分配', '毫无关系'])
      await journal.act({ type: 'tutor', id: 'queue-' + topic, surface: 'home', source: '', message: 'Queue practice for ' + topic });
    const opener = (await journal.act({ type: 'practice', mode: 'Daily mix', id: 'start' })).practice.card!;
    const action = { type: 'answer', cardId: opener.id, id: 'miss', answer: '让我感觉', translationOpened: false } as const;
    const graded = await journal.actPractice(action);
    assert.equal(graded.practice.result?.correct, false);
    assert.match(graded.practice.result.feedback, /让人觉得/);
    assert.deepEqual(graded.practice.skipItems, [{ form, attemptId: action.id }]);
    await started.promise;
    const original = eventById(db, action.id);
    assert.equal(original?.context.correct, false);
    assert.deepEqual((await journal.actPractice(action)).practice.result, graded.practice.result);
    assert.ok(!('pendingFollowUp' in journal.get().attempts.at(-1)!));
    const next = async () => {
      const cardId = journal.get().practice.card!.id;
      return (await journal.actPractice({ type: 'next', cardId, id: 'next-' + cardId })).practice.card!;
    };
    const answer = (text: string) => journal.actPractice({ type: 'answer', cardId: journal.get().practice.card!.id, id: text, answer: text });
    if (scenario === 'restart') {
      journal.close();
      journal = openJournal(path, backend);
      assert.deepEqual(journal.get().practice.result, graded.practice.result);
    }
    if (scenario === 'flagged') await journal.act({ type: 'flagExercise', id: 'flag', attemptId: action.id });
    if (scenario === 'skipped') await journal.actPractice({ type: 'skipForToday', id: 'skip', cardId: opener.id, form, attemptId: action.id });
    if (scenario === 'withdrawn') await journal.act({ type: 'withdrawAdmission', id: 'withdraw', cardId: opener.id, form });
    else await next();
    if (scenario === 'replaced') await journal.act({ type: 'practice', mode: 'Past mistakes', id: 'replace' });
    if (scenario === 'visible') {
      await answer('责任分配');
      await next();
      await answer('毫无关系');
      assert.equal((await next()).prompt, opener.prompt);
    }
    const shown = journal.get().practice.card!;
    gate.resolve();
    await settle(journal);
    assert.equal(journal.get().practice.card?.id, shown.id);
    assert.equal(grades, 1);
    assert.equal(writes, scenario === 'restart' ? 2 : 1);
    assert.deepEqual(eventById(db, action.id), original);
    assert.deepEqual(journal.getAttempt(action.id)?.attempt.result, graded.practice.result);
    const success = scenario === 'ready' || scenario === 'restart';
    const outcome = success ? 'Reserved' : scenario === 'failed' ? 'Failed' : scenario === 'rejected' ? 'Rejected' : 'Discarded';
    const rows = judgments(db).filter(row => row.eventId === action.id);
    assert.deepEqual(rows.filter(row => row.source === 'follow-up-v1').map(row => (row.body as { outcome: string }).outcome), [outcome]);
    const retry = rows.map(row => row.body as { kind?: string; choice?: string; effectiveChoice?: string }).filter(body => body.kind === 'retry');
    assert.deepEqual(retry.map(r => r.effectiveChoice ?? r.choice), [success ? 'contrast' : 'keep']);
    const callbacks = events(db).filter(e => e.kind === 'callback' && e.ref === action.id);
    assert.equal(callbacks.length, success ? 1 : 0);
    if (success || scenario === 'failed' || scenario === 'rejected') {
      await answer('责任分配');
      await next();
      await answer('毫无关系');
      const retryCard = await next();
      assert.equal(retryCard.prompt, success ? callbacks[0].context.prompt : opener.prompt);
      assert.equal((await answer(form)).practice.result?.correct, true);
      assert.equal(eventById(db, form)?.context.sourceAnswerId, action.id);
    }
  });
}
