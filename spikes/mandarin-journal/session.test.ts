import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { buildFixture } from './fixture.ts';
import { importHosted, type HostedExport } from './hosted-import.ts';
import { openJournal } from './journal.ts';
import { catalogue, demoFriend, demoTutor } from './practice.ts';
import { eventById, events, judgments } from './record.ts';
import {
  AHEAD, cardSeconds, cardTime, CHUNK_SECONDS, currentCard, extend, finishCard, finishesSession, formsFor, freshAllowed, needsCard,
  newSession, noteFailure, openWork, pendingWork, resume, NO_NEW_WITHIN, SESSION_SECONDS, stale,
  type Purpose, type Session,
} from './session.ts';
import type { TurnContext, TutorResult } from './tutor.ts';

const demo = {
  mode: 'demo' as const,
  tutor: async (ctx: TurnContext) => demoTutor(ctx),
  friend: async (ctx: TurnContext) => demoFriend(ctx),
};
type Journal = ReturnType<typeof openJournal>;
async function settle(j: Journal) {
  for (let i = 0; i < 150 && j.busy(); i++) await new Promise((r) => setTimeout(r, 20));
  assert.equal(j.busy(), false, 'background work should finish');
}
function sandbox() {
  const folder = mkdtempSync(join(tmpdir(), 'journal-session-'));
  return { path: join(folder, 'journal.db'), done: () => rmSync(folder, { recursive: true, force: true }) };
}
/** Reads or rewrites the stored journal body between actions. */
type Stored = { practice: { mode: string; cards: { id: string; answer: string; targets?: string[]; purpose: Purpose; teaching?: unknown[] }[]; session: Session } };
function body(path: string, change?: (b: Stored) => void): Stored {
  const db = new DatabaseSync(path);
  try {
    const parsed = JSON.parse(String(db.prepare('SELECT body FROM journal WHERE id=1').get()!.body));
    if (change) {
      change(parsed);
      db.prepare('UPDATE journal SET body=?,revision=revision+1 WHERE id=1').run(JSON.stringify(parsed));
    }
    return parsed;
  } finally {
    db.close();
  }
}
let made = 0;
/** A practice card the tutor would return, a typed recall that any purpose allows; each prompt is new. */
function recallCard(label = 'Pick'): TutorResult {
  return {
    reply: 'Intro.',
    action: {
      kind: 'practice',
      title: label,
      detail: 'Fits.',
      exercise: { kind: 'recall', prompt: label + ' ' + ++made + ': also, too.', accepted: [], choices: [], answer: '也', explanation: 'e' },
    },
  };
}
const card = (kind: 'choice' | 'open', purpose?: Purpose) => ({ kind, purpose });

test('cards are estimated by form, and real time counts up to a cap', () => {
  assert.equal(cardSeconds(card('choice')), 20);
  assert.equal(cardSeconds(card('open')), 90);
  assert.equal(cardSeconds({ kind: 'lesson', purpose: 'teach' }), 60, 'a lesson is a read');
  const now = new Date('2026-11-24T12:00:00Z');
  assert.equal(cardTime(card('choice'), '2026-11-24T11:59:30Z', now), 30);
  assert.equal(cardTime(card('choice'), '2026-11-24T10:00:00Z', now), 60, 'a walk away counts at most three estimates');
  assert.equal(cardTime(card('open'), null, now), 90);
});

test('a session ends when its time is spent, prepares ahead within the budget, and Keep going extends it', () => {
  const now = new Date('2026-11-24T12:00:00Z');
  const p = { mode: 'Daily mix', cards: [card('open')], index: 0, result: null, session: newSession(now) };
  assert.equal(needsCard(p), true);
  p.cards.push(card('choice'), card('choice'));
  assert.equal(p.cards.length - 1, AHEAD);
  assert.equal(needsCard(p), false, 'two ready ahead is enough');
  p.session.spent = SESSION_SECONDS - 100;
  p.session.shownAt = new Date(now.getTime() - 200_000).toISOString();
  finishCard(p, now);
  assert.equal(p.session.ended, true, 'the open card took the last of the time');
  assert.equal(p.index, 1);
  assert.equal(p.session.shownAt, null, 'the learner sees the end, not the prepared card behind it');
  assert.equal(needsCard(p), false, 'an ended session prepares nothing');
  extend(p.session, now);
  assert.equal(p.session.ended, false);
  assert.equal(p.session.budget, p.session.spent + CHUNK_SECONDS);
  assert.equal(needsCard(p), true);
  // Prepared cards that already fill the budget stop the worker.
  p.session.spent = p.session.budget - 30;
  assert.equal(needsCard(p), false);
  // Past mistakes replays what exists and prepares nothing.
  assert.equal(needsCard({ ...p, mode: 'Past mistakes', session: newSession(now) }), false);
});

test('finishing a card needs its session, and Try again resumes a paused session without adding time', () => {
  const now = new Date('2026-11-24T12:00:00Z');
  assert.throws(() => finishCard({ mode: 'Daily mix', cards: [card('choice')], index: 0, result: null }, now), /No practice session/);
  const session = newSession(now);
  session.spent = 300;
  session.stopped = 'failed';
  session.failures = 2;
  resume(session, now);
  assert.equal(session.budget, SESSION_SECONDS);
  assert.equal(session.stopped, undefined);
  assert.equal(session.failures, 0);
  assert.throws(() => resume(session, now), /Only a session paused/);
  for (let i = 0; i < 7; i++) noteFailure(session, new Error('boom ' + i + ' ' + 'x'.repeat(300)), now);
  assert.equal(session.errors?.length, 5, 'only the latest few reasons are kept');
  assert.match(session.errors![4].error, /^Error: boom 6 x+$/);
  assert.equal(session.errors![4].error.length, 200);
  assert.equal(session.errors![4].at, now.toISOString());
});

test('time promised to two refresh recalls counts before either enters the deck', () => {
  const now = new Date('2026-11-24T12:00:00Z');
  const refresh = (form: string) => ({
    id: form, kind: 'refresh' as const,
    followUp: { id: form + '-recall', kind: 'recall' as const, targets: [form] },
  });
  const p = { mode: 'Daily mix', cards: [refresh('分心'), refresh('透透气')], index: 0, result: null, session: newSession(now, 90) };
  assert.equal(needsCard(p), false, 'two 20-second openings and two 25-second recalls fill the box');
  p.session.budget++;
  assert.equal(needsCard(p), true, 'the number of open pairs does not prevent another opening');
});

test('one new word per four session cards, and none near the end of the box', () => {
  const at = new Date('2026-11-24T12:00:00Z');
  const deck = (cards: ReturnType<typeof card>[]) => ({ mode: 'Daily mix', cards, index: 0, result: null, session: newSession(at) });
  assert.equal(freshAllowed(deck([card('open', 'material')])), 1);
  assert.equal(freshAllowed(deck([card('choice', 'teach'), card('open', 'weakness')])), 0);
  assert.equal(freshAllowed(deck([card('choice', 'teach'), card('open'), card('open'), card('open')])), 1);
  const late = deck([card('open', 'material')]);
  late.session.spent = SESSION_SECONDS - NO_NEW_WITHIN + 1;
  late.index = 1;
  assert.equal(freshAllowed(late), 0, 'a lesson this late would leave its recall past the box');
});

test('the purpose decides the forms: recall for any target, a choice only for a confused contrast and never after teaching', () => {
  assert.deepEqual(formsFor('teach'), ['recall']);
  assert.deepEqual(formsFor('teach', true), ['recall'], 'never a choice right after teaching');
  assert.deepEqual(formsFor('review'), ['recall']);
  assert.deepEqual(formsFor('weakness'), ['recall']);
  assert.deepEqual(formsFor('weakness', true), ['recall', 'choice']);
  assert.deepEqual(formsFor('review', true), ['recall', 'choice']);
  assert.deepEqual(formsFor('material'), ['recall', 'open'], 'open production comes from material, not from a target');
});

test('an ended session is put away after an hour', () => {
  const now = new Date('2026-11-24T12:00:00Z');
  const s = newSession(new Date('2026-11-24T10:00:00Z'));
  assert.equal(stale(s, now), false, 'an open session is never put away');
  s.ended = true;
  assert.equal(stale(s, now), true);
});

test('the first card arrives in the action, the rest are prepared ahead, and the session ends with Keep going', async () => {
  const box = sandbox();
  let calls = 0;
  const j = openJournal(box.path, {
    ...demo,
    tutor: async (ctx) => (ctx.trigger === 'practice' ? (calls++, recallCard()) : demoTutor(ctx)),
  });
  try {
    await j.act({ id: randomUUID(), type: 'chat', message: '我想去外面透透气。', source: '' });
    let s = await j.act({ id: randomUUID(), type: 'practice', mode: 'Daily mix' });
    assert.ok(s.practice.card, 'the first card is in the response');
    assert.equal(calls, 1, 'one model call before the first card');
    await settle(j);
    s = j.get();
    assert.equal(s.practice.session?.ready, 2);
    assert.equal(calls, 3);
    const first = s.practice.card!;
    await j.act({ id: randomUUID(), type: 'answer', cardId: first.id, answer: '也' });
    // Nearly all the session's time is spent, and this card has been up for half a minute.
    body(box.path, (b) => {
      b.practice.session.spent = SESSION_SECONDS - 20;
      b.practice.session.shownAt = new Date(Date.now() - 30_000).toISOString();
    });
    assert.equal(j.get().practice.session?.last, true, 'the learner can see this card finishes the session');
    s = await j.act({ id: randomUUID(), type: 'next', cardId: first.id });
    assert.equal(s.practice.done, true);
    assert.equal(s.practice.card, null);
    assert.equal(s.practice.session?.ended, true);
    assert.equal(s.practice.session?.finished, 1);
    await settle(j);
    assert.equal(calls, 3, 'an ended session prepares nothing more');
    assert.equal(s.practice.session?.ready, 2, 'the cards already prepared wait for Keep going');
    // Practice without continue starts a fresh session, taking the cards already prepared.
    s = await j.act({ id: randomUUID(), type: 'practice', mode: 'Daily mix' });
    assert.equal(s.practice.session?.ended, false, 'without continue, a finished session starts afresh');
    assert.equal(s.practice.session?.finished, 0);
    body(box.path, (b) => (b.practice.session.spent = SESSION_SECONDS + 20));
    const current = j.get().practice.card!;
    await j.act({ id: randomUUID(), type: 'answer', cardId: current.id, answer: '也' });
    s = await j.act({ id: randomUUID(), type: 'next', cardId: current.id });
    assert.equal(s.practice.session?.ended, true);
    s = await j.act({ id: randomUUID(), type: 'practice', mode: 'Daily mix', continue: true });
    assert.equal(s.practice.session?.ended, false);
    assert.equal(s.practice.session?.budgetMinutes, 15, 'Keep going adds five minutes past what was spent');
    assert.ok(s.practice.card, 'a card prepared earlier is in front of the learner at once');
    await settle(j);
    assert.equal(j.get().practice.session?.ready, 2);
  } finally {
    j.close();
    box.done();
  }
});

test('a card prepared in the background never overwrites an answer given meanwhile, and reaches a waiting learner', async () => {
  const box = sandbox();
  let release!: () => void;
  let gate = Promise.resolve();
  const j = openJournal(box.path, {
    ...demo,
    tutor: async (ctx) => {
      if (ctx.trigger !== 'practice') return demoTutor(ctx);
      await gate;
      return recallCard('Gate');
    },
  });
  try {
    await j.act({ id: randomUUID(), type: 'chat', message: '我想去外面透透气。', source: '' });
    gate = new Promise<void>((r) => (release = r));
    const opening = j.act({ id: randomUUID(), type: 'practice', mode: 'Daily mix' });
    release();
    let s = await opening;
    const first = s.practice.card!;
    // The worker is now preparing the next card behind a closed gate.
    gate = new Promise<void>((r) => (release = r));
    await new Promise((r) => setTimeout(r, 30));
    assert.equal(j.busy(), true);
    await j.act({ id: randomUUID(), type: 'answer', cardId: first.id, answer: '又' });
    s = await j.act({ id: randomUUID(), type: 'next', cardId: first.id });
    assert.equal(s.practice.card, null);
    assert.equal(s.practice.session?.waiting, true, 'the learner waits calmly for the next card');
    assert.equal(s.practice.done, false);
    release();
    await settle(j);
    s = j.get();
    assert.equal(s.attempts.length, 1, 'the answer given during generation survives');
    assert.equal(s.attempts[0].answer, '又');
    assert.ok(s.practice.card, 'the prepared card reaches the waiting learner');
    assert.equal(s.practice.session?.waiting, false);
    assert.ok(body(box.path).practice.session.shownAt, 'its time counts from when it appeared');
    const answers = events(new DatabaseSync(box.path, { readOnly: true })).filter((e) => e.kind === 'answer');
    assert.equal(answers.length, 1, 'the answer event is in the record');

    // A card prepared for a session the learner has left is dropped.
    gate = new Promise<void>((r) => (release = r));
    const current = s.practice.card!;
    await j.act({ id: randomUUID(), type: 'answer', cardId: current.id, answer: '也' });
    await j.act({ id: randomUUID(), type: 'next', cardId: current.id });
    await new Promise((r) => setTimeout(r, 30));
    await j.act({ id: randomUUID(), type: 'practice', mode: 'Past mistakes' });
    const pastCards = body(box.path).practice.cards.length;
    release();
    await settle(j);
    assert.equal(body(box.path).practice.mode, 'Past mistakes');
    assert.equal(body(box.path).practice.cards.length, pastCards);
  } finally {
    j.close();
    box.done();
  }
});

test('failing generation stops the session instead of trapping it, and Keep going tries again', async () => {
  const box = sandbox();
  let failing = false;
  const j = openJournal(box.path, {
    ...demo,
    tutor: async (ctx) => {
      if (ctx.trigger !== 'practice') return demoTutor(ctx);
      if (failing) throw new Error('offline');
      return recallCard();
    },
  });
  try {
    await j.act({ id: randomUUID(), type: 'chat', message: '我想去外面透透气。', source: '' });
    failing = true;
    let s = await j.act({ id: randomUUID(), type: 'practice', mode: 'Daily mix' });
    assert.equal(s.practice.card, null);
    await settle(j);
    s = j.get();
    assert.equal(s.practice.session?.stopped, 'failed');
    assert.equal(s.practice.done, true, 'the learner sees an end state, not an endless wait');
    assert.match(s.notice, /could not prepare/);
    const stopped = body(box.path).practice.session;
    assert.deepEqual(stopped.errors?.map((e) => e.error), ['Error: offline', 'Error: offline'], 'each failure keeps its reason');
    assert.ok(stopped.errors?.every((e) => !Number.isNaN(Date.parse(e.at))));
    failing = false;
    s = await j.act({ id: randomUUID(), type: 'practice', mode: 'Daily mix', continue: true });
    assert.ok(s.practice.card);
    assert.equal(s.practice.session?.stopped, null);
    assert.equal(body(box.path).practice.session.budget, SESSION_SECONDS, 'Try again resumes without adding time');
    assert.equal(body(box.path).practice.session.id, stopped.id, 'the same session continues');
  } finally {
    j.close();
    box.done();
  }
});

const hosted = (over: Partial<HostedExport['words'][number]> & { hanzi: string }): HostedExport['words'][number] => ({
  pinyin: null, meaning: null, mode: 'practice', inStash: true, dismissedAt: null, addedAt: null, lastPractisedAt: null,
  dueAt: null, intervalHours: null, attempts: 0, incorrect: 0, lastIncorrectAt: null, recentMistakes: [], ...over,
});

test('each card carries its purpose, a new word gets a lesson, and a recent weakness opens with a sentence', async () => {
  const box = sandbox();
  const db = new DatabaseSync(box.path);
  importHosted(db, {
    exportedAt: '2026-11-20T00:00:00.000Z',
    learner: 'test',
    words: [
      hosted({ hanzi: '分心', meaning: 'be distracted', dueAt: '2026-11-01T00:00:00.000Z', intervalHours: 240, attempts: 6, incorrect: 2 }),
      hosted({ hanzi: '修复', meaning: 'restore', dueAt: '2026-11-01T00:00:00.000Z', intervalHours: 240, attempts: 4, incorrect: 1 }),
    ],
  });
  db.close();
  const asked: { form: string; message: string; forms?: string[] }[] = [];
  const j = openJournal(box.path, {
    ...demo,
    tutor: async (ctx) => {
      if (ctx.trigger !== 'practice') return demoTutor(ctx);
      asked.push({ form: ctx.source.match(/^Target: (\S+)/)?.[1] ?? 'material', message: ctx.message, forms: ctx.exerciseForms });
      return recallCard();
    },
  });
  try {
    // 分心 becomes a weakness from the learner's own Chinese; 透透气 is saved and never taught.
    await j.act({ id: randomUUID(), type: 'chat', message: '我在图书馆老是 get distracted。', source: '' });
    await j.act({ id: randomUUID(), type: 'reflect', source: '' });
    await j.act({ id: randomUUID(), type: 'addWord', text: '透透气', context: '图书馆太闷了' });
    await settle(j);
    const ranked = Object.fromEntries(j.priority().map((r) => [r.target.form, r.purpose]));
    assert.deepEqual(ranked, { 分心: 'weakness', 透透气: 'teach', 修复: 'review' });
    await j.act({ id: randomUUID(), type: 'practice', mode: 'Daily mix' });
    await settle(j);
    const cards = body(box.path).practice.cards;
    assert.deepEqual(
      cards.map((c) => [c.targets?.[0], c.purpose]),
      [['分心', 'weakness'], ['透透气', 'teach'], ['修复', 'review']],
    );
    assert.ok(cards[1].teaching?.length, 'the new word is taught in beats');
    assert.equal((cards[1] as { kind?: string }).kind, 'lesson', 'and asked nothing on its lesson card');
    const message = Object.fromEntries(asked.map((a) => [a.form, a.message]));
    assert.equal((cards[0] as { kind?: string }).kind, 'refresh');
    assert.equal(message['分心'], undefined, 'the refresh pair is generated together');
    assert.equal(message['透透气'], undefined, 'no exercise is generated with the lesson');
    assert.match(message["修复"], /recall exercise/);
    for (const a of asked.filter((x) => x.form !== 'material')) assert.deepEqual(a.forms, ['recall'], a.form + ' may only be recalled');
  } finally {
    j.close();
    box.done();
  }
});

test('only safe prompt and teaching text can be looked up until a practice answer is revealed', async () => {
  const box = sandbox();
  try {
    await buildFixture(box.path);
    body(box.path, s => Object.assign(s.practice.cards[0], {
      kind: 'recall', choices: [], prompt: '朋友喊：“快＿＿！”', answer: '过来吃', accepted: ['過來吃。'],
      teaching: [{ id: 'intro', parts: [
        { kind: 'chinese', text: '门开了。' }, { kind: 'note', text: '“过来吃” invites someone over.' },
        { kind: 'chinese', text: '過 來 吃！' },
      ] }],
    }));
    const j = openJournal(box.path, demo);
    try {
      const card = j.get().practice.card!;
      assert.deepEqual(card.lookupParts, ['prompt', 'teaching-0-0']);
      assert.ok(!('answer' in card) && !('accepted' in card));
      const result = await j.act({ type: 'reveal', id: randomUUID(), cardId: card.id });
      assert.equal(result.practice.card!.lookupParts, undefined);
      assert.ok(result.practice.result!.feedback.includes('过来吃'));
      await settle(j);
    } finally { j.close(); }
    body(box.path, s => {
      Object.assign(s.practice, { result: null });
      Object.assign(s.practice.cards[0], { prompt: '请他说「過來吃」。' });
    });
    const resumed = openJournal(box.path, demo);
    try { assert.deepEqual(resumed.get().practice.card!.lookupParts, ['teaching-0-0']); }
    finally { resumed.close(); }
  } finally { box.done(); }
});

test('a Chinese comprehension cue opens for lookup after the learner chooses its English meaning', async t => {
  const box = sandbox();
  t.after(box.done);
  await buildFixture(box.path);
  const exercise = catalogue.find(card => card.id === 'step-out')!;
  body(box.path, s => Object.assign(s.practice.cards[0], exercise));
  const journal = openJournal(box.path, demo);
  try {
    assert.deepEqual(journal.get().practice.card?.lookupParts, []);
    const answered = await journal.act({ type: 'answer', cardId: exercise.id, answer: exercise.answer, id: randomUUID() });
    assert.equal(answered.practice.result?.correct, true);
    assert.equal(answered.practice.card!.lookupParts, undefined);
    await settle(journal);
  } finally { journal.close(); }
});

test('revealed practice answer supplies the target reading, a catalog fallback, or no cue', async () => {
  const box = sandbox();
  await buildFixture(box.path);
  const catalog = new Map([['分心', 'unexpected fallback'], ['回家', 'huíjiā']]);
  try {
    for (const [form, pinyin] of [['分心', 'fēn xīn'], ['回家', 'huíjiā'], ['未收录词', undefined]] as const) {
      body(box.path, s => {
        // Revisit the fixture's unanswered opener with a different expected expression.
        Object.assign(s.practice, { result: null });
        Object.assign(s.practice.cards[0], { kind: 'recall', answer: form, choices: [], targets: [form], savedWordId: undefined });
      });
      const j = openJournal(box.path, demo, undefined, undefined, () => word => catalog.get(word));
      try {
        const card = j.get().practice.card!;
        assert.equal(card.answerReading, undefined);
        const id = randomUUID();
        const state = await j.act({ type: 'reveal', id, cardId: card.id });
        const reading = state.practice.card?.answerReading;
        if (pinyin) {
          assert.equal(reading?.form, form);
          assert.equal(reading?.pinyin.replaceAll(' ', ''), pinyin.replaceAll(' ', ''));
        } else assert.equal(reading, undefined);
        assert.deepEqual(state.attempts.find(a => a.id === id)?.card.answerReading, reading);
        await settle(j);
      } finally { j.close(); }
    }
  } finally { box.done(); }
});

for (const choice of ['remembered', 'refreshed'] as const) {
  test(`fixture refresh: ${choice} records help, then the later recall supplies the evidence`, async () => {
    const box = sandbox();
    await buildFixture(box.path);
    let j = openJournal(box.path, demo);
    const db = new DatabaseSync(box.path, { readOnly: true });
    try {
      // The fixture starts with the learner’s queued personal exercise.
      const queued = j.get().practice.card!;
      await j.act({ id: randomUUID(), type: 'answer', cardId: queued.id, answer: queued.choices[0] });
      await j.act({ id: randomUUID(), type: 'next', cardId: queued.id });
      await settle(j);
      const opening = j.get().practice.card!;
      assert.equal(opening.kind, 'refresh');
      assert.match(opening.prompt, /分心/);
      assert.equal(opening.refresher, undefined);
      assert.equal(opening.answerReading, undefined);
      await assert.rejects(j.act({ id: randomUUID(), type: 'next', cardId: opening.id }), /Choose how much help/);
      const at = new Date();
      const before = j.priority(at).find(r => r.target.form === '分心');
      assert.ok(before?.refresh);
      const action = { id: randomUUID(), type: 'refreshChoice' as const, cardId: opening.id, choice };
      await j.act(action);
      await j.act(action);
      assert.deepEqual(j.priority(at).find(r => r.target.form === '分心'), before);
      const openings = events(db).filter(e => e.kind === 'refresh');
      assert.deepEqual(openings.map(e => [e.ref, e.targets, e.context.choice]), [[opening.id, ['分心'], choice]]);
      assert.ok(!judgments(db).some(x => x.eventId === action.id));

      // Reopen the same fixture with its existing session, including any help on screen.
      await settle(j);
      j.close();
      j = openJournal(box.path, demo);
      if (choice === 'refreshed') {
        const note = j.get().practice.card!.refresher!;
        assert.match(note.note, /^分心/);
        assert.doesNotMatch(note.note, /fēn/i);
        assert.deepEqual(j.get().practice.card!.answerReading, { form: '分心', pinyin: 'fēnxīn' });
        assert.match(note.callback, /在图书馆.*get distracted/);
        await assert.rejects(j.act({ ...action, id: randomUUID() }), /not waiting/);
        await j.act({ id: randomUUID(), type: 'next', cardId: opening.id });
      }
      for (let i = 0; i < 2; i++) await finishFixtureCard(j, box.path);
      const recall = j.get().practice.card!;
      assert.equal(recall.kind, 'recall');
      assert.doesNotMatch(recall.prompt, /分心/);
      assert.notEqual(recall.prompt, opening.prompt);
      assert.equal(recall.answerReading, undefined);
      const id = randomUUID();
      const correct = choice === 'remembered';
      const state = await j.act({ id, type: 'answer', cardId: recall.id, answer: correct ? '分心' : '不知道' });
      assert.equal(state.practice.result?.correct, correct);
      const explanation = state.attempts.find(a => a.id === id)!.card.explanation;
      assert.equal(state.practice.result?.feedback, correct ? '分心'
        : '分心 · ' + explanation + '\nThink of 分心 as your attention splitting between two things.');
      assert.equal(state.practice.card?.answerReading?.form, '分心');
      assert.match(state.practice.card!.answerReading!.pinyin, /^fēn\s*xīn$/u);
      assert.deepEqual(state.attempts.find(a => a.id === id)?.card.answerReading, state.practice.card?.answerReading);
      const event = eventById(db, id)!;
      assert.deepEqual([event.kind, event.ref, event.context.followUpTo, event.targets, event.context.correct],
        ['answer', recall.id, opening.id, ['分心'], correct]);
      assert.deepEqual(judgments(db).filter(x => x.eventId === id).map(x => [x.source, x.body]),
        [['rule:recall-v1', { correct, targets: ['分心'] }]]);
      assert.equal(body(box.path).practice.cards.filter(c => (c as { followUpTo?: string }).followUpTo === opening.id).length, 1);
      if (!correct) {
        body(box.path, b => {
          b.practice.session.spent = SESSION_SECONDS - 1;
          b.practice.session.shownAt = new Date(Date.now() - 5000).toISOString();
        });
        await j.act({ id: randomUUID(), type: 'next', cardId: recall.id });
        // Other outstanding fixture work can also finish while the box is spent.
        for (let i = 0; i < 8 && j.get().practice.card?.prompt !== recall.prompt; i++)
          await finishFixtureCard(j, box.path);
        const retry = j.get().practice.card!;
        assert.equal(retry.prompt, recall.prompt);
        assert.deepEqual(j.get().practice.skipItems, [{ form: '分心', attemptId: id }]);
        const done = randomUUID();
        assert.equal((await j.act({ id: done, type: 'answer', cardId: retry.id, answer: '分心' })).practice.result?.correct, true);
        assert.equal(eventById(db, done)?.context.sourceAnswerId, id);
      }
    } finally {
      db.close();
      j.close();
      box.done();
    }
  });
}

/** Move through the fixture using the reference reply for incidental cards. */
async function finishFixtureCard(j: Journal, path: string) {
  const card = j.get().practice.card!;
  if (card.kind === 'lesson') await j.act({ id: randomUUID(), type: 'next', cardId: card.id });
  else if (card.kind === 'refresh') await j.act({ id: randomUUID(), type: 'refreshChoice', cardId: card.id, choice: 'remembered' });
  else if (card.kind === 'reminder') await answerAndNext(j, "I've got this");
  else await answerAndNext(j, body(path).practice.cards.find(c => c.id === card.id)!.answer);
  await settle(j);
}

const marriageCard = {
  kind: 'recall' as const, prompt: 'At a wedding, wish the couple a long life together.',
  answer: '白首偕老', accepted: ['白头偕老'], choices: [], explanation: '白首偕老 wishes a couple a lifetime together.',
};

for (const answer of [marriageCard.answer, ...marriageCard.accepted]) {
  test('a revealed recall returns after two cards on each miss and closes on ' + answer, async () => {
    const box = sandbox();
    const j = openJournal(box.path, { ...demo, tutor: async ctx => {
      if (ctx.trigger === 'practice') return recallCard();
      if (ctx.trigger === 'ask') return { reply: 'Queued.', action: {
        kind: 'practice', title: 'Wedding wishes', detail: 'At a wedding', exercise: marriageCard,
      } };
      return demoTutor(ctx);
    } });
    const db = new DatabaseSync(box.path, { readOnly: true });
    try {
      await j.act({ id: randomUUID(), type: 'tutor', message: 'Queue a wedding wish.', surface: 'home', source: '' });
      const original = (await j.act({ id: randomUUID(), type: 'practice', mode: 'Daily mix' })).practice.card!;
      assert.equal(original.prompt, marriageCard.prompt);
      await settle(j);
      const origin = randomUUID();
      const reveal = await j.act({ id: origin, type: 'reveal', cardId: original.id });
      assert.deepEqual(reveal.practice.skipItems, [{ form: marriageCard.answer, attemptId: origin }]);
      let card = original;
      for (const [typed, correct] of [['不知道', false], [answer, true]] as const) {
        await j.act({ id: randomUUID(), type: 'next', cardId: card.id });
        for (let i = 0; i < 2; i++) {
          await settle(j);
          assert.notEqual(j.get().practice.card?.prompt, original.prompt);
          await finishFixtureCard(j, box.path);
        }
        card = j.get().practice.card!;
        assert.equal(card.prompt, original.prompt);
        assert.deepEqual(j.get().practice.skipItems, [{ form: marriageCard.answer, attemptId: origin }]);
        const id = randomUUID();
        const response = await j.act({ id, type: 'answer', cardId: card.id, answer: typed });
        assert.equal(response.practice.result?.correct, correct);
        const event = eventById(db, id)!;
        assert.deepEqual([event.kind, event.text, event.context.sourceAnswerId, event.context.accepted],
          ['answer', typed, origin, marriageCard.accepted]);
      }
      body(box.path, b => { b.practice.session.spent = SESSION_SECONDS; });
      const end = await j.act({ id: randomUUID(), type: 'next', cardId: card.id });
      assert.equal(end.practice.session?.ended, true, 'an accepted recall clears the final open expression');
      assert.equal(end.practice.card, null);
    } finally {
      db.close();
      j.close();
      box.done();
    }
  });
}

test('skipping on a result preserves the reveal and suppresses the expression until learner midnight', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-11-28T04:55:00Z') });
  const box = sandbox();
  let j = openJournal(box.path, demo);
  const db = new DatabaseSync(box.path, { readOnly: true });
  try {
    await j.act({ type: 'timeZone', id: randomUUID(), timeZone: 'America/New_York' });
    const { practice } = await j.act({ id: randomUUID(), type: 'practice', mode: 'Daily mix' });
    const card = practice.card!;
    assert.equal(card.kind, 'choice');
    // A personal recall of the same expression is already in the prepared deck.
    const otherCue = 'Restore damaged sound recordings.';
    body(box.path, b => Object.assign(b.practice.cards[1], {
      kind: 'recall', prompt: otherCue, answer: '修复', targets: ['修复'], choices: [],
    }));
    const id = randomUUID();
    await j.act({ id, type: 'reveal', cardId: card.id });
    await settle(j);
    const original = eventById(db, id);
    const originalAttempt = j.get().attempts.at(-1);
    const skip = { type: 'skipForToday' as const, id: randomUUID(), cardId: card.id, attemptId: id, form: '修复' };
    const after = await j.act(skip);
    assert.deepEqual(after.practice.skipItems, []);
    assert.equal(after.practice.card?.id, card.id, 'the result stays on screen');
    assert.deepEqual(after.attempts.at(-1), originalAttempt);
    assert.deepEqual(eventById(db, id), original);
    await j.act(skip);
    const skipped = events(db).filter(e => e.kind === 'skip');
    assert.deepEqual(skipped.map(e => [e.ref, e.targets]), [[id, ['修复']]]);
    assert.equal(events(db).some(e => e.kind === 'flag'), false);
    assert.equal(judgments(db).some(judgment => judgment.eventId === skip.id), false);
    j.close();
    j = openJournal(box.path, demo);
    t.mock.timers.setTime(Date.parse('2026-11-28T04:59:59Z'));
    const next = await j.act({ type: 'next', cardId: card.id, id: randomUUID() });
    assert.ok(next.practice.card);
    assert.notEqual(next.practice.card.prompt, otherCue, 'a different exercise on the skipped expression is also withheld');
    body(box.path, b => { b.practice.session.spent = SESSION_SECONDS; });
    await finishFixtureCard(j, box.path);
    assert.equal(j.get().practice.session?.ended, true, 'the skipped retry cannot hold the session open');
    const today = await j.act({ id: randomUUID(), type: 'practice', mode: 'Past mistakes' });
    assert.equal(today.practice.card, null, 'today’s skip also applies to replaying the choice');
    t.mock.timers.setTime(Date.parse('2026-11-28T05:00:00Z'));
    const tomorrow = await j.act({ id: randomUUID(), type: 'practice', mode: 'Past mistakes' });
    assert.equal(tomorrow.practice.card?.id, card.id, 'the original miss is eligible on the next learner day');
    assert.equal(tomorrow.attempts.find(attempt => attempt.id === id)?.flagged, undefined);
  } finally {
    db.close();
    j.close();
    box.done();
  }
});

test('Daily mix defers a queued cue for an accepted spelling until the next learner day', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-11-28T04:55:00Z') });
  const box = sandbox();
  const j = openJournal(box.path, { ...demo, tutor: async ctx => {
    if (ctx.trigger !== 'ask') return demoTutor(ctx);
    const exercise = ctx.message === 'Another wedding cue'
      ? { ...marriageCard, prompt: 'Write a wish for the newlyweds.', answer: '白头偕老', accepted: [] } : marriageCard;
    return { reply: 'Queued.', action: { kind: 'practice', title: 'Wedding wish', detail: 'For a couple.', exercise } };
  } });
  const start = (mode: 'Daily mix' | 'Past mistakes') => j.act({ type: 'practice', id: randomUUID(), mode });
  const queue = (message: string) => j.act({ type: 'tutor', id: randomUUID(), message, surface: 'home', source: '' });
  try {
    await j.act({ type: 'timeZone', id: randomUUID(), timeZone: 'America/New_York' });
    await queue('First wedding cue');
    const cardId = (await start('Daily mix')).practice.card!.id;
    const attemptId = randomUUID();
    await j.act({ type: 'reveal', id: attemptId, cardId });
    await j.act({ type: 'skipForToday', id: randomUUID(), cardId, attemptId, form: '白首偕老' });
    await start('Past mistakes');
    await queue('Another wedding cue');
    await start('Daily mix');
    await settle(j);
    assert.ok(body(box.path).practice.cards.every(c => c.answer !== '白头偕老'));
    await start('Past mistakes');
    t.mock.timers.setTime(Date.parse('2026-11-28T05:00:00Z'));
    const tomorrow = await start('Daily mix');
    assert.equal(tomorrow.practice.card?.prompt, 'Write a wish for the newlyweds.');
    await settle(j);
  } finally {
    j.close();
    box.done();
  }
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
    const callbacks = events(db).filter(e => e.kind === 'callback');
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
    assert.match(recall.prompt, /Dinner/);
    assert.doesNotMatch(recall.prompt, /过来吃|過來吃|鸟/);
    calls.length = 0;
    const miss = { id: randomUUID(), type: 'answer' as const, cardId: recall.id, answer: '过来喂' };
    const missed = await j.act(miss);
    assert.equal(missed.practice.result?.correct, false);
    const savedExplanation = missed.attempts.find(a => a.id === miss.id)!.card.explanation;
    assert.ok(missed.practice.result.feedback.includes(savedExplanation));
    const event = eventById(db, miss.id)!;
    assert.deepEqual([event.kind, event.ref, event.context.followUpTo, event.context.sourceAnswerId, event.targets, event.context.correct],
      ['answer', recall.id, opener.id, answer.id, ['过来吃'], false]);
    assert.deepEqual(judgments(db).filter(x => x.eventId === miss.id).map(x => [x.source, x.body]),
      [['rule:recall-v1', { correct: false, targets: ['过来吃'] }]]);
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
    assert.deepEqual(calls, [], 'missing and revealing the callback reuse its prepared content');
    body(box.path, b => {
      b.practice.session.spent = SESSION_SECONDS - 1;
      b.practice.session.shownAt = new Date(Date.now() - 5000).toISOString();
    });
    await j.act({ id: randomUUID(), type: 'next', cardId: repeated.id });
    for (let i = 0; i < 8 && j.get().practice.card?.prompt !== recall.prompt; i++)
      await finishFixtureCard(j, box.path);
    const last = j.get().practice.card!;
    assert.equal(last.prompt, recall.prompt, 'the revealed callback remains open past the box');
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
    assert.equal(events(db).filter(e => e.kind === 'callback').length, 1);
  } finally {
    db.close();
    j.close();
    box.done();
  }
});

for (const firstCloser of ['retry', 'callback'] as const) {
  test(`a choice ${firstCloser}, a refresh and a second miss with a correction all survive reload and finish past the box`, async () => {
    const box = sandbox();
    let release!: () => void;
    let started!: () => void;
    const preparing = new Promise<void>(resolve => { started = resolve; });
    const gate = new Promise<void>(resolve => { release = resolve; });
    let refreshCalls = 0;
    let practiceCalls = 0;
    const availability: boolean[] = [];
    const backend = { ...demo, tutor: async (ctx: TurnContext): Promise<TutorResult> => {
      if (ctx.trigger === 'refresh' && ++refreshCalls === 1) {
        started();
        await gate;
      }
      if (ctx.trigger === 'practice') {
        practiceCalls++;
        return recallCard();
      }
      if (ctx.trigger === 'miss') {
        availability.push(!!ctx.callbackAvailable);
        if (ctx.message === '才刚' && firstCloser === 'retry') return { reply: '只是 describes merely doing something.' };
        if (ctx.message === '才刚') return { reply: '只是 describes merely doing something.', callback: {
          form: '只是', reason: 'Clarify what “only” limits.',
          recall: { prompt: 'In a shop: 我____看看。 (“just browsing”)', accepted: [], explanation: '只是 limits what you came to do.' },
        } };
        return { reply: '又 means “again”.', callback: {
          form: '又', reason: 'The learner confused “also” and “again”.',
          recall: { prompt: 'The same visitor returned. 他____来了。 (“again”)', accepted: [], explanation: '又 marks repetition.' },
        } };
      }
      return demoTutor(ctx);
    } };
    let j = openJournal(box.path, backend);
    const db = new DatabaseSync(box.path, { readOnly: true });
    try {
      await j.act({ id: randomUUID(), type: 'chat', message: '我老是 get distracted。', source: '' });
      await j.act({ id: randomUUID(), type: 'reflect', source: '' });
      await j.act({ id: randomUUID(), type: 'tutor', message: 'Queue practice for 只是', surface: 'home', source: '' });
      await settle(j);
      const session = await j.act({ id: randomUUID(), type: 'practice', mode: 'Daily mix' });
      const opener = session.practice.card!;
      assert.equal(opener.kind, 'choice');
      await preparing;
      const firstMiss = randomUUID();
      const corrected = await j.act({ id: firstMiss, type: 'answer', cardId: opener.id, answer: '才刚' });
      assert.deepEqual(corrected.practice.skipItems, [{ attemptId: firstMiss, form: '只是' }]);
      release();
      await settle(j);
      const refresh = (await j.act({ id: randomUUID(), type: 'next', cardId: opener.id })).practice.card!;
      assert.equal(refresh.kind, 'refresh', 'the refresh prepared during feedback is still offered');
      const next = await j.act({ id: randomUUID(), type: 'refreshChoice', cardId: refresh.id, choice: 'remembered' });
      const material = next.practice.card!;
      assert.equal(material.kind, 'recall');
      const secondMiss = randomUUID();
      const result = await j.act({ id: secondMiss, type: 'answer', cardId: material.id, answer: '又' });
      assert.deepEqual(result.practice.skipItems.map(item => item.form).sort(), ['也', '又'].sort());
      assert.deepEqual(availability, [true, true], 'feedback can open a different correction while a refresh is open');
      assert.deepEqual(events(db).filter(e => e.kind === 'callback').map(e => e.ref),
        firstCloser === 'retry' ? [secondMiss] : [firstMiss, secondMiss]);
      await settle(j);
      j.close();
      j = openJournal(box.path, backend);
      assert.deepEqual(j.get().practice.skipItems, result.practice.skipItems);
      // Advancing from this result spends the rest of the budget.
      body(box.path, b => {
        b.practice.session.spent = SESSION_SECONDS - 1;
        b.practice.session.shownAt = new Date(Date.now() - 5000).toISOString();
      });
      const prepared = [practiceCalls, refreshCalls];
      await j.act({ id: randomUUID(), type: 'next', cardId: material.id });
      const owed = new Set(['只是', '分心', '也', '又']);
      while (owed.size) {
        const card = j.get().practice.card!;
        const form = body(box.path).practice.cards.find(c => c.id === card.id)!.answer;
        assert.ok(owed.delete(form), 'exactly one closer for ' + form);
        if (form === '只是' && firstCloser === 'retry') {
          assert.equal(card.kind, 'choice');
          assert.equal(card.prompt, opener.prompt);
          assert.deepEqual(card.choices, opener.choices);
        } else assert.equal(card.kind, 'recall', 'no opening or unrelated material past the budget');
        if (form === '只是' && firstCloser === 'callback')
          assert.match(card.prompt, /just browsing/, 'the callback serves as the retry of the missed choice');
        if (form === '也') assert.equal(card.prompt, material.prompt, 'the other correction leaves the original retry open');
        if (form === '又') {
          const before = j.get().attempts;
          const skipped = await j.act({ id: randomUUID(), type: 'skipForToday', cardId: card.id, form, attemptId: secondMiss });
          assert.deepEqual(skipped.attempts, before, 'skipping an unanswered callback records no attempt');
          assert.equal(events(db).find(e => e.kind === 'skip')?.ref, secondMiss);
        } else await answerAndNext(j, form);
        await settle(j);
      }
      assert.equal(j.get().practice.session?.ended, true);
      assert.equal(j.get().practice.card, null);
      assert.equal(events(db).filter(e => e.kind === 'refresh').length, 1);
      assert.deepEqual([practiceCalls, refreshCalls], prepared, 'the four closers required no more card generation');
      assert.equal(result.attempts.find(a => a.id === firstMiss)?.card.followUp, undefined);
    } finally {
      release();
      db.close();
      j.close();
      box.done();
    }
  });
}

test('a second corrected reply can skip the original callback through an accepted spelling', async () => {
  const box = sandbox();
  const j = openJournal(box.path, { ...demo, tutor: async ctx => {
    if (ctx.trigger === 'ask') return { reply: 'Queued.', action: {
      kind: 'practice', title: 'An invitation', detail: 'Invite someone to eat.',
      exercise: { kind: 'open', prompt: ctx.message, accepted: [], choices: [], answer: '快过来吃吧。', explanation: 'Invite a guest to the table.' },
    } };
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
    for (const message of ['Call your guests to dinner.', 'Invite your cousins to lunch.'])
      await j.act({ type: 'tutor', id: randomUUID(), message, surface: 'home', source: '' });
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
    assert.deepEqual(alsoCorrected.practice.skipItems, [item], 'both results refer to the same open expression');
    assert.deepEqual(events(db).filter(e => e.kind === 'callback').map(e => e.ref), [first]);
    await j.act({ type: 'skipForToday', id: randomUUID(), cardId: other.id, ...item });
    assert.deepEqual(events(db).filter(e => e.kind === 'skip').map(e => e.ref), [first]);
    body(box.path, b => { b.practice.session.spent = SESSION_SECONDS; });
    const ended = await j.act({ type: 'next', id: randomUUID(), cardId: other.id });
    assert.equal(ended.practice.session?.ended, true);
  } finally {
    db.close();
    j.close();
    box.done();
  }
});

test('a standalone correction can earn a callback on a later attempt at the same card', async () => {
  const box = sandbox();
  let revisit = false;
  const j = openJournal(box.path, { ...demo, tutor: async ctx => {
    if (ctx.trigger !== 'miss') return demoTutor(ctx);
    return { reply: '修复 is the usual verb for restoring damaged data.', callback: revisit ? {
      form: '修复', reason: 'The same verb can describe restoring a work of art.',
      recall: { prompt: 'A painting has water damage. 博物馆请人____这幅画。 (“restore the painting”)',
        accepted: ['修復'], explanation: '修复 describes the restoration work.' },
    } : null };
  } });
  const db = new DatabaseSync(box.path, { readOnly: true });
  try {
    const start = await j.act({ id: randomUUID(), type: 'practice', mode: 'Daily mix' });
    const cardId = start.practice.card!.id;
    const miss = { type: 'answer' as const, cardId, answer: '修理' };
    const first = await j.act({ ...miss, id: randomUUID() });
    assert.equal(first.practice.result?.correct, false);
    assert.match(first.practice.result!.feedback, /修复 is the usual verb/);
    assert.equal(events(db).some(e => e.kind === 'callback'), false);

    revisit = true;
    const replay = await j.act({ id: randomUUID(), type: 'practice', mode: 'Past mistakes' });
    assert.equal(replay.practice.card!.id, cardId);
    const answerId = randomUUID();
    await j.act({ ...miss, id: answerId });
    const next = await j.act({ type: 'next', cardId, id: randomUUID() });
    assert.match(next.practice.card!.prompt, /painting/, 'the fixed replay deck ran out of intervening cards');
    const revealed = randomUUID();
    await j.act({ type: 'reveal', cardId: next.practice.card!.id, id: revealed });
    assert.deepEqual(eventById(db, revealed)?.context.sourceAnswerId, answerId);
    assert.deepEqual(eventById(db, revealed)?.context.outcome, 'revealed');
    assert.deepEqual(events(db).filter(e => e.kind === 'callback').map(e => e.ref), [answerId]);
    await settle(j);
  } finally {
    db.close();
    j.close();
    box.done();
  }
});

test('a second refresh opens while the first still needs its recall', async () => {
  const box = sandbox();
  const j = openJournal(box.path, { ...demo, tutor: async ctx =>
    ctx.trigger === 'practice' ? { reply: '', action: null } : demoTutor(ctx) });
  try {
    await j.act({ id: randomUUID(), type: 'chat', message: '我看书时总是 get distracted，想出门呼吸 fresh air。', source: '' });
    await j.act({ id: randomUUID(), type: 'reflect', source: '' });
    await settle(j);
    await j.act({ id: randomUUID(), type: 'practice', mode: 'Daily mix' });
    await settle(j);
    const first = j.get().practice.card!;
    assert.equal(first.kind, 'refresh');
    const second = (await j.act({ id: randomUUID(), type: 'refreshChoice', cardId: first.id, choice: 'remembered' })).practice.card!;
    assert.equal(second.kind, 'refresh');
    assert.notEqual(second.prompt, first.prompt);
    await j.act({ id: randomUUID(), type: 'refreshChoice', cardId: second.id, choice: 'remembered' });
    const owed = new Set(['分心', '透透气']);
    for (let i = 0; i < 2; i++) {
      await settle(j);
      const card = j.get().practice.card!;
      assert.equal(card.kind, 'recall');
      const form = body(box.path).practice.cards.find(c => c.id === card.id)!.answer;
      assert.ok(owed.delete(form), 'each recall closes its own refresh');
      await answerAndNext(j, form);
    }
    assert.equal(owed.size, 0);
  } finally {
    j.close();
    box.done();
  }
});

test('an expiring box delivers the reserved recall even when other card generation has stopped', async () => {
  const box = sandbox();
  const j = openJournal(box.path, { ...demo, tutor: async ctx => {
    if (ctx.trigger === 'practice') throw new Error('no more material');
    return demoTutor(ctx);
  } });
  try {
    await j.act({ id: randomUUID(), type: 'chat', message: '我老是 get distracted。', source: '' });
    await j.act({ id: randomUUID(), type: 'reflect', source: '' });
    await settle(j);
    await j.act({ id: randomUUID(), type: 'practice', mode: 'Daily mix' });
    await settle(j);
    const opening = j.get().practice.card!;
    assert.equal(opening.kind, 'refresh');
    assert.equal(j.get().practice.session?.stopped, 'failed');
    body(box.path, b => { b.practice.session.spent = SESSION_SECONDS; });
    const closing = await j.act({ id: randomUUID(), type: 'refreshChoice', cardId: opening.id, choice: 'remembered' });
    assert.equal(closing.practice.done, false);
    assert.equal(closing.practice.card?.kind, 'recall');
    assert.equal(closing.practice.session?.last, true);
    const end = await answerAndNext(j, '分心');
    assert.deepEqual([end.practice.session?.ended, end.practice.done], [true, true]);
  } finally {
    j.close();
    box.done();
  }
});

test('a session that keeps getting nothing new stops after a few tries and says nothing is left', async () => {
  const box = sandbox();
  let practiceCalls = 0;
  const j = openJournal(box.path, {
    ...demo,
    tutor: async (ctx: TurnContext) => {
      if (ctx.trigger !== 'practice') return demoTutor(ctx);
      practiceCalls++;
      return { reply: '', action: null };
    },
  });
  try {
    for (const message of ['我在图书馆看书。', '下午我去公园散步。', '晚上我做了饺子。', '周末我想去爬山。', '我最近在学吉他。'])
      await j.act({ id: randomUUID(), type: 'chat', message, source: '' });
    await j.act({ id: randomUUID(), type: 'practice', mode: 'Daily mix' });
    await settle(j);
    const session = j.get().practice.session!;
    assert.equal(session.stopped, 'exhausted');
    assert.ok(practiceCalls <= 3, `stopped after ${practiceCalls} empty generations`);
  } finally {
    j.close();
    box.done();
  }
});

test('a deck saved before sessions existed is put away, and the next visit starts a session from current material', async () => {
  const box = sandbox();
  const j0 = openJournal(box.path, { ...demo, tutor: async (ctx) => (ctx.trigger === 'practice' ? recallCard() : demoTutor(ctx)) });
  await j0.act({ id: randomUUID(), type: 'chat', message: '我想去外面透透气。', source: '' });
  await settle(j0);
  j0.close();
  // The shape practice had before #624: starter cards and one personal card, no session.
  const personal = { id: 'personal-1', kind: 'choice', source: 'Chat', prompt: '他＿＿去了。', accepted: [], choices: ['也', '又'], answer: '也', explanation: 'e' };
  body(box.path, (b) => {
    b.practice = { started: true, mode: 'Daily mix', cards: [...catalogue.slice(0, 3), personal], index: 0, result: null } as unknown as Stored['practice'];
  });
  const j = openJournal(box.path, { ...demo, tutor: async (ctx) => (ctx.trigger === 'practice' ? recallCard() : demoTutor(ctx)) });
  try {
    let s = j.get();
    assert.equal(s.practice.card, null, 'the stale deck is not served as if current');
    assert.equal(s.practice.done, false, 'the practice page starts a session on its own');
    s = await j.act({ id: randomUUID(), type: 'practice', mode: 'Daily mix' });
    assert.ok(s.practice.session, 'a proper session starts');
    assert.equal(s.practice.card?.id, personal.id, 'the unattempted personal card comes back first');
    await settle(j);
    const ids = body(box.path).practice.cards.map((c) => (c as { id?: string }).id);
    assert.ok(!ids.some((id) => catalogue.some((seed) => seed.id === id)), 'starter cards are dropped');
  } finally {
    j.close();
    box.done();
  }
});

test('an ended session left past the stale window shows no card, and its prepared card returns in the next session', async () => {
  const box = sandbox();
  const tutor = async (ctx: TurnContext) => (ctx.trigger === 'practice' ? recallCard() : demoTutor(ctx));
  const j0 = openJournal(box.path, { ...demo, tutor });
  await j0.act({ id: randomUUID(), type: 'chat', message: '我想去外面透透气。', source: '' });
  await settle(j0);
  j0.close();
  // The live journal on 2026-11-24: the time ran out after card 10 while card 11 was already prepared.
  const prepared = { id: 'prepared-1', kind: 'open', source: 'Reading', prompt: '用「况且」说一句。', accepted: [], choices: [], answer: 'a', explanation: 'e', purpose: 'material' };
  const done = { ...prepared, id: 'done-1', prompt: '做完的。' };
  const lastAt = new Date(Date.now() - 2 * 60 * 60_000).toISOString();
  body(box.path, (b) => {
    b.practice = {
      started: true, mode: 'Daily mix', cards: [done, prepared], index: 1, result: null,
      session: { ...newSession(new Date(lastAt)), spent: 640, budget: 600, ended: true, lastAt, shownAt: null },
    } as unknown as Stored['practice'];
  });
  const j = openJournal(box.path, { ...demo, tutor });
  try {
    let s = j.get();
    assert.equal(s.practice.card, null, 'the put-away session serves no card the server would reject');
    assert.equal(s.practice.done, false, 'the practice page starts a fresh session on its own');
    s = await j.act({ id: randomUUID(), type: 'practice', mode: 'Daily mix' });
    assert.equal(s.practice.card?.id, prepared.id, 'the prepared card comes back first');
    s = await j.act({ id: randomUUID(), type: 'answer', cardId: prepared.id, answer: '周二人少，况且便宜。' });
    assert.ok(s.practice.result, 'the answer is accepted');
  } finally {
    j.close();
    box.done();
  }
});

test('a stored Build vocabulary session is put away on open, and its cards that taught on the exercise are dropped', async () => {
  const box = sandbox();
  const tutor = async (ctx: TurnContext) => (ctx.trigger === 'practice' ? recallCard() : demoTutor(ctx));
  const j0 = openJournal(box.path, { ...demo, tutor });
  await j0.act({ id: randomUUID(), type: 'chat', message: '我想去外面透透气。', source: '' });
  await settle(j0);
  j0.close();
  // The shape a Build vocabulary session had: a card teaching on the exercise itself.
  const taughtOnCard = (id: string) => ({
    id, kind: 'recall', source: 'Chat', prompt: 'Get some air: ' + id, accepted: [], choices: [], answer: '透透气', explanation: 'e',
    introduction: '透透气 is a short break outside.', purpose: 'material',
  });
  const queued = { id: 'queued', kind: 'recall', source: 'Chat', prompt: 'Also, too.', accepted: [], choices: [], answer: '也', explanation: 'e' };
  body(box.path, (b) => {
    const session = { id: 'old', startedAt: new Date().toISOString(), budget: 600, spent: 0, estimated: 0, shownAt: null, lastAt: new Date().toISOString(), failures: 0, attempts: 0, skipped: [], uses: {} };
    b.practice = { mode: 'Build vocabulary', cards: [taughtOnCard('front'), taughtOnCard('next')], index: 0, result: null, session } as unknown as Stored['practice'];
    (b as unknown as { pending: unknown[] }).pending = [taughtOnCard('pending'), queued];
  });
  const j = openJournal(box.path, { ...demo, tutor });
  try {
    let s = j.get();
    assert.deepEqual([s.practice.mode, s.practice.card], ['Daily mix', null], 'the old session is put away');
    s = await j.act({ id: randomUUID(), type: 'practice', mode: 'Daily mix' });
    assert.equal(s.practice.card?.id, 'queued', 'an ordinary queued card still comes back');
    await settle(j);
    const ids = body(box.path).practice.cards.map((c) => (c as { id?: string }).id);
    assert.ok(!ids.some((id) => ['front', 'next', 'pending'].includes(id!)), 'cards that taught on the exercise never return');
  } finally {
    j.close();
    box.done();
  }
});

type Lesson = { kind: 'lesson' | 'recall' | 'open'; purpose?: Purpose; stage?: 'first'; targets?: string[] };
test('a lesson’s recall waits two other cards, and past the box the session finishes it before ending', () => {
  const now = new Date('2026-11-24T12:00:00Z');
  const lesson: Lesson = { kind: 'lesson', purpose: 'teach', targets: ['透透气'] };
  const other: Lesson = { kind: 'open', purpose: 'material' };
  const recall: Lesson = { kind: 'recall', purpose: 'settle', stage: 'first', targets: ['透透气'] };
  assert.deepEqual(pendingWork([lesson, other]), [{ opener: lesson, form: '透透气', ready: false }]);
  assert.deepEqual(pendingWork([lesson, other, other]), [{ opener: lesson, form: '透透气', ready: true }]);
  assert.deepEqual(pendingWork([lesson, other, other, recall]), []);
  const p = { mode: 'Daily mix', cards: [lesson, other, other, recall], index: 1, result: null, session: newSession(now) };
  assert.deepEqual(openWork(p).map(w => w.form), ['透透气']);
  p.session.spent = SESSION_SECONDS - 1;
  assert.equal(finishesSession(p, now), false, 'finishing this card leaves the recall open');
  finishCard(p, now);
  assert.equal(p.session.ended, undefined, 'the box is spent, but open work keeps the session going');
  assert.equal(currentCard(p), recall, 'the recall comes next, ahead of the other prepared card');
  assert.equal(needsCard(p), false);
  assert.equal(finishesSession(p, now), true);
  finishCard(p, now);
  assert.equal(p.session.ended, true);
  assert.equal(p.cards[p.index], other, 'the other card waits for Keep going');
  // With no recall prepared yet, the session waits for it and shows nothing else.
  const q = { mode: 'Daily mix', cards: [lesson, other, other], index: 1, result: null, session: newSession(now) };
  q.session.spent = SESSION_SECONDS;
  finishCard(q, now);
  assert.equal(currentCard(q), undefined);
  assert.equal(q.session.shownAt, null);
  assert.equal(needsCard(q), true, 'past the box, only the closing recall is still prepared');
});

/** A tutor whose material cards are fresh recalls and whose recall of 透透气 can be held back. */
function lessonTutor(hold?: () => Promise<void>) {
  return {
    ...demo,
    tutor: async (ctx: TurnContext) => {
      if (ctx.trigger !== 'practice') return demoTutor(ctx);
      if (!ctx.source.startsWith('Target: 透透气')) return recallCard('Material');
      await hold?.();
      return {
        reply: '',
        action: { kind: 'practice' as const, title: 'Recall', detail: 'd', exercise: { kind: 'recall' as const, prompt: 'Step out for some air. ' + ++made, accepted: [], choices: [], answer: '透透气', explanation: 'e' } },
      };
    },
  };
}
async function startWithLesson(j: Journal) {
  await j.act({ id: randomUUID(), type: 'addWord', text: '透透气' });
  for (const message of ['我在图书馆看书。', '下午我去公园散步。', '晚上我做了饺子。'])
    await j.act({ id: randomUUID(), type: 'chat', message, source: '' });
  await settle(j);
  const s = await j.act({ id: randomUUID(), type: 'practice', mode: 'Daily mix' });
  assert.equal(s.practice.card?.kind, 'lesson');
  return s.practice.card!;
}
async function answerAndNext(j: Journal, answer = '也') {
  const card = j.get().practice.card!;
  await j.act({ id: randomUUID(), type: 'answer', cardId: card.id, answer });
  return j.act({ id: randomUUID(), type: 'next', cardId: card.id });
}

test('a taught word is never checked right after its lesson: it returns as typed recall after two other cards', async () => {
  const box = sandbox();
  const j = openJournal(box.path, lessonTutor());
  try {
    const lesson = await startWithLesson(j);
    await j.act({ id: randomUUID(), type: 'next', cardId: lesson.id });
    await settle(j);
    let s = j.get();
    assert.equal(s.practice.card?.purpose, 'material', 'the session moves on after the lesson');
    await answerAndNext(j);
    await settle(j);
    assert.equal(j.get().practice.card?.purpose, 'material');
    await answerAndNext(j);
    await settle(j);
    s = j.get();
    assert.equal(s.practice.card?.kind, 'recall');
    assert.equal(s.practice.card?.purpose, 'settle');
    s = await j.act({ id: randomUUID(), type: 'answer', cardId: s.practice.card!.id, answer: '透透气' });
    assert.equal(s.practice.result?.correct, true);
    const answer = events(new DatabaseSync(box.path, { readOnly: true })).findLast((e) => e.kind === 'answer')!;
    assert.deepEqual([answer.targets, answer.context.stage], [['透透气'], 'first']);
    assert.notEqual(j.priority().find((r) => r.target.form === '透透气')?.stage, 'first', 'the first recall is done');
  } finally {
    j.close();
    box.done();
  }
});

test('past the box the session waits for a taught word’s recall and ends after it; Keep going serves the rest', async () => {
  const box = sandbox();
  let release!: () => void;
  let gate: Promise<void> = new Promise((r) => (release = r));
  const j = openJournal(box.path, lessonTutor(() => gate));
  try {
    const lesson = await startWithLesson(j);
    await j.act({ id: randomUUID(), type: 'next', cardId: lesson.id });
    // The worker is now preparing the recall behind a closed gate.
    await new Promise((r) => setTimeout(r, 50));
    // A moment before the box is spent: finishing the card in front crosses it.
    body(box.path, (b) => (b.practice.session.spent = SESSION_SECONDS - 0.01));
    assert.equal(j.get().practice.session?.last, false, 'this card does not end the session while the recall is open');
    let s = await answerAndNext(j);
    assert.equal(s.practice.session?.ended, false);
    assert.equal(s.practice.card, null, 'no other card is shown while wrapping up');
    assert.equal(s.practice.session?.waiting, true);
    release();
    await settle(j);
    s = j.get();
    assert.equal(s.practice.card?.purpose, 'settle', 'the recall arrives in front of the prepared card');
    assert.equal(s.practice.session?.last, true);
    s = await answerAndNext(j, '透透气');
    assert.equal(s.practice.session?.ended, true);
    assert.equal(s.practice.done, true);
    assert.ok((s.practice.session?.ready ?? 0) >= 1, 'the card prepared earlier waits for Keep going');
    s = await j.act({ id: randomUUID(), type: 'practice', mode: 'Daily mix', continue: true });
    assert.equal(s.practice.card?.purpose, 'material');
  } finally {
    j.close();
    box.done();
  }
});

test('a tutor correction can supply an outstanding lesson recall when its preparation fails', async () => {
  const box = sandbox();
  let release!: () => void;
  let started!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const preparing = new Promise<void>(resolve => { started = resolve; });
  const form = '透透气';
  const cue = 'After a stuffy meeting you step outside to get some fresh air.';
  let material = 0;
  const j = openJournal(box.path, { ...demo, tutor: async ctx => {
    if (ctx.trigger === 'answer') return { landed: false, reply: 'You could use 透透气 here.', callback: {
      form, reason: 'The learner wanted a breath of fresh air.', recall: { prompt: cue, accepted: [], explanation: 'Get a breath of air.' },
    } };
    if (ctx.trigger !== 'practice') return demoTutor(ctx);
    if (ctx.source.startsWith('Target: ' + form)) {
      started();
      await gate;
      throw new Error('lesson recall unavailable');
    }
    return { reply: '', action: { kind: 'practice', title: 'Small talk', detail: 'Respond to a friend.',
      exercise: { kind: 'open', prompt: '朋友：“下课以后想做什么？” ' + ++material,
        choices: [], accepted: [], answer: '出去走走。', explanation: 'Tell your friend your plans.' } } };
  } });
  const db = new DatabaseSync(box.path, { readOnly: true });
  try {
    const lesson = await startWithLesson(j);
    await j.act({ type: 'next', id: randomUUID(), cardId: lesson.id });
    await preparing;
    const opener = j.get().practice.card!;
    assert.equal(opener.kind, 'open');
    const original = randomUUID();
    const corrected = await j.act({ type: 'answer', id: original, cardId: opener.id, answer: '去外面拿空气。' });
    assert.deepEqual(corrected.practice.skipItems, [{ form, attemptId: original }]);
    release();
    await settle(j);
    body(box.path, b => {
      b.practice.session.spent = SESSION_SECONDS - 1;
      b.practice.session.shownAt = new Date(Date.now() - 5000).toISOString();
    });
    const recall = (await j.act({ type: 'next', id: randomUUID(), cardId: opener.id })).practice.card!;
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

test('a learner who leaves before a taught word’s recall finds it first in line next session', async () => {
  const box = sandbox();
  const j = openJournal(box.path, lessonTutor());
  try {
    const lesson = await startWithLesson(j);
    await j.act({ id: randomUUID(), type: 'next', cardId: lesson.id });
    await settle(j);
    // The session is left behind before the recall; its unanswered cards are gone with it.
    body(box.path, (b) => {
      b.practice = { mode: 'Daily mix', cards: [], index: 0, result: null } as unknown as Stored['practice'];
      (b as unknown as { pending: unknown[] }).pending = [];
    });
    const s = await j.act({ id: randomUUID(), type: 'practice', mode: 'Daily mix' });
    assert.equal(s.practice.card?.purpose, 'settle');
    assert.match(s.practice.card?.prompt ?? '', /Step out for some air/);
  } finally {
    j.close();
    box.done();
  }
});

test('a flagged exercise is marked on its attempt and recorded, and leaves Past mistakes', async () => {
  const box = sandbox();
  const j = openJournal(box.path, lessonTutor());
  try {
    const lesson = await startWithLesson(j);
    await j.act({ id: randomUUID(), type: 'next', cardId: lesson.id });
    await settle(j);
    const card = j.get().practice.card!;
    await j.act({ id: randomUUID(), type: 'answer', cardId: card.id, answer: '不知道' });
    assert.equal(j.get().practice.canReviewMisses, true);
    const attempt = j.get().attempts.at(-1)!;
    const s = await j.act({ id: randomUUID(), type: 'flagExercise', attemptId: attempt.id });
    assert.ok(s.attempts.at(-1)!.flagged);
    assert.deepEqual(s.practice.skipItems, [], 'flagging the original miss withdraws its retry');
    assert.equal(s.practice.canReviewMisses, false);
    const flag = events(new DatabaseSync(box.path, { readOnly: true })).find((e) => e.kind === 'flag')!;
    assert.equal(flag.ref, attempt.id);
    const past = await j.act({ id: randomUUID(), type: 'practice', mode: 'Past mistakes' });
    assert.equal(past.practice.card, null, 'a flagged miss is not replayed');
  } finally {
    j.close();
    box.done();
  }
});

test('flagging a missed retry withdraws that exercise without skipping the expression for the day', async () => {
  const box = sandbox();
  const j = openJournal(box.path, demo);
  const db = new DatabaseSync(box.path, { readOnly: true });
  try {
    const { practice } = await j.act({ type: 'practice', id: randomUUID(), mode: 'Daily mix' });
    const original = practice.card!;
    const first = randomUUID();
    await j.act({ type: 'reveal', id: first, cardId: original.id });
    await j.act({ type: 'next', id: randomUUID(), cardId: original.id });
    for (let i = 0; i < 2; i++) await finishFixtureCard(j, box.path);
    const retry = j.get().practice.card!;
    assert.equal(retry.prompt, original.prompt);
    const miss = randomUUID();
    const result = await j.act({ type: 'answer', id: miss, cardId: retry.id, answer: '修理' });
    assert.deepEqual(result.practice.skipItems, [{ form: '修复', attemptId: first }]);
    const flagged = await j.act({ type: 'flagExercise', id: randomUUID(), attemptId: miss });
    assert.deepEqual(flagged.practice.skipItems, []);
    assert.ok(flagged.attempts.find(a => a.id === miss)?.flagged);
    assert.equal(flagged.attempts.find(a => a.id === first)?.flagged, undefined);
    assert.deepEqual(events(db).filter(e => e.kind === 'flag' || e.kind === 'skip').map(e => [e.kind, e.ref]), [['flag', miss]]);
    body(box.path, b => { b.practice.session.spent = SESSION_SECONDS; });
    const end = await j.act({ type: 'next', id: randomUUID(), cardId: retry.id });
    assert.equal(end.practice.session?.ended, true);
  } finally {
    db.close();
    j.close();
    box.done();
  }
});

test('revealing a scheduled recall resets clean progress like a wrong answer, and flagging restores it', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-11-25T12:00:00Z') });
  const box = sandbox();
  const j = openJournal(box.path, lessonTutor());
  const record = new DatabaseSync(box.path, { readOnly: true });
  const target = '透透气';
  const priority = (at?: Date) => j.priority(at).find((r) => r.target.form === target);
  try {
    await j.act({ id: randomUUID(), type: 'timeZone', timeZone: 'UTC' });
    const lesson = await startWithLesson(j);
    await assert.rejects(j.act({ id: randomUUID(), type: 'reveal', cardId: lesson.id }));
    await j.act({ id: randomUUID(), type: 'next', cardId: lesson.id });
    for (let i = 0; i < 2; i++) {
      await settle(j);
      await answerAndNext(j);
    }
    await settle(j);
    assert.equal(j.get().practice.card?.purpose, 'settle');
    assert.equal(priority()?.stage, 'first');
    t.mock.timers.setTime(Date.parse('2026-11-26T12:00:00Z'));
    body(box.path, (b) => (b.practice.session.spent = SESSION_SECONDS));
    await answerAndNext(j, target);
    await settle(j);

    // Under any assigned policy, the learner now has one clean recall and a new due day.
    const schedule = priority(new Date('2026-12-01T12:00:00Z'))?.life;
    assert.equal(schedule?.clean, 1);
    t.mock.timers.setTime(Date.parse(schedule!.due + 'T12:00:00Z'));
    const before = priority();
    assert.equal(before?.stage, 'scheduled');
    const afterMissAt = new Date(Date.now() + 86_400_000);
    await j.act({ id: randomUUID(), type: 'practice', mode: 'Daily mix' });
    for (let i = 0; i < 3; i++) {
      await settle(j);
      if (j.get().practice.card?.purpose === 'settle') break;
      await answerAndNext(j);
    }
    await settle(j);
    const card = j.get().practice.card!;
    assert.equal(card.purpose, 'settle');
    body(box.path, (b) => (b.practice.session.spent = SESSION_SECONDS));
    const id = randomUUID();
    const revealed = await j.act({ id, type: 'reveal', cardId: card.id });
    assert.deepEqual([revealed.practice.result?.correct, revealed.practice.result?.outcome], [false, 'revealed']);
    assert.match(revealed.practice.result!.feedback, /透透气/);
    assert.equal(revealed.attempts.at(-1)?.answer, '');
    assert.equal(revealed.practice.canReviewMisses, true);
    const event = eventById(record, id)!;
    assert.deepEqual([event.kind, event.text, event.targets, event.context.outcome, event.context.stage],
      ['answer', '', [target], 'revealed', 'scheduled']);
    const evidence = judgments(record).filter((entry) => entry.eventId === id);
    assert.deepEqual(evidence.map(({ source, body }) => [source, body]),
      [['rule:recall-v1', { correct: false, targets: [target] }]]);
    assert.equal(priority(), undefined, 'a miss puts its next recall on another day');
    const reset = priority(afterMissAt);
    assert.equal(reset?.stage, 'scheduled');
    assert.equal(reset?.life?.clean, 0);
    const finished = await j.act({ id: randomUUID(), type: 'next', cardId: card.id });
    assert.equal(finished.practice.session?.ended, false);
    assert.equal(finished.practice.card?.prompt, card.prompt, 'the revealed scheduled recall is still owed past the box');
    const replay = await j.act({ id: randomUUID(), type: 'practice', mode: 'Past mistakes' });
    assert.equal(replay.practice.card?.id, card.id);
    assert.equal(replay.practice.result, null);
    assert.equal(replay.attempts.length, revealed.attempts.length);

    const flagged = await j.act({ id: randomUUID(), type: 'flagExercise', attemptId: id });
    assert.equal(flagged.practice.canReviewMisses, false);
    assert.deepEqual(priority(), before, 'flagging restores the learner’s clean progress and due recall');

    const wrong = await j.act({ id: randomUUID(), type: 'answer', cardId: card.id, answer: '散步' });
    assert.equal(wrong.practice.result?.correct, false);
    assert.equal(wrong.attempts.at(-1)?.answer, '散步');
    assert.deepEqual(priority(afterMissAt), reset, 'a reveal and a typed miss have the same effect on priority');
    await settle(j);
  } finally {
    record.close();
    j.close();
    box.done();
  }
});
