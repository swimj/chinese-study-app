import '../../test/enable-open-writing.ts';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { buildFixture } from '../../fixture.ts';
import { openJournal } from '../../journal.ts';
import { catalogue, demoTutor } from './practice.ts';
import { eventById, events, judgments } from '../storage/record.ts';
import { formsFor } from './session.ts';
import { situations } from '../tutor/situations/index.ts';
import { seedFinishedSession, scriptedQueued, seedQueued } from '../../test/queued.ts';
import { answerAndNext, body, demo, finishFixtureCard, legacyLesson, sandbox, settle, wrapPractice } from '../../test/session.ts';
import type { TurnContext } from '../tutor/tutor.ts';

test('writing sources authorize only open cards when writing is enabled', () => {
  assert.deepEqual(formsFor('material'), ['open']);
  assert.deepEqual(formsFor('material', true), ['open'], 'a writing source cannot authorize a contrast drill');
  assert.deepEqual(formsFor('requested'), ['recall', 'choice', 'open']);
});

test('Daily mix quotes one reading line, then records an everyday question when each passage has been used', async t => {
  const box = sandbox();
  const calls: TurnContext[] = [];
  const j = openJournal(box.path, { ...demo, tutor: async ctx => {
    if (ctx.openWriting) calls.push(ctx);
    return demoTutor(ctx);
  } });
  using db = new DatabaseSync(box.path);
  t.after(() => { j.close(); box.done(); });
  await j.act({ id: randomUUID(), type: 'readingPosition', documentId: 'riverside-kiosk', paragraphId: 'umbrellas' });
  await j.curate();
  const { practice } = await j.act({ id: randomUUID(), type: 'practice', mode: 'Daily mix' });
  assert.equal(practice.card?.kind, 'open');
  const first = practice.card!;
  assert.equal(first.readingOrigin, undefined);
  assert.match(first.prompt, /“窗子开着，窗台上搁着半杯茶。”/);
  assert.match(first.prompt, /邻居问你为什么/);
  assert.deepEqual(first.prompt.match(/“[^”]+”/g), ['“窗子开着，窗台上搁着半杯茶。”']);
  await settle(j);
  assert.deepEqual(calls.slice(0, 3).map(c => [c.openWriting!.readingRole, c.openWriting!.material]),
    [['passage', 'fresh'], ['passage', 'fresh'], [undefined, 'none']]);
  await answerAndNext(j, '窗台上的茶还没喝完。');
  await answerAndNext(j, '谢谢，明天我就还给你。');
  const everyday = j.get().practice.card!;
  assert.equal(everyday.format, 'question');
  assert.equal(everyday.readingOrigin, undefined);
  assert.match(everyday.prompt, /早上.*吃什么/);
  const answerId = randomUUID();
  const answered = await j.act({ id: answerId, type: 'answer', cardId: everyday.id, answer: '我一般吃面包。' });
  assert.equal(answered.attempts.at(-1)?.card.everydayQuestion, true);
  assert.equal(answered.attempts.at(-1)?.card.source, '');
  assert.deepEqual(body(box.path).practice.session.uses, { [calls[0].source]: 1, [calls[1].source]: 1 });
  assert.equal(eventById(db, answerId)?.context.everydayQuestion, true);
  await settle(j);
});

test('a topic nudge survives reopen and reaches the next material call with its age', async t => {
  const box = sandbox();
  const calls: TurnContext[] = [];
  const backend = { ...demo, tutor: async (ctx: TurnContext) => { calls.push(ctx); return demoTutor(ctx); } };
  let j = openJournal(box.path, backend);
  t.after(() => { j.close(); box.done(); });
  await j.act({ id: randomUUID(), type: 'readingPosition', documentId: 'riverside-kiosk', paragraphId: 'umbrellas' });
  await j.curate();
  const start = await j.act({ id: randomUUID(), type: 'practice', mode: 'Daily mix' });
  await settle(j);
  const selected = start.practice.card!;
  const attemptId = randomUUID();
  await j.act({ id: attemptId, type: 'answer', cardId: selected.id, answer: '可能刚才有人在里面喝茶。' });
  await settle(j);
  // Saved decks without preferences keep their card and feedback when reopened.
  const answered = j.get().practice;
  j.close();
  j = openJournal(box.path, backend);
  assert.deepEqual(j.get().practice.card, answered.card);
  assert.deepEqual(j.get().practice.result, answered.result);
  assert.equal(j.get().attempts.at(-1)?.topicPreference, undefined);
  const nudge = { id: randomUUID(), type: 'lessOfThisTopic' as const, attemptId };
  const saved = await j.act(nudge);
  const preference = saved.attempts.at(-1)?.topicPreference;
  assert.equal(preference?.description, 'Signs of life at the kiosk');
  const summarize = calls.find(c => c.trigger === 'topicPreference')!;
  assert.deepEqual(situations.topicPreference.buildInput(summarize),
    { selectedPrompt: selected.prompt, earlierOpenPrompts: [] });
  await j.act(nudge);
  await j.act({ ...nudge, id: randomUUID() });
  assert.equal(calls.filter(c => c.trigger === 'topicPreference').length, 1);
  await settle(j);
  j.close();
  j = openJournal(box.path, backend);
  const before = calls.length;
  await j.act({ type: 'chat', id: randomUUID(), message: '我最近在阳台上放了一些鸟食。', source: '' });
  await j.curate();
  await j.act({ id: randomUUID(), type: 'next', cardId: selected.id });
  await settle(j);
  const next = calls.slice(before).find(c => c.openWriting)!;
  const expected = [{ description: preference.description, daysAgo: 0 }];
  assert.deepEqual(situations.practiceGen.buildInput(next).openWriting, { ...next.openWriting, preferences: expected });
  // A later session retains the preference and reports its age.
  seedFinishedSession(box.path);
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse(preference.at) + 40 * 86_400_000 });
  const beforeNewMix = calls.length;
  await j.act({ type: 'chat', id: randomUUID(), message: '我在图书馆老是 get distracted。', source: '' });
  await j.curate();
  await j.act({ id: randomUUID(), type: 'practice', mode: 'Daily mix' });
  await settle(j);
  assert.deepEqual(calls.slice(beforeNewMix).find(c => c.openWriting)?.openWriting?.preferences,
    [{ description: preference.description, daysAgo: 40 }]);
});

test('Less of this topic on an earlier breakfast card keeps a mixed prompt history out of its description', async t => {
  const box = sandbox();
  const summaries: TurnContext[] = [];
  const j = openJournal(box.path, { ...demo, tutor: async ctx => {
    if (ctx.trigger === 'topicPreference') summaries.push(ctx);
    return demoTutor(ctx);
  } });
  t.after(() => { j.close(); box.done(); });
  await j.act({ id: randomUUID(), type: 'readingPosition', documentId: 'riverside-kiosk', paragraphId: 'umbrellas' });
  await j.curate();
  await j.act({ id: randomUUID(), type: 'practice', mode: 'Daily mix' });
  for (const answer of ['茶还没凉。', '谢谢你借我伞。', '我吃面包。', '我听音乐。']) {
    // A new queue entry supplies the later topic without repeating an everyday pick.
    if (answer === '我吃面包。') seedQueued(box.path, [{ kind: 'open', format: 'question',
      prompt: '忙了一天回到家，你通常怎么放松？', answer: '我一到家就听会儿音乐。', choices: [], explanation: 'A routine.' }]);
    await settle(j);
    await answerAndNext(j, answer);
  }
  const [kiosk, umbrella, breakfast, afterWork] = j.get().attempts;
  assert.match(kiosk.card.prompt, /半杯茶/);
  assert.match(umbrella.card.prompt, /借了一把伞/);
  assert.match(breakfast.card.prompt, /早上.*吃什么/);
  assert.match(afterWork.card.prompt, /怎么放松/);

  const saved = await j.act({ id: randomUUID(), type: 'lessOfThisTopic', attemptId: breakfast.id });
  assert.deepEqual(summaries.map(ctx => situations.topicPreference.buildInput(ctx)), [{
    selectedPrompt: breakfast.card.prompt,
    earlierOpenPrompts: [kiosk.card.prompt, umbrella.card.prompt],
  }]);
  assert.equal(saved.attempts.find(a => a.id === breakfast.id)?.topicPreference?.description, 'Weekday breakfasts');
  assert.ok(saved.attempts.filter(a => a.id !== breakfast.id).every(a => !a.topicPreference));
  await settle(j);
});

test('a writing opportunity cannot produce an incidental recall drill', async t => {
  const box = sandbox();
  const calls: TurnContext[] = [];
  const j = openJournal(box.path, { ...demo, tutor: async ctx => {
    if (ctx.trigger !== 'practice') return demoTutor(ctx);
    if (!ctx.source) return { reply: '', action: null };
    calls.push(ctx);
    return { reply: '', action: { kind: 'practice', title: 'Also', detail: 'Fits.', exercise: {
      kind: 'recall', prompt: 'Also, too.', accepted: [], choices: [], answer: '也', explanation: 'Also.' } } };
  } });
  t.after(() => { j.close(); box.done(); });
  await j.act({ type: 'chat', id: randomUUID(), message: '这首诗里的“也”是什么意思？', source: '' });
  await j.curate();
  assert.ok(calls.some(ctx => ctx.source.includes('这首诗')));
  for (const ctx of calls) assert.deepEqual(ctx.exerciseForms, ['open']);
  using db = new DatabaseSync(box.path, { readOnly: true });
  const plan = db.prepare(`SELECT status, detail, card FROM curation_preparations
    WHERE plan ->> '$.members[0].material.source' LIKE '%这首诗%'`).get()!;
  assert.equal(plan.status, 'deferred');
  assert.match(String(plan.detail), /cannot take the recall form/);
  assert.equal(plan.card, null);
  const { practice } = await j.act({ id: randomUUID(), type: 'practice', mode: 'Daily mix' });
  assert.equal(practice.card, null);
  assert.equal(practice.done, true);
});

test('an offline fixture correction returns in a new setting and its recall links to the exact answer', async () => {
  const box = sandbox();
  await buildFixture(box.path);
  const calls: string[] = [];
  const backend = { ...demo, tutor: async (ctx: TurnContext) => {
    if (ctx.trigger === 'reveal' || ctx.trigger === 'miss') calls.push(ctx.trigger);
    return demoTutor(ctx);
  } };
  let j = openJournal(box.path, backend);
  const db = new DatabaseSync(box.path, { readOnly: true });
  try {
    for (let i = 0; i < 20 && !j.get().practice.card?.prompt.includes('一直盯着阳台'); i++)
      await finishFixtureCard(j, box.path);
    const opener = j.get().practice.card!;
    assert.equal(opener.kind, 'open');
    assert.match(opener.prompt, /一直盯着阳台/);
    assert.equal(j.priority().some(r => r.target.form === '过来吃'), false);
    const answer = { id: randomUUID(), type: 'answer' as const, cardId: opener.id, answer: '我在等鸟来喂。' };
    const first = await j.act(answer);
    assert.match(first.practice.result!.feedback, /过来吃/);
    assert.deepEqual(first.practice.skipItems, [{ form: '过来吃', attemptId: answer.id }]);
    await j.act(answer);
    assert.deepEqual(eventById(db, answer.id)?.targets, [], 'the original exercise had no intended target');
    const sessionId = body(box.path).practice.session.id;
    const callbacks = events(db).filter(e => e.kind === 'callback' && e.context.sessionId === sessionId);
    assert.equal(callbacks.length, 1);
    const [reservation] = callbacks;
    assert.deepEqual([reservation.ref, reservation.targets, reservation.context.sessionId],
      [answer.id, ['过来吃'], body(box.path).practice.session.id]);
    assert.match(String(reservation.context.reason), /come and eat/);
    assert.equal(j.priority().some(r => r.target.form === '过来吃'), false, 'the reservation supplies no grade');
    await settle(j);
    j.close();
    j = openJournal(box.path, backend);
    assert.deepEqual(j.get().practice.result, first.practice.result);
    await j.act({ id: randomUUID(), type: 'next', cardId: opener.id });
    for (let i = 0; i < 2; i++) {
      assert.notEqual(j.get().practice.card?.id, reservation.context.cardId);
      await finishFixtureCard(j, box.path);
    }
    const recall = j.get().practice.card!;
    assert.deepEqual([recall.kind, recall.id, recall.prompt], ['recall', reservation.context.cardId, reservation.context.prompt]);
    assert.match(recall.translation!, /Dinner/);
    assert.equal(recall.hint, 'come over and eat');
    assert.doesNotMatch(recall.prompt, /过来吃|過來吃|鸟/);
    calls.length = 0;
    const miss = { id: randomUUID(), type: 'answer' as const, cardId: recall.id, answer: '过来喂' };
    const missed = await j.act(miss);
    assert.equal(missed.practice.result?.correct, false);
    const saved = missed.attempts.find(a => a.id === miss.id)!.card;
    assert.equal(saved.source, first.attempts.at(-1)?.card.source);
    const savedExplanation = saved.explanation;
    assert.equal(savedExplanation, '过来吃 brings the person doing the eating over to where the food is.');
    assert.equal(missed.practice.result.feedback,
      '过来吃\nIn 过来喂, the one coming over does the feeding. In 过来吃, the one coming over eats.');
    const event = eventById(db, miss.id)!;
    assert.deepEqual([event.kind, event.ref, event.context.followUpTo, event.context.sourceAnswerId, event.targets, event.context.correct],
      ['answer', recall.id, opener.id, answer.id, ['过来吃'], false]);
    assert.deepEqual(judgments(db).filter(x => x.eventId === miss.id).map(x => [x.source, x.body]),
      [['tutor:recall-v1', { correct: false, targets: ['过来吃'] }]]);
    assert.ok(j.priority().find(r => r.target.form === '过来吃')?.reasons.some(reason => reason.includes('missed')));
    await j.act({ id: randomUUID(), type: 'next', cardId: recall.id });
    for (let i = 0; i < 2; i++) {
      assert.notEqual(j.get().practice.card?.prompt, recall.prompt);
      await finishFixtureCard(j, box.path);
    }
    const repeated = j.get().practice.card!;
    assert.equal(repeated.prompt, recall.prompt);
    const revealed = randomUUID();
    const reveal = await j.act({ id: revealed, type: 'reveal', cardId: repeated.id });
    assert.equal(reveal.practice.result?.outcome, 'revealed');
    assert.equal(eventById(db, revealed)?.context.sourceAnswerId, answer.id);
    assert.deepEqual(reveal.practice.skipItems, [{ form: '过来吃', attemptId: answer.id }]);
    await settle(j);
    assert.deepEqual(calls, ['miss'], 'only the typed miss asks the tutor about its retry');
    await wrapPractice(j);
    for (let i = 0; i < 8 && j.get().practice.card?.prompt !== recall.prompt; i++)
      await finishFixtureCard(j, box.path);
    const last = j.get().practice.card!;
    assert.equal(last.prompt, recall.prompt, 'the revealed callback remains open during wrap-up');
    const correct = randomUUID();
    const completed = await j.act({ id: correct, type: 'answer', cardId: last.id, answer: '過來吃' });
    assert.equal(completed.practice.result?.correct, true);
    assert.equal(completed.practice.result.feedback, '过来吃');
    assert.deepEqual(completed.practice.skipItems, []);
    assert.equal(eventById(db, correct)?.context.sourceAnswerId, answer.id);
    assert.deepEqual(Object.fromEntries(judgments(db).filter(x => x.eventId === correct).map(x => [x.source, x.body])), {
      rule: { kind: 'valid_alternative', matchedForm: '過來吃', reference: '过来吃', text: '過來吃', correct: true,
        reason: 'Matched a listed alternative.' },
      'rule:recall-v1': { correct: true, targets: ['过来吃'] },
    });
    assert.equal(events(db).filter(e => e.kind === 'callback' && e.context.sessionId === sessionId).length, 1);
  } finally {
    db.close();
    j.close();
    box.done();
  }
});

test('a second corrected reply can skip the original callback through an accepted spelling', async () => {
  const box = sandbox();
  const j = openJournal(box.path, { ...demo, tutor: async ctx => {
    if (ctx.trigger === 'answer') {
      const first = ctx.message === '快过来喂！';
      const form = first ? '过来吃' : '過來吃';
      return { landed: false, reply: form + ' invites someone over to eat.', callback: {
        form, reason: 'An invitation to come and eat.',
        recall: { prompt: first ? 'The picnic is ready. Invite a friend over to eat.' : 'Dinner is getting cold. Call a visitor to the table.',
          accepted: first ? ['過來吃'] : [], explanation: 'Come over and eat.' },
      } };
    }
    return demoTutor(ctx);
  } });
  const db = new DatabaseSync(box.path, { readOnly: true });
  try {
    seedQueued(box.path, ['Call your guests to dinner.', 'Invite your cousins to lunch.'].map(prompt => ({
      kind: 'open', format: 'express', title: 'An invitation', rationale: 'Invite someone to eat.',
      prompt, accepted: [], choices: [], answer: '快过来吃吧。', explanation: 'Invite a guest to the table.',
    })));
    const start = await j.act({ type: 'practice', id: randomUUID(), mode: 'Daily mix' });
    const first = randomUUID();
    const second = randomUUID();
    const opener = start.practice.card!;
    const corrected = await j.act({ type: 'answer', id: first, cardId: opener.id, answer: '快过来喂！' });
    const [item] = corrected.practice.skipItems;
    assert.deepEqual(item, { form: '过来吃', attemptId: first });
    const other = (await j.act({ type: 'next', id: randomUUID(), cardId: opener.id })).practice.card!;
    assert.equal(other.kind, 'open');
    const alsoCorrected = await j.act({ type: 'answer', id: second, cardId: other.id, answer: '快過來餵！' });
    assert.match(alsoCorrected.practice.result!.feedback, /過來吃/);
    const answer = events(db).find(event => event.id === second)!.context;
    assert.equal(answer.format, 'express');
    assert.equal(answer.landed, false);
    assert.equal(answer.correct, null);
    assert.deepEqual(alsoCorrected.practice.skipItems, [item], 'both results refer to the same open expression');
    assert.deepEqual(events(db).filter(e => e.kind === 'callback').map(e => e.ref), [first]);
    await j.act({ type: 'skipForToday', id: randomUUID(), cardId: other.id, ...item });
    assert.deepEqual(events(db).filter(e => e.kind === 'skip').map(e => e.ref), [first]);
    const ended = await wrapPractice(j);
    assert.equal(ended.practice.session?.ended, true);
  } finally {
    db.close();
    j.close();
    box.done();
  }
});

test('Daily mix can ask an everyday question after every candidate gave an empty turn', async t => {
  const box = sandbox();
  const calls: TurnContext[] = [];
  const j = openJournal(box.path, { ...demo, tutor: async ctx => {
    if (ctx.openWriting) calls.push(ctx);
    return demoTutor(ctx);
  } });
  t.after(() => { j.close(); box.done(); });
  for (const message of ['今天天黑得早。', '已经十点了。', '我得去睡了。'])
    await j.act({ id: randomUUID(), type: 'chat', message, source: '' });
  await j.curate();
  await j.act({ id: randomUUID(), type: 'practice', mode: 'Daily mix' });
  await settle(j);
  for (let i = 0; i < 6; i += 2) {
    assert.equal(calls[i].openWriting!.material, 'fresh');
    assert.equal(calls[i + 1].source, calls[i].source);
    assert.deepEqual(calls[i + 1].preparationRetry, {
      step: 'exercise', reason: 'No usable exercise from the selected renderer',
    });
  }
  assert.equal(calls[6].openWriting!.material, 'none');
  assert.equal(calls[6].preparationRetry, undefined);
  assert.match(j.get().practice.card!.prompt, /早上.*吃什么/);
});

test('an answer and its tutor observation roll back together and can be retried', async t => {
  const box = sandbox();
  const j = openJournal(box.path, {
    ...demo,
    tutor: async ctx => ctx.trigger === 'answer'
      ? { reply: 'Use either question form.', landed: true, observation: '可不可以 already asks a question.' }
      : demoTutor(ctx),
  });
  using db = new DatabaseSync(box.path);
  t.after(() => { j.close(); box.done(); });
  seedQueued(db, [scriptedQueued('asking permission')]);
  const start = await j.act({ type: 'practice', id: 'start', mode: 'Daily mix' });
  assert.equal(start.practice.card?.kind, 'open');
  await settle(j);
  const before = j.get();
  const answer = { type: 'answer', id: 'submission', cardId: start.practice.card.id, answer: '我可不可以先用英文说吗？' } as const;

  db.exec(`CREATE TRIGGER interrupt_answer BEFORE INSERT ON receipts WHEN NEW.id='submission'
    BEGIN SELECT RAISE(ABORT, 'interrupted commit'); END`);
  await assert.rejects(j.actPractice(answer), /interrupted commit/);
  assert.deepEqual(j.get(), before);
  assert.equal(eventById(db, answer.id), undefined);
  db.exec('DROP TRIGGER interrupt_answer');

  const submitted = await j.actPractice(answer);
  assert.equal(submitted.observations.filter(m => m.reference?.id === answer.id).length, 1);
  assert.equal(submitted.attempts.filter(a => a.id === answer.id).length, 1);
  assert.equal(eventById(db, answer.id)?.kind, 'answer');
});

test('a tutor correction can supply an outstanding lesson recall when its preparation fails', async () => {
  const box = sandbox();
  let release!: () => void;
  let started!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const preparing = new Promise<void>(resolve => { started = resolve; });
  const form = '透透气';
  const cue = 'After a stuffy meeting you step outside to get some fresh air.';
  const j = openJournal(box.path, { ...demo, tutor: async ctx => {
    if (ctx.trigger === 'answer') return { landed: false, reply: 'You could use 透透气 here.', callback: {
      form, reason: 'The learner wanted a breath of fresh air.', recall: { prompt: cue, accepted: [], explanation: 'Get a breath of air.' },
    } };
    if (ctx.trigger !== 'practice') return demoTutor(ctx);
    if (ctx.practiceWord?.title === form) {
      started();
      await gate;
      throw new Error('lesson recall unavailable');
    }
    return demoTutor(ctx);
  } });
  const db = new DatabaseSync(box.path, { readOnly: true });
  try {
    const lesson = legacyLesson(box.path, catalogue[3]);
    await j.act({ type: 'next', id: randomUUID(), cardId: lesson.id });
    await preparing;
    const opener = j.get().practice.card!;
    assert.equal(opener.kind, 'open');
    const original = randomUUID();
    const corrected = await j.act({ type: 'answer', id: original, cardId: opener.id, answer: '去外面拿空气。' });
    assert.deepEqual(corrected.practice.skipItems, [{ form, attemptId: original }]);
    release();
    await settle(j);
    const recall = (await wrapPractice(j)).practice.card!;
    assert.deepEqual([recall.kind, recall.purpose, recall.prompt], ['recall', 'settle', cue]);
    const id = randomUUID();
    await j.act({ type: 'answer', id, cardId: recall.id, answer: form });
    const event = eventById(db, id)!;
    assert.deepEqual([event.context.sourceAnswerId, event.context.stage, event.context.correct], [original, 'first', true]);
    const end = await j.act({ type: 'next', id: randomUUID(), cardId: recall.id });
    assert.equal(end.practice.session?.ended, true, 'the single accepted recall closes both obligations');
  } finally {
    release();
    db.close();
    j.close();
    box.done();
  }
});

test('Skip exercise adds no unreported wall time, rests all choices across midnight and cannot replay the card', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-11-28T04:55:00Z') });
  const box = sandbox();
  let j = openJournal(box.path, demo);
  const db = new DatabaseSync(box.path);
  t.after(() => { db.close(); j.close(); box.done(); });
  await j.act({ id: randomUUID(), type: 'timeZone', timeZone: 'America/New_York' });
  const daily = () => j.act({ type: 'practice', mode: 'Daily mix', id: randomUUID() });
  const recall = { kind: 'recall', prompt: 'A different cue', answer: '体会', choices: [], explanation: '' } as const;
  seedQueued(db, [
    { ...recall, id: 'comparison', kind: 'choice', prompt: 'Some reflections', choices: ['心得', '体会'], answer: '心得' },
    { ...recall, id: 'another', choices: [] },
    { ...recall, id: 'unrelated', kind: 'open', prompt: 'A new question', answer: '这是我的心得。', choices: [] },
  ]);
  assert.equal((await daily()).practice.card?.id, 'comparison');
  t.mock.timers.tick(60_000);
  const action = { type: 'skipExercise', id: randomUUID(), cardId: 'comparison' } as const;
  const after = await j.actPractice(action);
  assert.equal(after.practice.card?.id, 'unrelated');
  assert.equal(after.practice.daily.spentSeconds, 0);
  assert.equal(after.practice.session?.exercises, 0);
  assert.equal(after.notice, '');
  assert.ok(!('reading' in after));
  assert.equal((await j.actPractice(action)).revision, after.revision);
  assert.deepEqual(events(db).map(e => [e.kind, e.ref, e.context.kind, e.targets]), [['skip', 'comparison', 'choice', ['心得', '体会']]]);
  assert.deepEqual(judgments(db), []);
  assert.deepEqual(j.get().attempts, []);
  await assert.rejects(j.act({ ...action, id: randomUUID() }), /changed/);
  await j.actPractice({ ...action, id: randomUUID(), cardId: 'unrelated' });
  assert.deepEqual(events(db).at(-1)?.targets, []);
  assert.ok(j.get().practice.done);
  await settle(j);
  j.close();
  t.mock.timers.setTime(Date.parse('2026-11-28T08:59:59Z'));
  j = openJournal(box.path, demo);
  assert.equal((await daily()).practice.card, null);
  await settle(j);
  t.mock.timers.tick(1000);
  assert.equal((await daily()).practice.card?.id, 'another');
  assert.equal((await j.actPractice(action)).practice.card?.id, 'another');
  assert.equal(events(db).filter(e => e.kind === 'skip').length, 2);
});

test('a skip rests overlapping reservations regardless of opener order', async t => {
  const box = sandbox();
  const j = openJournal(box.path, demo);
  const db = new DatabaseSync(box.path);
  t.after(() => { db.close(); j.close(); box.done(); });
  const recall = (form: string, accepted: string[] = []) => ({
    id: form, kind: 'recall' as const, targets: [form], accepted, prompt: 'Only', answer: form, choices: [], explanation: '',
  });
  seedQueued(db, [recall('仅仅')]);
  await j.act({ id: randomUUID(), type: 'practice', mode: 'Daily mix' });
  const opener = (followUp: ReturnType<typeof recall>) => ({
    ...followUp, id: randomUUID(), kind: 'open', followUp, targets: [],
  });
  body(box.path, ({ practice }) => Object.assign(practice, {
    cards: [opener(recall('只')), opener(recall('只是', ['只', '仅仅'])), ...practice.cards], index: 2,
  }));
  const end = await j.actPractice({ type: 'skipExercise', cardId: '仅仅', id: randomUUID() });
  assert.equal(end.practice.card, null);
  await settle(j);
  assert.ok(j.get().practice.done);
  assert.deepEqual(events(db).at(-1)?.context.forms, ['仅仅', '只是', '只']);
});
