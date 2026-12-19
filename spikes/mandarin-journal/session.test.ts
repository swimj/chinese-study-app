import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { seedCatalogue } from './test/queued.ts';
import { buildFixture } from './fixture.ts';
import { importHosted, type HostedExport } from './hosted-import.ts';
import { openJournal, readJournal } from './journal.ts';
import { catalogue, demoFriend, demoTutor } from './practice.ts';
import { appendEvent, eventById, events, judgments, upsertTarget } from './record.ts';
import {
  AHEAD, cardsInPracticeDay, cardSeconds, cardTime, currentCard, DAILY_TARGET_SECONDS, finishCard, finishesSession, formsFor, freshAllowed, needsCard,
  newSession, noteFailure, openWork, pendingWork, resume, rollPracticeDay, scheduleReserved, stale,
  type Purpose, type Session,
} from './session.ts';
import type { TurnContext, TutorResult } from './tutor.ts';
import { situations } from './situations/index.ts';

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
/** The persisted practice fields that session fixtures inspect and change between actions. */
type Stored = {
  practice: {
    mode: string;
    cards: { id: string; answer: string; targets?: string[]; purpose: Purpose; teaching?: unknown[] }[];
    session: Session;
    wordLapses?: { variants: { prompt: string }[] }[];
  };
  pending: unknown[];
};
function body(path: string, change?: (b: Stored) => void): Stored {
  const db = new DatabaseSync(path);
  try {
    const row = db.prepare('SELECT practice, pending FROM practice_state WHERE id=1').get()!;
    const parsed: Stored = { practice: JSON.parse(String(row.practice)), pending: JSON.parse(String(row.pending)) };
    if (change) {
      change(parsed);
      db.prepare('UPDATE practice_state SET practice=?, pending=?, revision=revision+1 WHERE id=1')
        .run(JSON.stringify(parsed.practice), JSON.stringify(parsed.pending));
    }
    return parsed;
  } finally {
    db.close();
  }
}
// Recreate the persisted format used before practice had tables. Tests can
// start with real journal actions and vary only the historical fields at issue.
function legacyBody(path: string, change?: (state: Stored & { practiceTime?: unknown }) => void) {
  using db = new DatabaseSync(path);
  const journal = db.prepare('SELECT body FROM journal WHERE id=1').get()!;
  const row = db.prepare('SELECT practice, pending, practice_time, notice FROM practice_state WHERE id=1').get()!;
  const legacy = {
    ...JSON.parse(String(journal.body)),
    practice: JSON.parse(String(row.practice)),
    pending: JSON.parse(String(row.pending)),
    practiceTime: JSON.parse(String(row.practice_time)),
    notice: row.notice,
    attempts: db.prepare('SELECT body FROM practice_attempts ORDER BY rowid').all().map(a => JSON.parse(String(a.body))),
  };
  change?.(legacy);
  db.prepare('UPDATE journal SET body=? WHERE id=1').run(JSON.stringify(legacy));
  db.exec('DROP TABLE practice_attempts; DROP TABLE practice_state');
}

// Older journals could have a committed miss with a retry while its tutor feedback was still pending.
function markLegacyFeedbackPending(path: string, id: string) {
  using db = new DatabaseSync(path);
  const pending = { sessionId: body(path).practice.session.id, onRetry: false };
  const update = db.prepare("UPDATE practice_attempts SET body=json_set(body, '$.pendingFeedback', json(?)) WHERE id=?");
  assert.equal(update.run(JSON.stringify(pending), id).changes, 1);
  db.exec('UPDATE practice_state SET revision=revision+1 WHERE id=1');
}
let made = 0;
/** A fresh cue for 也, used for explicit requests and targeted recall. */
function recallCard(): TutorResult {
  return {
    reply: 'Intro.',
    action: {
      kind: 'practice',
      title: 'Also',
      detail: 'Fits.',
      exercise: { kind: 'recall', prompt: 'Pick ' + ++made + ': also, too.', accepted: [], choices: [], answer: '也', explanation: 'e' },
    },
  };
}
const card = (kind: 'choice' | 'open', purpose?: Purpose) => ({ kind, purpose });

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
  assert.match(first.prompt, /“窗子开着，窗台上搁着半杯茶。”/);
  assert.match(first.prompt, /邻居问你为什么/);
  assert.deepEqual(first.prompt.match(/“[^”]+”/g), ['“窗子开着，窗台上搁着半杯茶。”']);
  await settle(j);
  assert.deepEqual(calls.slice(0, 3).map(c => [c.openWriting!.reading, c.openWriting!.material]),
    [[true, 'fresh'], [true, 'fresh'], [false, 'none']]);
  await answerAndNext(j, '窗台上的茶还没喝完。');
  await answerAndNext(j, '谢谢，明天我就还给你。');
  const everyday = j.get().practice.card!;
  assert.equal(everyday.format, 'question');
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
  await j.curate();
  await j.act({ id: randomUUID(), type: 'next', cardId: selected.id });
  await settle(j);
  const next = calls.slice(before).find(c => c.openWriting)!;
  const expected = [{ description: preference.description, daysAgo: 0 }];
  assert.deepEqual(situations.practiceGen.buildInput(next).openWriting, { ...next.openWriting, preferences: expected });
  // Starting a different mode replaces the session. A much older preference
  // is still available, with its age, when the learner returns to Daily mix.
  await j.act({ id: randomUUID(), type: 'practice', mode: 'Past mistakes' });
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse(preference.at) + 40 * 86_400_000 });
  const beforeNewMix = calls.length;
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
    if (answer === '我吃面包。') await j.curate();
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

test('a Talk reply and a practice answer on separate connections commit while the friend is thinking', async t => {
  const box = sandbox();
  let started!: () => void, finish!: (reply: string) => void;
  const thinking = new Promise<void>(resolve => { started = resolve; });
  const reply = new Promise<string>(resolve => { finish = resolve; });
  const talk = openJournal(box.path, {
    ...demo,
    friend: async () => { started(); return reply; },
  });
  const practice = openJournal(box.path, demo);
  const db = new DatabaseSync(box.path);
  t.after(() => { talk.close(); practice.close(); db.close(); box.done(); });

  seedCatalogue(box.path);
  await practice.act({ type: 'practice', mode: 'Daily mix', id: randomUUID() });
  await settle(practice);
  const card = practice.get().practice.card!;
  const expected = catalogue.find(seed => seed.id === card.id)!.answer;
  db.exec("UPDATE practice_state SET notice='Skipped for today.',revision=revision+1 WHERE id=1");
  const chat = talk.act({ type: 'chat', id: randomUUID(), message: '我们聊聊周末吧。', source: '' });
  await thinking;
  const blob = () => db.prepare('SELECT body,revision FROM journal WHERE id=1').get();
  const before = blob();
  const answerId = randomUUID();
  const answered = await practice.actPractice({ type: 'answer', id: answerId, cardId: card.id, answer: expected });
  assert.equal(answered.practice.result?.correct, true);
  assert.deepEqual(blob(), before);
  finish('好啊！');
  const state = await chat;
  assert.equal(state.chat.at(-1)?.text, '好啊！');
  assert.equal(state.attempts.at(-1)?.id, answerId);
  assert.equal(practice.getPractice(answered.revision), null);
});

test('feedback follows the last seven learner days, with a one-hour offer for the session that produced it', async t => {
  const finishedAt = '2026-11-03T05:30:00.000Z';
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse(finishedAt) });
  const box = sandbox();
  const journal = openJournal(box.path, demo);
  const db = new DatabaseSync(box.path);
  try {
    await settle(journal);
    const attempts = ([
      ['legacy', null],
      ['outside', '2026-10-28T03:59:59.999Z'], // Oct 27 in New York
      ['first', '2026-10-28T04:00:00.000Z'],
      ['middle', '2026-10-31T12:00:00.000Z'],
      ['latest', '2026-11-03T05:15:00.000Z'], // Nov 3, after the DST transition
      ['self-report', '2026-11-03T05:20:00.000Z'],
    ] as const).map(([id, at]) => {
      const selfReport = id === 'self-report';
      const card = selfReport ? { ...catalogue[0], kind: 'read' } : catalogue[0];
      const answer = selfReport ? 'Knew it' : card.answer;
      appendEvent(db, { id, at, kind: 'answer', surface: 'practice', ref: card.id, text: answer });
      return { id, card, answer, result: { correct: selfReport ? null : true, feedback: selfReport ? '' : card.answer } };
    });
    const session = { ...newSession(new Date('2026-11-03T05:10:00.000Z')), lastAt: finishedAt, ended: true };
    const practice = { started: true, mode: 'Daily mix', cards: attempts.slice(-2).map(a => a.card), index: 2, session, result: null };
    db.prepare("UPDATE journal SET body=json_set(body, '$.settings.timeZone', ?), revision=revision+1").run('America/New_York');
    db.prepare('UPDATE practice_state SET practice=?, revision=revision+1').run(JSON.stringify(practice));
    const insert = db.prepare('INSERT INTO practice_attempts (id, body) VALUES (?, ?)');
    for (const attempt of attempts) insert.run(attempt.id, JSON.stringify(attempt));
    const until = Date.parse(finishedAt) + 60 * 60_000;
    assert.equal(journal.get().practice.reviewFeedbackUntil, until);
    assert.equal(journal.getPractice()!.practice.latestFeedbackId, 'latest', 'the last self-report has no feedback');
    const neighbors = (id: string) => {
      const page = journal.getAttempt(id)!;
      assert.equal(page.attempt.id, id);
      return [page.olderId, page.newerId];
    };
    assert.deepEqual(neighbors('latest'), ['middle', null]);
    assert.deepEqual(neighbors('middle'), ['first', 'latest']);
    assert.deepEqual(neighbors('first'), [null, 'middle']);
    for (const id of ['outside', 'legacy', 'self-report']) assert.deepEqual(neighbors(id), [null, null]);

    t.mock.timers.setTime(until + 1);
    assert.equal(journal.get().practice.session?.id, session.id, 'the wrapped session survives the feedback offer');
    assert.equal(journal.get().practice.reviewFeedbackUntil, until, 'a cached ticket can recognize the same expiry');
    t.mock.timers.setTime(Date.parse('2026-11-03T09:00:00Z')); // 04:00 in New York
    assert.equal(journal.get().practice.session, null, 'a new waking day clears the finished deck');
    assert.deepEqual(neighbors('latest'), ['middle', null], 'a break from practice keeps the last week browsable');

    body(box.path, s => {
      s.practice.session.ended = false;
      s.practice.session.stopped = 'exhausted';
    });
    assert.equal(journal.get().practice.reviewFeedbackUntil, until, 'finishing all prepared work also offers review');
    body(box.path, s => { s.practice.session.stopped = 'failed'; });
    assert.equal(journal.get().practice.reviewFeedbackUntil, null, 'a paused session takes precedence');
    body(box.path, s => { s.practice.session = { ...newSession(new Date(until)), ended: true }; });
    assert.equal(journal.get().practice.reviewFeedbackUntil, null, 'a later session with no own feedback cannot recommend the previous one');
    db.prepare('DELETE FROM practice_attempts WHERE id<>?').run(attempts[0].id);
    db.exec('UPDATE practice_state SET revision=revision+1');
    assert.equal(journal.get().practice.latestFeedbackId, 'legacy', 'an undated legacy journal can still open its latest attempt');
    assert.deepEqual(neighbors('legacy'), [null, null]);
  } finally {
    db.close();
    journal.close();
    box.done();
  }
});

test('cards are estimated by form, and real time counts up to a cap', () => {
  assert.equal(cardSeconds(card('choice')), 20);
  assert.equal(cardSeconds(card('open')), 90);
  assert.equal(cardSeconds({ kind: 'lesson', purpose: 'teach' }), 60, 'a lesson is a read');
  const now = new Date('2026-11-24T12:00:00Z');
  assert.equal(cardTime(card('choice'), '2026-11-24T11:59:30Z', now), 30);
  assert.equal(cardTime(card('choice'), '2026-11-24T10:00:00Z', now), 60, 'a walk away counts at most three estimates');
  assert.equal(cardTime(card('open'), null, now), 90);
});

test('the next card appears and preparation refills the two-card look-ahead even after the target', () => {
  const now = new Date('2026-11-24T12:00:00Z');
  const p = { mode: 'Daily mix', cards: [card('open')], index: 0, result: null, session: newSession(now) };
  assert.equal(needsCard(p), true);
  p.cards.push(card('choice'), card('choice'));
  assert.equal(p.cards.length - 1, AHEAD);
  assert.equal(needsCard(p), false, 'two ready ahead is enough');
  p.session.spent = DAILY_TARGET_SECONDS - 100;
  p.session.shownAt = new Date(now.getTime() - 200_000).toISOString();
  finishCard(p, now);
  assert.equal(p.session.spent, DAILY_TARGET_SECONDS + 100);
  assert.equal(p.index, 1);
  assert.equal(currentCard(p), p.cards[1]);
  assert.equal(p.session.shownAt, now.toISOString());
  assert.equal(needsCard(p), true);
  assert.equal(needsCard({ ...p, mode: 'Past mistakes' }), false, 'replays draw on existing cards');
});

test('finishing a card needs its session, and Try again resumes a paused session without adding time', () => {
  const now = new Date('2026-11-24T12:00:00Z');
  assert.throws(() => finishCard({ mode: 'Daily mix', cards: [card('choice')], index: 0, result: null }, now), /No practice session/);
  const session = newSession(now);
  session.spent = 300;
  session.stopped = 'failed';
  session.failures = 2;
  resume(session, now);
  assert.equal(session.spent, 300);
  assert.equal(session.stopped, undefined);
  assert.equal(session.failures, 0);
  assert.throws(() => resume(session, now), /Only a session paused/);
  for (let i = 0; i < 7; i++) noteFailure(session, new Error('boom ' + i + ' ' + 'x'.repeat(300)), now);
  assert.equal(session.errors?.length, 5, 'only the latest few reasons are kept');
  assert.match(session.errors![4].error, /^Error: boom 6 x+$/);
  assert.equal(session.errors![4].error.length, 200);
  assert.equal(session.errors![4].at, now.toISOString());
});

test('two reserved refresh recalls can remain open while the worker prepares a gap card', () => {
  const now = new Date('2026-11-24T12:00:00Z');
  const refresh = (form: string) => ({
    id: form, kind: 'refresh' as const,
    followUp: { id: form + '-recall', kind: 'recall' as const, targets: [form] },
  });
  const p = { mode: 'Daily mix', cards: [refresh('分心'), refresh('透透气')], index: 0, result: null, session: newSession(now) };
  assert.deepEqual(pendingWork(p.cards).map(work => work.form), ['分心', '透透气']);
  assert.equal(needsCard(p), true);
});

test('Wrap up schedules a reserved retry in the next slot, before the parked spacers', () => {
  const now = new Date();
  const retry = { id: 'retry', kind: 'recall' as const, targets: ['透透气'] };
  const opener = { id: 'opener', kind: 'recall' as const, retry };
  const spacer = { id: 'spacer', kind: 'recall' as const, targets: ['分心'] };
  const p = { mode: 'Daily mix', cards: [opener, spacer], index: 1, result: null, session: newSession(now) };
  scheduleReserved(p);
  assert.equal(currentCard(p), spacer, 'during ordinary practice the gap is still open');
  p.session.wrapRequested = true;
  scheduleReserved(p);
  assert.equal(currentCard(p)?.id, retry.id);
  assert.equal(finishesSession(p), true);
  finishCard(p, now);
  assert.equal(p.session.ended, true);
  assert.equal(p.cards[p.index], spacer);
});

test('a completed first recall releases the next lesson without a fixed pace', () => {
  const at = new Date('2026-11-24T12:00:00Z');
  const p = { mode: 'Daily mix', cards: [] as Lesson[], index: 0, result: null, session: newSession(at) };
  const material: Lesson = { kind: 'open', purpose: 'material' };
  const lesson: Lesson = { kind: 'lesson', purpose: 'teach', targets: ['透透气'] };
  const recall: Lesson = { kind: 'recall', purpose: 'settle', stage: 'first', targets: ['透透气'] };
  assert.equal(freshAllowed(p), 1);
  p.cards.push(lesson, recall);
  assert.equal(freshAllowed(p), 0, 'an unseen lesson still holds the opening');
  p.index = 2;
  assert.equal(freshAllowed(p), 1);
  p.session.spent = DAILY_TARGET_SECONDS + 180;
  assert.equal(freshAllowed(p), 1, 'a learner who has met the target can still see a new word');
  p.cards = [lesson, material, material, material];
  assert.equal(freshAllowed(p), 0, 'another new word waits until the first word’s recall is placed');
});

test('the purpose decides the forms: recall for any target, a choice only for a confused contrast and never after teaching', () => {
  assert.deepEqual(formsFor('teach'), ['recall']);
  assert.deepEqual(formsFor('teach', true), ['recall'], 'never a choice right after teaching');
  assert.deepEqual(formsFor('review'), ['recall']);
  assert.deepEqual(formsFor('weakness'), ['recall']);
  assert.deepEqual(formsFor('weakness', true), ['recall', 'choice']);
  assert.deepEqual(formsFor('review', true), ['recall', 'choice']);
  assert.deepEqual(formsFor('material'), ['open']);
  assert.deepEqual(formsFor('material', true), ['open'], 'a writing source cannot authorize a contrast drill');
});

test('a writing opportunity cannot produce an incidental recall drill', async t => {
  const box = sandbox();
  const calls: TurnContext[] = [];
  const j = openJournal(box.path, { ...demo, tutor: async ctx => {
    if (ctx.trigger !== 'practice') return demoTutor(ctx);
    if (!ctx.source) return { reply: '', action: null };
    calls.push(ctx);
    return recallCard();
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

test('a closed deck stays available through the waking day and open work survives overnight', () => {
  const zone = 'America/New_York';
  const evening = new Date('2026-11-24T23:00:00Z');
  const p = { mode: 'Daily mix', cards: [card('choice')], index: 0, result: null, session: newSession(evening) };
  const oneAM = new Date('2026-11-25T06:00:00Z');
  const fourAM = new Date('2026-11-25T09:00:00Z');
  assert.equal(stale(p, fourAM, zone), false, 'an active card remains available');
  p.session.ended = true;
  assert.equal(stale(p, oneAM, zone), false);
  assert.equal(stale(p, fourAM, zone), true);
});

test('prior-day openers keep their targets in play until their closing cards are finished', () => {
  const evening = new Date('2026-11-24T23:00:00Z');
  const morning = new Date('2026-11-25T09:00:00Z');
  const old: Lesson = { kind: 'open', purpose: 'material' };
  const lesson: Lesson = { kind: 'lesson', purpose: 'teach', targets: ['透透气'] };
  const current: Lesson = { kind: 'open', purpose: 'material' };
  const recall: Lesson = { kind: 'recall', purpose: 'settle', stage: 'first', targets: ['透透气'] };
  const p = { mode: 'Daily mix', cards: [old, lesson, current, recall], index: 2, result: null, session: newSession(evening) };
  assert.equal(rollPracticeDay(p, morning, 'America/New_York'), true);
  assert.equal(currentCard(p), current);
  assert.deepEqual(cardsInPracticeDay(p), [lesson, current, recall]);
  finishCard(p, morning);
  finishCard(p, morning);
  assert.deepEqual(cardsInPracticeDay(p), [current, recall]);
});

function wrapPractice(j: Journal) {
  const session = j.get().practice.session;
  assert.ok(session);
  return j.act({ id: randomUUID(), type: 'wrapPractice', sessionId: session.id });
}

test('a ready card survives a voluntary wrap and an unopened plan stays in the pool', async t => {
  const box = sandbox();
  let calls = 0;
  const j = openJournal(box.path, { ...demo, tutor: async ctx => {
    if (ctx.trigger === 'practice') calls++;
    return demoTutor(ctx);
  } });
  t.after(() => { j.close(); box.done(); });
  for (const message of ['我想去外面透透气。', '我在阳台上放了些鸟食。', '我要修复这些数据。'])
    await j.act({ type: 'chat', id: randomUUID(), message, source: '' });
  await j.curate();
  const prepared = calls;
  const first = (await j.act({ id: randomUUID(), type: 'practice', mode: 'Daily mix' })).practice.card!;
  assert.equal(calls, prepared);
  assert.equal(first.kind, 'open');
  await j.act({ id: randomUUID(), type: 'answer', cardId: first.id, answer: '我出去透透气，马上回来。' });
  const end = await wrapPractice(j);
  assert.equal(end.practice.done, true);
  assert.equal(end.practice.session?.finished, 1);
  using db = new DatabaseSync(box.path, { readOnly: true });
  const parked = db.prepare("SELECT card->>'id' AS id FROM curation_preparations WHERE status='ready' ORDER BY rowid LIMIT 1").get()!;
  await settle(j);
  const resumed = await j.act({ id: randomUUID(), type: 'practice', mode: 'Daily mix' });
  assert.ok(db.prepare("SELECT 1 FROM curation_preparations WHERE card->>'id'=? AND status IN ('ready','assigned')").get(parked.id));
  const shown = resumed.practice.card!.id;
  assert.equal((await wrapPractice(j)).practice.session?.finished, 1);
  assert.equal((await j.act({ id: randomUUID(), type: 'practice', mode: 'Daily mix' })).practice.card?.id, shown);
});

function gateForPractice() {
  let resolve!: () => void;
  const promise = new Promise<void>(r => { resolve = r; });
  return { resolve, promise };
}

test('a slow preparation cannot delay a ready card or overwrite an answer or changed mode', async t => {
  const box = sandbox();
  const gate = gateForPractice();
  const started = gateForPractice();
  const j = openJournal(box.path, { ...demo, tutor: async ctx => {
    if (ctx.trigger !== 'practice') return demoTutor(ctx);
    started.resolve();
    await gate.promise;
    return demoTutor(ctx);
  } });
  t.after(() => { gate.resolve(); j.close(); box.done(); });
  await j.act({ id: randomUUID(), type: 'chat', message: '我想去外面透透气。', source: '' });
  seedCatalogue(box.path);
  const background = j.curate();
  await started.promise;
  const first = (await j.act({ id: randomUUID(), type: 'practice', mode: 'Daily mix' })).practice.card!;
  assert.equal(first.id, catalogue[0].id);
  const next = await answerAndNext(j, catalogue[0].answer);
  assert.equal(next.practice.card?.id, catalogue[1].id);
  assert.equal(next.practice.session?.waiting, false);
  await j.act({ id: randomUUID(), type: 'practice', mode: 'Past mistakes' });
  const past = body(box.path).practice.cards;
  gate.resolve();
  await background;
  assert.deepEqual(body(box.path).practice.cards, past);
  assert.equal(j.get().attempts[0].answer, catalogue[0].answer);
  using db = new DatabaseSync(box.path, { readOnly: true });
  assert.equal(events(db).filter(e => e.kind === 'answer').length, 1);
});

test('failed speculative generation records its gap, ends cleanly and can be replenished', async t => {
  const box = sandbox();
  let failing = true;
  const j = openJournal(box.path, { ...demo, tutor: async ctx => {
    if (ctx.trigger === 'practice' && failing) throw new Error('offline');
    return demoTutor(ctx);
  } });
  t.after(() => { j.close(); box.done(); });
  await j.act({ id: randomUUID(), type: 'chat', message: '我想去外面透透气。', source: '' });
  await j.curate();
  const start = await j.act({ id: randomUUID(), type: 'practice', mode: 'Daily mix' });
  assert.equal(start.practice.done, true);
  assert.equal(start.practice.session?.stopped, 'exhausted');
  using db = new DatabaseSync(box.path, { readOnly: true });
  assert.ok(db.prepare("SELECT 1 FROM curation_preparations WHERE status='deferred' AND detail='offline'").get());
  failing = false;
  await j.curate();
  const retry = await j.act({ id: randomUUID(), type: 'practice', mode: 'Daily mix' });
  assert.ok(retry.practice.card);
  assert.equal(retry.practice.session?.id, start.practice.session?.id);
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
      asked.push({ form: ctx.practiceWord?.title ?? 'material', message: ctx.message, forms: ctx.exerciseForms });
      return demoTutor(ctx);
    },
  });
  try {
    // 分心 becomes a weakness from the learner's own Chinese; 透透气 is saved and never taught.
    await j.act({ id: randomUUID(), type: 'chat', message: '我在图书馆老是 get distracted。', source: '' });
    await j.act({ id: randomUUID(), type: 'reflect', source: '' });
    await j.act({ id: randomUUID(), type: 'addWord', text: '透透气', context: '图书馆太闷了' });
    await settle(j);
    const review = asked.find(a => a.form === '修复');
    asked.length = 0;
    const ranked = Object.fromEntries(j.priority().map((r) => [r.target.form, r.purpose]));
    assert.deepEqual(ranked, { 分心: 'weakness', 透透气: 'teach', 修复: 'review' });
    await j.curate();
    await j.act({ id: randomUUID(), type: 'practice', mode: 'Daily mix' });
    await settle(j);
    using plans = new DatabaseSync(box.path, { readOnly: true });
    const cards = plans.prepare("SELECT card FROM curation_preparations WHERE status IN ('assigned','ready') AND card->>'purpose' != 'material'")
      .all().map(row => JSON.parse(String(row.card)) as Stored['practice']['cards'][number]).sort((a,b) => a.answer.localeCompare(b.answer));
    assert.deepEqual(
      Object.fromEntries(cards.map(c => [c.targets?.[0], c.purpose])),
      { 分心: 'weakness', 透透气: 'teach', 修复: 'review' },
    );
    const lesson = cards.find(c => c.purpose === 'teach')!;
    assert.ok(lesson.teaching?.length, 'the new word is taught in beats');
    assert.equal((lesson as { kind?: string }).kind, 'lesson', 'and asked nothing on its lesson card');
    const message = Object.fromEntries(asked.map((a) => [a.form, a.message]));
    assert.equal((cards.find(c => c.answer === '分心') as { kind?: string }).kind, 'refresh');
    assert.equal(message['分心'], undefined, 'the refresh pair is generated together');
    assert.match(message['透透气'], /typed recall/, 'the paired recall is prepared with the lesson');
    assert.match(message['修复'] ?? review!.message, /recall exercise/);
    for (const a of asked.filter((x) => x.form !== 'material')) assert.deepEqual(a.forms, ['recall'], a.form + ' may only be recalled');
  } finally {
    j.close();
    box.done();
  }
});

test('reopened lessons mark the written target only where it is taught', async t => {
  const box = sandbox();
  t.after(box.done);
  await buildFixture(box.path);
  const form = '又';
  const original = { kind: 'chinese', text: '今天又下雨了。' };
  const comparison = { kind: 'chinese', text: '要是明天又下雨，就再等一天。' };
  const change = { id: 'the-change', parts: [original, comparison] };
  const correction = { form, line: '今天再下雨了。', flawedForm: '再', relatedForms: ['再'], eventId: 'notice', note: '' };
  body(box.path, s => Object.assign(s.practice.cards[0], {
    kind: 'lesson', purpose: 'teach', choices: [], prompt: form, answer: form, targets: [form],
    correction, teaching: [change],
  }));
  function reopen() {
    const j = openJournal(box.path, demo);
    try { return j.get().practice.card!.teaching; }
    finally { j.close(); }
  }
  const marked = { ...original, targetRanges: [{ start: 2, end: 3 }] };
  assert.deepEqual(reopen(), [{ ...change, parts: [marked, comparison] }], 'legacy inline contrast');
  assert.deepEqual(body(box.path).practice.cards[0].teaching, [change], 'display ranges stay out of storage');

  const contrast = { id: 'contrast', parts: [comparison] };
  body(box.path, s => { s.practice.cards[0].teaching = [{ ...change, parts: [original] }, contrast]; });
  assert.deepEqual(reopen(), [{ ...change, parts: [marked] }, contrast], 'separate contrast beat');

  const example = { kind: 'chinese', text: '🌦️今天又下雨，又刮风。' };
  const other = { kind: 'chinese', text: '带把伞吧。' };
  body(box.path, s => Object.assign(s.practice.cards[0], {
    correction: undefined, teaching: [{ id: 'example', parts: [example, other] }],
  }));
  assert.deepEqual(reopen(), [{ id: 'example', parts: [
    { ...example, targetRanges: [{ start: 5, end: 6 }, { start: 9, end: 10 }] },
    { ...other, targetRanges: [] },
  ] }]);

  const pattern = '把...看得太绝对';
  const sentence = { kind: 'chinese', text: '把门关上，别把这件事看得太绝对。' };
  const partial = { kind: 'chinese', text: '请把门关上。' };
  body(box.path, s => Object.assign(s.practice.cards[0], {
    prompt: pattern, answer: pattern, targets: [pattern], teaching: [{ id: 'example', parts: [sentence, partial] }],
  }));
  assert.deepEqual(reopen(), [{ id: 'example', parts: [
    { ...sentence, targetRanges: [{ start: 6, end: 7 }, { start: 10, end: 15 }] },
    { ...partial, targetRanges: [] },
  ] }]);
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

for (const [choice, outcome] of [
  ['remembered'], ['checked', 'confirmed'], ['checked', 'forgotten'], ['refreshed'],
] as const) {
  test(`fixture refresh: ${outcome ?? choice} records help, then the later recall supplies the evidence`, async () => {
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
      assert.deepEqual(opening.refreshTargetRanges?.map(({ start, end }) => opening.prompt.slice(start, end)), ['分心']);
      assert.deepEqual(opening.lookupParts, ['prompt']);
      assert.equal(opening.refreshMeaning, undefined);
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
      assert.equal(openings[0].text, choice);
      const attempt = j.getAttempt(action.id)!.attempt;
      assert.equal(attempt.answer, choice);
      assert.equal(attempt.checkOutcome, undefined);
      assert.equal(attempt.card.id, opening.id);
      assert.equal(attempt.card.followUp, undefined);
      assert.equal(attempt.result.correct, null);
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
      }
      if (choice === 'checked') {
        const card = j.get().practice.card!;
        assert.match(card.refreshMeaning!, /distract/i);
        assert.equal(card.answerReading, undefined);
        assert.equal(card.refresher, undefined);
      }
      assert.equal(j.getAttempt(action.id)!.attempt.answer, choice);
      if (choice !== 'remembered') {
        const card = j.get().practice.card!;
        assert.deepEqual(card.refreshTargetRanges, opening.refreshTargetRanges);
        assert.equal(card.lookupParts, undefined);
        await assert.rejects(j.act({ ...action, id: randomUUID() }), /not waiting/);
        const next = { id: randomUUID(), type: 'next' as const, cardId: opening.id };
        if (choice === 'refreshed')
          await assert.rejects(j.act({ ...next, checkOutcome: 'forgotten' }), /Check the meaning/);
        const advance = outcome === 'forgotten' ? { ...next, checkOutcome: outcome } : next;
        await j.act(advance);
        await j.act(advance);
      }
      const saved = j.getAttempt(action.id)!.attempt;
      assert.equal(saved.answer, choice);
      assert.equal(saved.checkOutcome, outcome);
      assert.equal(saved.result.correct, null);
      assert.equal(j.get().attempts.filter(a => a.card.id === opening.id).length, 1);
      assert.deepEqual(events(db).filter(e => e.kind === 'refresh'), openings);
      assert.deepEqual(j.priority(at).find(r => r.target.form === '分心'), before);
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
      assert.equal(state.practice.result?.feedback, correct ? '分心'
        : '分心\nThink of 分心 as your attention splitting between two things.');
      assert.equal(state.practice.card?.answerReading?.form, '分心');
      assert.match(state.practice.card!.answerReading!.pinyin, /^fēn\s*xīn$/u);
      assert.deepEqual(state.attempts.find(a => a.id === id)?.card.answerReading, state.practice.card?.answerReading);
      const event = eventById(db, id)!;
      assert.deepEqual([event.kind, event.ref, event.context.followUpTo, event.targets, event.context.correct],
        ['answer', recall.id, opening.id, ['分心'], correct]);
      assert.deepEqual(judgments(db).filter(x => x.eventId === id).map(x => [x.source, x.body]),
        [[correct ? 'rule:recall-v1' : 'tutor:recall-v1', { correct, targets: ['分心'] }]]);
      assert.equal(body(box.path).practice.cards.filter(c => (c as { followUpTo?: string }).followUpTo === opening.id).length, 1);
      if (!correct) {
        await wrapPractice(j);
        // Other outstanding fixture work can also finish during wrap-up.
        for (let i = 0; i < 8 && !j.get().practice.skipItems.some(item => item.attemptId === id); i++)
          await finishFixtureCard(j, box.path);
        const retry = j.get().practice.card!;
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

test('a legacy refresh session resumes its help or checks the prepared meaning without a stored gloss', async t => {
  // Older sessions kept the choice on the card and had no refresh attempt row or target offsets.
  for (const choice of ['refreshed', undefined, 'checked'] as const) {
    const box = sandbox();
    t.after(box.done);
    await buildFixture(box.path);
    body(box.path, s => {
      const current = s.practice.cards[0];
      Object.assign(current, { kind: 'refresh', prompt: '去车站时，我还是容易分心。', answer: '分心', targets: ['分心'],
        refreshChoice: choice, refresher: { note: '分心 (fēnxīn) means to lose focus. The noise draws attention away.',
          callback: 'You used it at the station.' },
        followUp: { id: 'reserved-recall', kind: 'recall', prompt: 'Working in a quiet room helps me avoid ____.', answer: '分心',
          choices: [], targets: ['分心'], followUpTo: current.id, explanation: '' } });
    });
    const j = openJournal(box.path, demo);
    try {
      const card = j.get().practice.card!;
      assert.ok(card.refreshTargetRanges?.length);
      assert.ok(!j.get().attempts.some(a => a.card.id === card.id && a.card.kind === 'refresh'));
      if (choice === 'refreshed') {
        assert.equal(card.refresher?.callback, 'You used it at the station.');
      } else if (choice === 'checked') {
        assert.equal(card.refreshMeaning, '分心 means to lose focus.');
        const id = randomUUID();
        await j.act({ id, cardId: card.id, type: 'next', checkOutcome: 'forgotten' });
        const attempt = j.getAttempt(id)!.attempt;
        assert.equal(attempt.answer, 'checked');
        assert.equal(attempt.checkOutcome, 'forgotten');
        assert.equal(attempt.card.followUp, undefined);
      } else {
        const checked = await j.act({ id: randomUUID(), cardId: card.id, type: 'refreshChoice', choice: 'checked' });
        assert.equal(checked.practice.card?.refreshMeaning, '分心 means to lose focus.');
        const reserved = (await wrapPractice(j)).practice.card;
        assert.equal(reserved?.id, 'reserved-recall');
        assert.equal(reserved.prompt, 'Working in a quiet room helps me avoid ____.');
        assert.equal(reserved.hint, undefined);
      }
      await settle(j);
    } finally { j.close(); }
  }
});

/** Move through the fixture using the reference reply for incidental cards. */
async function finishFixtureCard(j: Journal, path: string) {
  const card = j.get().practice.card!;
  if (card.kind === 'lesson') await j.act({ id: randomUUID(), type: 'next', cardId: card.id });
  else if (card.kind === 'refresh') await j.act({ id: randomUUID(), type: 'refreshChoice', cardId: card.id, choice: 'remembered' });
  else if (card.kind === 'reminder') await answerAndNext(j, "I've got this");
  else if (card.kind === 'read') {
    await j.act({ id: randomUUID(), type: 'reveal', cardId: card.id });
    await answerAndNext(j, 'Knew it');
  } else await answerAndNext(j, body(path).practice.cards.find(c => c.id === card.id)!.answer);
  await settle(j);
}

test('the offline week serves a read check in the sentence of its latest lookup', async t => {
  const box = sandbox();
  await buildFixture(box.path);
  const j = openJournal(box.path, demo);
  t.after(() => { j.close(); box.done(); });
  let card = j.get().practice.card;
  for (let i = 0; i < 20 && card && card.kind !== 'read'; i++) {
    await finishFixtureCard(j, box.path);
    card = j.get().practice.card;
  }
  assert.ok(card?.kind === 'read');
  assert.equal(card.readCheck?.form, '一群');
  const { context } = card.readCheck;
  const source = j.readingParagraphs('after-the-show');
  assert.ok(context && source?.some(p => p.text.includes(context)));
  assert.equal(card.readCheck.meaning, undefined);
  assert.equal(card.readCheck.pinyin, undefined);
  const revealed = await j.act({ id: randomUUID(), type: 'reveal', cardId: card.id });
  assert.equal(revealed.practice.card?.readCheck?.pinyin, 'yì qún');
  assert.equal(revealed.practice.card?.readCheck?.meaning, 'A group of people.');
});

test('a revealed fixture word rotates through fresh clozes, survives reopening, and closes after two recalls', async () => {
  const box = sandbox();
  await buildFixture(box.path);
  let calls = 0;
  const backend = { ...demo, tutor: async (ctx: TurnContext) => {
    if (ctx.trigger === 'wordVariant') calls++;
    return demoTutor(ctx);
  } };
  let j = openJournal(box.path, backend);
  const db = new DatabaseSync(box.path, { readOnly: true });
  try {
    // Reach the refresh recall for 分心 in the fixture's running Daily mix.
    for (let i = 0; i < 15; i++) {
      const card = j.get().practice.card!;
      if (card.kind === 'recall' && body(box.path).practice.cards.find(c => c.id === card.id)?.answer === '分心') break;
      await finishFixtureCard(j, box.path);
    }
    const original = j.get().practice.card!;
    assert.equal(original.kind, 'recall');
    const reveal = { type: 'reveal' as const, cardId: original.id, id: randomUUID() };
    const item = { form: '分心', attemptId: reveal.id };
    assert.deepEqual((await j.act(reveal)).practice.skipItems, [item]);
    await j.act(reveal);
    await settle(j);
    assert.ok(['alternate-original', 'least-recent'].includes(String(eventById(db, reveal.id)?.context.wordRetryPolicy)));
    assert.equal(calls, 1, 'replaying the submission prepares one alternative');
    j.close();
    j = openJournal(box.path, backend);
    const served = new Set(j.get().attempts.map(a => a.card.prompt));
    await j.act({ type: 'next', id: randomUUID(), cardId: original.id });
    for (let i = 0; i < 2; i++) {
      assert.ok(!j.get().practice.skipItems.some(it => it.attemptId === reveal.id));
      served.add(j.get().practice.card!.prompt);
      await finishFixtureCard(j, box.path);
    }
    const variant = j.get().practice.card!;
    assert.deepEqual(j.get().practice.skipItems, [item]);
    assert.equal(variant.kind, 'recall');
    assert.match(variant.prompt, /[_＿]+/);
    assert.doesNotMatch(variant.prompt, /分心/);
    assert.ok(!served.has(variant.prompt), 'the first retry has a different sentence');
    assert.equal(calls, 1, 'reopening keeps the prepared variant');
    let previousCue = original.prompt;
    const cues = new Set([original.prompt]);
    const answers = [['放心', false], ['分心', true], ['放心', false], ['分心', true], ['分心', true]] as const;
    for (const [index, [typed, correct]] of answers.entries()) {
      for (let i = 0; i < 8 && !j.get().practice.skipItems.some(it => it.attemptId === reveal.id); i++)
        await finishFixtureCard(j, box.path);
      const card = j.get().practice.card!;
      assert.deepEqual(j.get().practice.skipItems, [item], 'the same lapse stays open');
      assert.notEqual(card.prompt, previousCue, 'rotate when another cue is available');
      previousCue = card.prompt;
      cues.add(card.prompt);
      const eventId = randomUUID();
      const response = await j.act({ type: 'answer', id: eventId, cardId: card.id, answer: typed });
      assert.equal(response.practice.result?.correct, correct);
      assert.deepEqual(response.practice.skipItems, index === answers.length - 1 ? [] : [item]);
      assert.equal(!!response.practice.result?.oneCorrectLeft, index === 1 || index === 3);
      const event = eventById(db, eventId)!;
      assert.deepEqual([event.kind, event.ref, event.context.retryOf, event.context.sourceAnswerId, event.targets],
        ['answer', card.id, original.id, reveal.id, ['分心']]);
      assert.deepEqual(judgments(db).filter(x => x.eventId === eventId).map(x => [x.source, x.body]),
        [[correct ? 'rule:recall-v1' : 'tutor:recall-v1', { correct, targets: ['分心'] }]]);
      await settle(j);
      if (index === answers.length - 1) await wrapPractice(j);
      else await j.act({ type: 'next', id: randomUUID(), cardId: card.id });
    }
    for (let i = 0; i < 8 && !j.get().practice.session?.ended; i++) {
      assert.ok(!j.get().practice.skipItems.some(it => it.attemptId === reveal.id));
      await finishFixtureCard(j, box.path);
    }
    assert.ok(j.get().practice.session?.ended, 'the second success after the last miss closes the item');
    assert.ok(cues.size <= 3, 'the word has its original cue and at most two variants');
    assert.equal(calls, 2, 'extra misses reuse the two alternatives');
  } finally {
    db.close();
    j.close();
    box.done();
  }
});

/** Start at a typed recall with an earlier source still waiting on the same word. */
for (const [action, source] of [['release', 'lesson'], ['release', 'refresh'], ['release', 'callback'], ['flag', 'callback']] as const) {
  test(`${action} on a word lapse leaves a ${source} recall on the same expression owing one answer`, async () => {
    const box = sandbox();
    let started!: () => void;
    let finish!: () => void;
    const preparing = new Promise<void>(resolve => { started = resolve; });
    const gate = new Promise<void>(resolve => { finish = resolve; });
    const j = openJournal(box.path, { ...demo, tutor: async ctx => {
      if (ctx.trigger !== 'miss') return demoTutor(ctx);
      started();
      if (action === 'flag') await gate;
      return action === 'flag'
        ? { reply: '修复 emphasizes restoring the toy to its original condition.' }
        : { reply: '修好 also works here.', retry: { choice: 'release', reason: 'Both convey restoring the item to working order.' } };
    } });
    const form = '修复';
    const miss = randomUUID();
    const exercise = { id: 'typed', kind: 'recall', source: 'practice', prompt: 'Restore a damaged toy.',
      choices: [], answer: form, accepted: [], explanation: 'Restore the toy.', targets: [form] };
    const closer = { ...exercise, id: 'other-recall', prompt: 'Restore the manuscript.', followUpTo: 'other-source',
      ...(source === 'callback' && { sourceAnswerId: 'earlier-correction' }) };
    const other = { ...exercise, id: 'other-source', kind: source === 'callback' ? 'open' : source, followUp: closer };
    try {
      body(box.path, b => Object.assign(b.practice, { started: true, mode: 'Daily mix', cards: [other, exercise], index: 1,
        result: null, session: { ...newSession(new Date()), stopped: 'exhausted' } }));
      const answered = j.act({ type: 'answer', id: miss, cardId: exercise.id, answer: '修好' });
      const flag = { type: 'flagExercise', id: randomUUID(), attemptId: miss } as const;
      if (action === 'flag') {
        await Promise.race([preparing, answered.then(() => assert.fail('Grading finished before the tutor call.'))]);
        assert.deepEqual(body(box.path).practice.wordLapses ?? [], [], 'pending answers do not open a word lapse');
        await assert.rejects(j.act(flag), /waiting for tutor/);
        finish();
      }
      const graded = await answered;
      assert.equal(graded.practice.result?.correct, false);
      const result = action === 'flag' ? await j.act(flag) : graded;
      if (action === 'flag') assert.ok(result.attempts.find(attempt => attempt.id === miss)?.flagged);
      await settle(j);
      assert.deepEqual(result.practice.skipItems, [], 'the miss has released its interest in the other recall');
      const next = await wrapPractice(j);
      assert.deepEqual([next.practice.card?.id, next.practice.card?.prompt], [closer.id, closer.prompt]);
      const end = await answerAndNext(j, form);
      assert.ok(end.practice.session?.ended, 'the surviving recall carries no extra word-lapse retrieval');
    } finally {
      finish();
      j.close();
      box.done();
    }
  });
}

test('a contrast serves as the first word variant and a later release closes the existing lapse', async () => {
  const box = sandbox();
  const form = '修复';
  const cue = 'The doll broke. You bring it to the workshop for repairs.';
  const fresh = '工程师正在____损坏的数据。';
  let variantCalls = 0;
  const j = openJournal(box.path, { ...demo, tutor: async ctx => {
    if (ctx.trigger === 'ask') return { reply: 'Queued.', action: { kind: 'practice', title: 'Recall', detail: cue,
      exercise: { kind: 'recall', prompt: cue, answer: form, choices: [], accepted: [], explanation: 'Restore the item.' } } };
    if (ctx.trigger === 'followUp') return { exercise: { prompt: fresh, hint: 'restore', translation: 'Engineers are restoring the damaged data.', explanation: 'Restore the damaged data.', accepted: [] } };
    if (ctx.trigger === 'miss' && ctx.message === '修理') return {
      reply: '修理 works for a toy. 修复 also applies to damaged data.',
      retry: { choice: 'contrast', reason: 'Data restoration brings out a different use.' },
      followUp: { kind: 'recall', form, reason: 'Contrast mechanical repair with data restoration.' },
    };
    if (ctx.trigger === 'miss') return { reply: '修好 works here too.',
      retry: { choice: 'release', reason: 'The answer fits the repair job.' } };
    if (ctx.trigger === 'wordVariant') variantCalls++;
    return demoTutor(ctx);
  } });
  const db = new DatabaseSync(box.path);
  try {
    await j.act({ type: 'tutor', id: randomUUID(), message: 'Queue this exercise.', surface: 'home', source: '' });
    const original = (await j.act({ type: 'practice', mode: 'Daily mix', id: randomUUID() })).practice.card!;
    const miss = randomUUID();
    await j.act({ type: 'answer', id: miss, cardId: original.id, answer: '修理' });
    await settle(j);
    const contrast = (await wrapPractice(j)).practice.card!;
    assert.deepEqual([contrast.kind, contrast.prompt], ['recall', fresh]);
    assert.deepEqual(events(db).filter(e => e.kind === 'callback').map(e => [e.ref, e.context.cardId]), [[miss, contrast.id]]);
    const correct = randomUUID();
    await j.act({ type: 'answer', id: correct, cardId: contrast.id, answer: form });
    assert.equal(eventById(db, correct)?.context.wordVariant, true);
    const second = (await j.act({ type: 'next', id: randomUUID(), cardId: contrast.id })).practice.card!;
    assert.equal(second.prompt, cue, 'the original rotates in after one success on the contrast');
    const released = await j.act({ type: 'answer', id: randomUUID(), cardId: second.id, answer: '修好' });
    assert.equal(released.practice.result?.correct, false);
    assert.deepEqual(released.practice.skipItems, []);
    const end = await j.act({ type: 'next', id: randomUUID(), cardId: second.id });
    assert.ok(end.practice.session?.ended, 'the tutor can release the whole lapse on a later miss');
    assert.equal(variantCalls, 0, 'the contrast supplies this miss’s variant');
  } finally {
    db.close();
    j.close();
    box.done();
  }
});

for (const unavailable of ['two variants already prepared', 'legacy retry already visible'] as const) {
  test(`word contrast keeps the retry when ${unavailable}`, { timeout: 5000 }, async () => {
    const box = sandbox();
    const form = '修复';
    const cue = 'Restore the antique lamp.';
    const contrast = '用这个工具可以____损坏的文件。';
    let started!: () => void;
    let finish!: () => void;
    const preparing = new Promise<void>(resolve => { started = resolve; });
    const gate = new Promise<void>(resolve => { finish = resolve; });
    const legacy = unavailable === 'legacy retry already visible';
    let late = false;
    const j = openJournal(box.path, { ...demo, tutor: async ctx => {
      if (ctx.trigger === 'wordVariant') throw new Error('No new fixture variants.');
      if (ctx.trigger === 'followUp') return { exercise: { prompt: contrast, hint: 'restore', translation: 'This tool can restore the damaged file.', accepted: [], explanation: 'Recover the file.' } };
      if (ctx.trigger !== 'miss') return demoTutor(ctx);
      if (legacy) {
        if (!late) return { reply: '' };
        started();
        await gate;
      }
      return { reply: '修理 fits. 修复 extends to data recovery.', retry: { choice: 'contrast', reason: 'Distinguish restoring data.' },
        followUp: { kind: 'recall', form, reason: 'Recall the use with damaged files.' } };
    } });
    const db = new DatabaseSync(box.path);
    const miss = randomUUID();
    const existing = ['The painting needs restoration.', 'Repair damage to the garden wall.']
      .map(prompt => ({ prompt, explanation: 'Restore it.', accepted: [] }));
    const exercise = { id: 'lamp', kind: 'recall', source: 'practice', prompt: cue, choices: [], answer: form,
      accepted: [], explanation: 'Restore the lamp.', targets: [form] };
    let feedback: ReturnType<Journal['act']> | undefined;
    try {
      body(box.path, b => Object.assign(b.practice, { started: true, mode: 'Daily mix', cards: [exercise], index: 0,
        session: { ...newSession(new Date()), stopped: 'exhausted' },
        wordLapses: legacy ? [] : [{
          form, firstMissId: 'old-miss', sourceAnswerId: 'old-miss', remaining: 1, pending: [], policy: 'least-recent', variants: existing,
        }],
      }));
      const action = { type: 'answer', id: miss, cardId: exercise.id, answer: '修理' } as const;
      await j.act(action);
      const next = () => j.act({ type: 'next', id: randomUUID(), cardId: exercise.id });
      if (legacy) {
        await settle(j);
        markLegacyFeedbackPending(box.path, miss);
        late = true;
        feedback = j.act(action);
        await Promise.race([preparing, feedback.then(() => assert.fail('Legacy feedback did not start.'))]);
      }
      const shown = (await next()).practice.card;
      assert.equal(shown?.prompt, cue);
      finish();
      await feedback;
      await settle(j);
      assert.equal(j.get().practice.card?.id, shown.id);
      assert.ok(judgments(db).some(j => j.eventId === miss && j.source === 'tutor' &&
        !!j.body && typeof j.body === 'object' && 'choice' in j.body && j.body.choice === 'contrast' &&
        'effectiveChoice' in j.body && j.body.effectiveChoice === 'keep'));
      assert.ok(events(db).every(event => event.kind !== 'callback' || event.ref !== miss));
      const { wordLapses } = body(box.path).practice;
      assert.ok(wordLapses);
      assert.ok(wordLapses.every(lapse => lapse.variants.every(v => v.prompt !== contrast)));
      if (!legacy) assert.deepEqual(wordLapses.flatMap(l => l.variants), existing);
    } finally {
      finish();
      await feedback?.catch(() => undefined);
      db.close();
      j.close();
      box.done();
    }
  });
}

test('pending feedback from a legacy miss cannot release a retry the learner already skipped', async () => {
  const box = sandbox();
  let finish!: () => void;
  let started!: () => void;
  const preparing = new Promise<void>(resolve => { started = resolve; });
  const gate = new Promise<void>(resolve => { finish = resolve; });
  let late = false;
  const j = openJournal(box.path, { ...demo, tutor: async ctx => {
    if (ctx.trigger === 'ask') return recallCard();
    if (ctx.trigger !== 'miss' || !late) return demoTutor(ctx);
    started();
    await gate;
    return { reply: '同样 can also convey “too”.', retry: { choice: 'release', reason: 'Both can describe doing the same thing.' } };
  } });
  const db = new DatabaseSync(box.path);
  let feedback: ReturnType<Journal['act']> | undefined;
  try {
    await j.act({ type: 'tutor', id: randomUUID(), message: 'Queue a recall.', surface: 'home', source: '' });
    const original = (await j.act({ type: 'practice', mode: 'Daily mix', id: randomUUID() })).practice.card!;
    assert.equal(original.kind, 'recall');
    const miss = randomUUID();
    const action = { type: 'answer', id: miss, cardId: original.id, answer: '同样' } as const;
    await j.act(action);
    const event = eventById(db, miss);
    assert.equal(event?.context.correct, false);
    await settle(j);
    markLegacyFeedbackPending(box.path, miss);
    late = true;
    feedback = j.act(action);
    await Promise.race([preparing, feedback.then(() => assert.fail('Legacy feedback did not start.'))]);
    const [item] = j.get().practice.skipItems;
    assert.deepEqual(item, { attemptId: miss, form: '也' });
    await j.act({ type: 'skipForToday', id: randomUUID(), cardId: original.id, ...item });
    finish();
    const result = await feedback;
    assert.equal(result.practice.result?.outcome, undefined);
    assert.equal(result.practice.result?.retryReleased, undefined);
    assert.deepEqual(eventById(db, miss), event);
    assert.ok(judgments(db).some(j => j.eventId === miss && j.source === 'tutor' &&
      !!j.body && typeof j.body === 'object' && 'effectiveChoice' in j.body && j.body.effectiveChoice === 'keep'));
  } finally {
    finish();
    await feedback?.catch(() => undefined);
    db.close();
    j.close();
    box.done();
  }
});

function heldWordVariant() {
  let signal!: () => void;
  let release!: () => void;
  const started = new Promise<void>(resolve => { signal = resolve; });
  const gate = new Promise<void>(resolve => { release = resolve; });
  const tutor = async (ctx: TurnContext): Promise<TutorResult> => {
    if (ctx.trigger !== 'wordVariant') return demoTutor(ctx);
    signal();
    await gate;
    return { wordVariant: {
      sentence: '师傅正在修复被水泡坏的照片。', hint: 'restore', translation: 'The restorer is restoring water-damaged photos.',
      pinyin: 'xiūfù', accepted: ['修復'], explanation: '修复 restores the damaged image.',
    } };
  };
  return { tutor, started, release };
}

for (const ready of ['during the gap', 'after the retry appears'] as const) {
  test(`a variant completed ${ready} uses the next available retry`, { timeout: 5000 }, async () => {
    const box = sandbox();
    const held = heldWordVariant();
    const j = openJournal(box.path, { ...demo, tutor: held.tutor });
    const db = new DatabaseSync(box.path, { readOnly: true });
    try {
      seedCatalogue(box.path);
      const original = (await j.act({ type: 'practice', mode: 'Daily mix', id: randomUUID() })).practice.card!;
      assert.equal(original.kind, 'choice');
      const id = randomUUID();
      const result = await j.act({ type: 'answer', id, cardId: original.id, answer: '修理' });
      assert.equal(result.practice.result?.correct, false);
      await held.started;
      assert.equal(eventById(db, id)?.context.correct, false, 'the miss is durable during generation');
      await j.act({ type: 'next', id: randomUUID(), cardId: original.id });
      for (let i = 0; i < 2; i++) {
        const card = j.get().practice.card!;
        await answerAndNext(j, body(box.path).practice.cards.find(c => c.id === card.id)!.answer);
        if (i === 0 && ready === 'during the gap') {
          held.release();
          await settle(j);
        }
      }
      if (ready === 'after the retry appears') {
        const fallback = j.get().practice.card!;
        assert.deepEqual([fallback.kind, fallback.prompt, fallback.choices], ['choice', original.prompt, original.choices]);
        held.release();
        await settle(j);
        assert.deepEqual(j.get().practice.card, fallback, 'late preparation never swaps a visible exercise');
        await answerAndNext(j, '修复');
      }
      const variant = j.get().practice.card!;
      assert.equal(variant.kind, 'recall');
      assert.match(variant.prompt, /照片/);
      assert.doesNotMatch(variant.prompt, /修复|修復/);
      const success = randomUUID();
      const response = await j.act({ type: 'answer', id: success, cardId: variant.id, answer: '修復' });
      assert.equal(response.practice.result?.correct, true);
      assert.deepEqual(response.practice.skipItems, ready === 'during the gap' ? [{ form: '修复', attemptId: id }] : []);
      assert.deepEqual([eventById(db, success)?.context.retryOf, eventById(db, success)?.context.sourceAnswerId], [original.id, id]);
      assert.ok(judgments(db).some(row => row.eventId === success && row.source === 'rule:recall-v1'));
    } finally {
      held.release();
      db.close();
      j.close();
      box.done();
    }
  });
}

test('flagging the miss during variant preparation withdraws the open work', { timeout: 5000 }, async () => {
  const box = sandbox();
  const held = heldWordVariant();
  const j = openJournal(box.path, { ...demo, tutor: held.tutor });
  try {
    seedCatalogue(box.path);
    const card = (await j.act({ type: 'practice', mode: 'Daily mix', id: randomUUID() })).practice.card!;
    const id = randomUUID();
    await j.act({ type: 'reveal', id, cardId: card.id });
    await held.started;
    const flagged = await j.act({ type: 'flagExercise', id: randomUUID(), attemptId: id });
    assert.deepEqual(flagged.practice.skipItems, []);
    held.release();
    await settle(j);
    const end = await wrapPractice(j);
    assert.ok(end.practice.session?.ended, 'a late variant cannot reopen a flagged miss');
    assert.equal(end.practice.canReviewMisses, false);
  } finally {
    held.release();
    j.close();
    box.done();
  }
});

for (const [kind, form, cue, successes] of [
  ['word', '图书馆', 'Library.', 2],
  ['expression', '加油', 'Cheer on a friend who is running their first race.', 1],
  ['construction', '一旦', '____发现漏水，就关掉水阀。', 1],
] as const) {
  test(`a recorded ${kind} keeps its coverage policy when no variant can be generated`, async () => {
    const box = sandbox();
    let calls = 0;
    const j = openJournal(box.path, { ...demo, tutor: async ctx => {
      if (ctx.trigger === 'wordVariant') { calls++; throw new Error('Tutor unavailable'); }
      if (ctx.trigger === 'ask') return { reply: 'Queued.', action: { kind: 'practice', title: 'Recall', detail: cue,
        exercise: { kind: 'recall', prompt: cue, answer: form, choices: [], accepted: [], explanation: cue,
          ...(kind === 'construction' && { hint: 'once', translation: 'Once you notice a leak, turn off the water.' }) } } };
      return demoTutor(ctx);
    } });
    const db = new DatabaseSync(box.path);
    try {
      await j.act({ type: 'tutor', id: randomUUID(), message: 'Queue this exercise.', surface: 'home', source: '' });
      const original = (await j.act({ type: 'practice', mode: 'Daily mix', id: randomUUID() })).practice.card!;
      upsertTarget(db, { form, kind, origin: 'imported', at: new Date().toISOString() });
      const attemptId = randomUUID();
      await j.act({ type: 'reveal', id: attemptId, cardId: original.id });
      await settle(j);
      assert.equal(calls, kind === 'word' ? 1 : 0);
      await wrapPractice(j);
      for (let i = 0; i < successes; i++) {
        assert.equal(j.get().practice.card?.prompt, cue);
        assert.deepEqual(j.get().practice.skipItems, [{ form, attemptId }]);
        await answerAndNext(j, form);
      }
      assert.ok(j.get().practice.session?.ended);
      assert.equal(calls, kind === 'word' ? 1 : 0, 'a correct answer never starts a generation');
    } finally {
      db.close();
      j.close();
      box.done();
    }
  });
}

test('skipping an unanswered word variant withholds the original choice for the learner day', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-11-28T04:55:00Z') });
  const box = sandbox();
  await buildFixture(box.path);
  const j = openJournal(box.path, demo);
  const db = new DatabaseSync(box.path, { readOnly: true });
  try {
    await j.act({ type: 'timeZone', id: randomUUID(), timeZone: 'America/New_York' });
    const original = j.get().practice.card!;
    assert.equal(original.kind, 'choice');
    const id = randomUUID();
    await j.act({ type: 'reveal', id, cardId: original.id });
    await settle(j);
    await j.act({ type: 'next', id: randomUUID(), cardId: original.id });
    for (let i = 0; i < 2; i++) await finishFixtureCard(j, box.path);
    const variant = j.get().practice.card!;
    assert.equal(variant.kind, 'recall');
    assert.notEqual(variant.prompt, original.prompt);
    assert.deepEqual(j.get().practice.skipItems, [{ form: '只是', attemptId: id }]);
    const skip = randomUUID();
    const response = await j.act({ type: 'skipForToday', id: skip, cardId: variant.id, attemptId: id, form: '只是' });
    assert.ok(response.attempts.every(a => a.card.id !== variant.id));
    assert.deepEqual([eventById(db, skip)?.kind, eventById(db, skip)?.ref, eventById(db, skip)?.targets], ['skip', id, ['只是']]);
    assert.deepEqual(eventById(db, skip)?.context.forms, ['只是'], 'the cloze also accepts 只, a separate word');
    const past = () => j.act({ type: 'practice', id: randomUUID(), mode: 'Past mistakes' });
    assert.notEqual((await past()).practice.card?.id, original.id);
    await j.act({ type: 'practice', id: randomUUID(), mode: 'Daily mix' });
    t.mock.timers.setTime(Date.parse('2026-11-28T05:00:00Z'));
    assert.equal((await past()).practice.card?.id, original.id);
  } finally {
    db.close();
    j.close();
    box.done();
  }
});

const marriageCard = {
  kind: 'recall' as const, prompt: 'At a wedding, wish the couple a long life together.',
  answer: '白首偕老', accepted: ['白头偕老'], choices: [], explanation: '白首偕老 wishes a couple a lifetime together.',
};

for (const contrast of [false, true]) {
  test(`a correction under another spelling shares the word lapse${contrast ? ' and preserves the spelling of its contrast' : ' and leaves room for a Mandarin cloze'}`, async () => {
    const box = sandbox();
    const correction = 'Tell reception you have a visitor coming so it goes on the record.';
    const word = '报备';
    const j = openJournal(box.path, { ...demo, tutor: async ctx => {
      if (ctx.trigger === 'ask') return { reply: 'Queued.', action: { kind: 'practice', title: word, detail: 'Notify in advance.',
        exercise: { kind: 'recall', prompt: 'Notify the organizers of the change for their records.', answer: word,
          accepted: ['報備'], choices: [], explanation: '报备 means to notify someone so the change is on record.' } } };
      if (ctx.trigger === 'followUp' && ctx.message === '通知') return { exercise: {
        prompt: '学校要求学生出游前向老师____。', hint: 'file the plan in advance',
        translation: 'The school requires students to report plans to teachers before a trip.',
        accepted: [], explanation: 'Put the travel plan on record.' } };
      if (ctx.trigger === 'followUp') return { exercise: { prompt: correction, accepted: [word], explanation: 'Early notice lets reception prepare.' } };
      if (ctx.trigger === 'miss' && ctx.message === '通知') return { reply: '報備 means notifying the office for its records.',
        retry: { choice: 'contrast', reason: 'The plan needs to be on record.' },
        followUp: { kind: 'recall', form: '報備', reason: 'File advance notice.' } };
      if (ctx.trigger === 'miss') return { reply: '可以说報備。', followUp: { kind: 'recall', form: '報備', reason: 'Give advance notice.' } };
      return demoTutor(ctx);
    } });
    const db = new DatabaseSync(box.path, { readOnly: true });
    try {
      await j.act({ type: 'tutor', id: randomUUID(), message: 'Queue practice.', surface: 'home', source: '' });
      const first = (await j.act({ type: 'practice', mode: 'Daily mix', id: randomUUID() })).practice.card!;
      const miss = randomUUID();
      await j.act({ type: 'answer', id: miss, cardId: first.id, answer: '登记' });
      await settle(j);
      const callback = (await wrapPractice(j)).practice.card!;
      assert.equal(callback.prompt, correction);
      if (contrast) {
        await j.act({ id: randomUUID(), type: 'answer', cardId: callback.id, answer: '通知' });
        await settle(j);
        const corrected = (await j.act({ id: randomUUID(), type: 'next', cardId: callback.id })).practice.card!;
        assert.match(corrected.prompt, /出游/);
        // Further misses rotate the existing two variants and the original, until the contrast returns.
        let card = (await answerAndNext(j, '我不知道')).practice.card!;
        assert.notEqual(card.prompt, corrected.prompt);
        for (let i = 0; i < 4 && card.prompt !== corrected.prompt; i++) card = (await answerAndNext(j, '我不知道')).practice.card!;
        assert.equal(card.prompt, corrected.prompt);
        const id = randomUUID();
        const result = await j.act({ type: 'answer', id, cardId: card.id, answer: '報備' });
        assert.equal(result.practice.result?.correct, true);
        assert.equal(eventById(db, id)?.context.reference, '報備');
        return;
      }
      const variant = (await answerAndNext(j, '報備')).practice.card!;
      assert.match(variant.prompt, /换班.*____/);
      const id = randomUUID();
      const done = await j.act({ type: 'answer', id, cardId: variant.id, answer: '報備' });
      assert.equal(done.practice.result?.correct, true);
      assert.deepEqual(done.practice.skipItems, []);
      const event = eventById(db, id)!;
      assert.deepEqual([event.targets, event.context.sourceAnswerId, event.context.retryOf], [[word], miss, first.id]);
      assert.equal(events(db).filter(e => e.kind === 'callback').length, 1);
    } finally { db.close(); j.close(); box.done(); }
  });
}

for (const answer of [marriageCard.answer, ...marriageCard.accepted]) {
  test('a revealed recall returns after two cards on each miss and closes on ' + answer, async () => {
    const box = sandbox();
    const j = openJournal(box.path, { ...demo, tutor: async ctx => {
      if (ctx.trigger === 'ask') return { reply: 'Queued.', action: {
        kind: 'practice', title: 'Wedding wishes', detail: 'At a wedding', exercise: marriageCard,
      } };
      return demoTutor(ctx);
    } });
    const db = new DatabaseSync(box.path, { readOnly: true });
    try {
      await j.act({ id: randomUUID(), type: 'tutor', message: 'Queue a wedding wish.', surface: 'home', source: '' });
      for (const message of ['演出散场了。', '阳台上有麻雀。', '我出去透透气。', '这些数据需要修复。'])
        await j.act({ type: 'chat', id: randomUUID(), message, source: '' });
      await j.curate();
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
      const end = await wrapPractice(j);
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
    seedCatalogue(box.path);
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
    await wrapPractice(j);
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
    await settle(j);
    assert.deepEqual(j.get().practice.skipItems, [{ form: '过来吃', attemptId: answer.id }]);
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

for (const firstCloser of ['retry', 'callback'] as const) {
  test(`a choice ${firstCloser}, a refresh and a second miss with a correction all survive reload and finish during wrap-up`, async () => {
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
      if (ctx.trigger === 'wordVariant') throw new Error('No new cloze available');
      if (ctx.trigger === 'practice') {
        practiceCalls++;
        if (ctx.practiceWord?.title === '也') return recallCard();
      }
      if (ctx.trigger === 'followUp' && ctx.message === '又') return { exercise: { prompt: '他____来了。', hint: 'again', translation: 'He came again.', accepted: [], explanation: '又 marks repetition.' } };
      if (ctx.trigger === 'followUp' && ctx.message === '才刚') return { exercise: { prompt: '我____看看。', hint: 'just', translation: 'I’m just browsing.', accepted: [], explanation: '只是 limits what you came to do.' } };
      if (ctx.trigger === 'miss') {
        availability.push(!!ctx.callbackAvailable);
        if (ctx.message === '才刚' && firstCloser === 'retry') return { reply: '只是 describes merely doing something.' };
        if (ctx.message === '才刚') return { reply: '只是 describes merely doing something.',
          followUp: { kind: 'recall', form: '只是', reason: 'Clarify what “only” limits.' } };
        return { reply: '又 means “again”.', followUp: { kind: 'recall', form: '又', reason: 'The learner confused “also” and “again”.' } };
      }
      return demoTutor(ctx);
    } };
    let j = openJournal(box.path, backend);
    const db = new DatabaseSync(box.path);
    try {
      await j.act({ id: randomUUID(), type: 'chat', message: '我老是 get distracted。', source: '' });
      await j.act({ id: randomUUID(), type: 'reflect', source: '' });
      await j.act({ id: randomUUID(), type: 'tutor', message: 'Queue practice for 只是', surface: 'home', source: '' });
      await settle(j);
      upsertTarget(db, { form: '也', origin: 'noticed', at: new Date().toISOString() });
      void j.curate();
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
      const target = next.practice.card!;
      assert.equal(target.kind, 'recall');
      assert.equal(target.purpose, 'review');
      const secondMiss = randomUUID();
      await j.act({ id: secondMiss, type: 'answer', cardId: target.id, answer: '又' });
      await settle(j);
      const result = j.get();
      assert.deepEqual(result.practice.skipItems.map(item => item.form).sort(), ['也', '又'].sort());
      assert.deepEqual(availability, [true, true], 'feedback can open a different correction while a refresh is open');
      assert.deepEqual(events(db).filter(e => e.kind === 'callback').map(e => e.ref),
        firstCloser === 'retry' ? [secondMiss] : [firstMiss, secondMiss]);
      await settle(j);
      j.close();
      j = openJournal(box.path, backend);
      assert.deepEqual(j.get().practice.skipItems, result.practice.skipItems);
      await settle(j);
      const prepared = [practiceCalls, refreshCalls];
      await wrapPractice(j);
      // Both missed words owe two correct answers. The refresh and unrelated correction owe one each.
      const owed = ['只是', '分心', '也', '又', '只是', '也'];
      while (owed.length) {
        const card = j.get().practice.card!;
        const form = body(box.path).practice.cards.find(c => c.id === card.id)!.answer;
        const index = owed.indexOf(form);
        assert.notEqual(index, -1, 'unexpected extra closer for ' + form);
        const firstAnswer = owed.indexOf(form, index + 1) !== -1;
        owed.splice(index, 1);
        if (form === '只是' && (firstCloser === 'retry' || !firstAnswer && card.kind === 'choice')) {
          assert.equal(card.kind, 'choice');
          assert.equal(card.prompt, opener.prompt);
          assert.deepEqual(card.choices, opener.choices);
        } else assert.equal(card.kind, 'recall', 'no opening or unrelated material during wrap-up');
        if (form === '只是' && firstCloser === 'callback' && firstAnswer)
          assert.match(card.translation!, /just browsing/, 'the callback serves as the retry of the missed choice');
        if (form === '也') assert.equal(card.prompt, target.prompt, 'the other correction leaves the original retry open');
        if (form === '又') {
          const before = j.get().attempts;
          const skipped = await j.act({ id: randomUUID(), type: 'skipForToday', cardId: card.id, form, attemptId: secondMiss });
          assert.deepEqual(skipped.attempts, before, 'skipping an unanswered callback records no attempt');
          assert.equal(events(db).find(e => e.kind === 'skip')?.ref, secondMiss);
        } else await answerAndNext(j, form);
        if (owed.length) await settle(j);
      }
      assert.equal(j.get().practice.session?.ended, true);
      assert.equal(j.get().practice.card, null);
      assert.equal(events(db).filter(e => e.kind === 'refresh').length, 1);
      assert.deepEqual([practiceCalls, refreshCalls], prepared, 'finishing the open work required no more ordinary practice or refresh generation');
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
      exercise: { kind: 'open', format: 'express', prompt: ctx.message, accepted: [], choices: [], answer: '快过来吃吧。', explanation: 'Invite a guest to the table.' },
    } };
    if (ctx.trigger === 'followUp') return { exercise: { prompt: ctx.message === '快过来喂！' ? 'The picnic is ready. Invite a friend over to eat.' : 'Dinner is getting cold. Call a visitor to the table.',
          accepted: ctx.message === '快过来喂！' ? ['過來吃'] : [], explanation: 'Come over and eat.' } };
    if (ctx.trigger === 'answer') {
      const first = ctx.message === '快过来喂！';
      const form = first ? '过来吃' : '過來吃';
      return { landed: false, reply: form + ' invites someone over to eat.', followUp: { kind: 'recall', form, reason: 'An invitation to come and eat.' } };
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
    await settle(j);
    const [item] = j.get().practice.skipItems;
    assert.deepEqual(item, { form: '过来吃', attemptId: first });
    const other = (await j.act({ type: 'next', id: randomUUID(), cardId: opener.id })).practice.card!;
    assert.equal(other.kind, 'open');
    const alsoCorrected = await j.act({ type: 'answer', id: second, cardId: other.id, answer: '快過來餵！' });
    assert.match(alsoCorrected.practice.result!.feedback, /過來吃/);
    const answer = events(db).find(event => event.id === second)!.context;
    assert.equal(answer.format, 'express');
    assert.equal(answer.landed, false);
    assert.equal(answer.correct, null);
    await settle(j);
    assert.deepEqual(j.get().practice.skipItems, [item], 'both results refer to the same open expression');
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

test('a standalone correction can earn a callback on a later attempt at the same card', async () => {
  const box = sandbox();
  let revisit = false;
  const j = openJournal(box.path, { ...demo, tutor: async ctx => {
    if (ctx.trigger === 'followUp') return { exercise: { prompt: '博物馆请人____这幅画。', hint: 'restore', translation: 'The museum hired someone to restore this painting.',
        accepted: ['修復'], explanation: '修复 describes the restoration work.' } };
    if (ctx.trigger !== 'miss') return demoTutor(ctx);
    return { reply: '修复 is the usual verb for restoring damaged data.', followUp: revisit ? { kind: 'recall', form: '修复', reason: 'The same verb can describe restoring a work of art.' } : null };
  } });
  const db = new DatabaseSync(box.path, { readOnly: true });
  try {
    seedCatalogue(box.path);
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
    await settle(j);
    const next = await j.act({ type: 'next', cardId, id: randomUUID() });
    assert.match(next.practice.card!.translation!, /painting/, 'the fixed replay deck ran out of intervening cards');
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
    await j.curate();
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

test('wrapping up delivers the reserved recall even when other card generation has stopped', async () => {
  const box = sandbox();
  const j = openJournal(box.path, { ...demo, tutor: async ctx => {
    if (ctx.trigger === 'practice') throw new Error('no more material');
    return demoTutor(ctx);
  } });
  try {
    await j.act({ id: randomUUID(), type: 'chat', message: '我老是 get distracted。', source: '' });
    await j.act({ id: randomUUID(), type: 'reflect', source: '' });
    await settle(j);
    await j.curate();
    await j.act({ id: randomUUID(), type: 'practice', mode: 'Daily mix' });
    await settle(j);
    const opening = j.get().practice.card!;
    assert.equal(opening.kind, 'refresh');
    assert.equal(j.get().practice.session?.stopped, null, 'a failed speculative opening leaves owed work untouched');
    await j.act({ id: randomUUID(), type: 'refreshChoice', cardId: opening.id, choice: 'remembered' });
    const closing = await wrapPractice(j);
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

test('empty preparations leave no card ready', async () => {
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
    await j.curate();
    await j.act({ id: randomUUID(), type: 'practice', mode: 'Daily mix' });
    await settle(j);
    const session = j.get().practice.session!;
    assert.equal(session.stopped, 'exhausted');
    assert.equal(j.get().practice.done, true);
    assert.ok(practiceCalls >= 5, 'a few empty turns cannot suppress later selections');
  } finally {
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
    assert.match(calls[i + 1].preparationFeedback!, /No usable exercise from the selected renderer/);
  }
  assert.equal(calls[6].openWriting!.material, 'none');
  assert.equal(calls[6].preparationFeedback, undefined);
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
  await j.act({ type: 'tutor', id: 'queue', message: 'Queue practice for asking permission.', surface: 'home', source: '' });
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

test('practice migrates once with its in-flight deck, queued cards, daily credit and ordered feedback intact', async t => {
  const box = sandbox();
  t.after(box.done);
  const original = await buildFixture(box.path);
  using db = new DatabaseSync(box.path);
  const blob = () => JSON.parse(String(db.prepare('SELECT body FROM journal WHERE id=1').get()!.body));
  const state = () => db.prepare('SELECT * FROM practice_state WHERE id=1').get()!;
  const attempts = () => db.prepare('SELECT body FROM practice_attempts ORDER BY rowid').all().map(row => JSON.parse(String(row.body)));
  const carvedKeys = ['practice', 'pending', 'attempts', 'practiceTime', 'notice'];
  assert.ok(carvedKeys.every(key => !(key in blob())), 'fresh fixture uses the carved tables');
  assert.equal(db.prepare('PRAGMA journal_mode').get()!.journal_mode, 'wal');
  assert.ok(original.practice.session && original.practice.card);
  assert.ok(original.attempts.length > 1);

  legacyBody(box.path, s => { s.pending = [{ ...catalogue[0], id: 'queued' }]; });
  const legacy = blob();
  const before = readJournal(box.path).view; // Reporting on the old format leaves the copy alone.
  assert.ok('practice' in blob());
  assert.deepEqual(before.practice, original.practice);
  const migrated = openJournal(box.path, demo);
  try {
    const full = migrated.get();
    assert.deepEqual(full.practice, original.practice);
    assert.deepEqual(full.attempts, original.attempts);
    assert.deepEqual(full.tutor, original.tutor);
    await settle(migrated);
  } finally { migrated.close(); }
  const after = state();
  assert.deepEqual(JSON.parse(String(after.practice)), legacy.practice);
  assert.deepEqual(JSON.parse(String(after.pending)), legacy.pending);
  assert.deepEqual(JSON.parse(String(after.practice_time)), legacy.practiceTime);
  assert.equal(after.notice, legacy.notice);
  assert.deepEqual(attempts(), legacy.attempts);
  assert.deepEqual(blob(), Object.fromEntries(Object.entries(legacy).filter(([key]) => !carvedKeys.includes(key))));
  assert.deepEqual(readJournal(box.path).view, before);

  const row = () => db.prepare('SELECT revision, body FROM journal WHERE id=1').get();
  const firstOpen = row();
  const second = openJournal(box.path, demo);
  try { await settle(second); }
  finally { second.close(); }
  assert.deepEqual(row(), firstOpen);
  assert.deepEqual(state(), after);
  assert.deepEqual(attempts(), legacy.attempts);
});

test('a deck saved before sessions existed is put away, and the next visit starts a session from current material', async () => {
  const box = sandbox();
  const j0 = openJournal(box.path, demo);
  await j0.act({ id: randomUUID(), type: 'chat', message: '我想去外面透透气。', source: '' });
  await settle(j0);
  j0.close();
  // The shape practice had before #624: starter cards and one personal card, no session.
  const personal = { id: 'personal-1', kind: 'choice', source: 'Chat', prompt: '他＿＿去了。', accepted: [], choices: ['也', '又'], answer: '也', explanation: 'e' };
  legacyBody(box.path, (b) => {
    b.practice = { started: true, mode: 'Daily mix', cards: [...catalogue.slice(0, 3), personal], index: 0, result: null } as unknown as Stored['practice'];
  });
  const j = openJournal(box.path, demo);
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

test('a legacy session ended two hours ago keeps its prepared card for a later sitting that day', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-11-24T20:00:00Z') });
  const box = sandbox();
  const j0 = openJournal(box.path, demo);
  await j0.act({ id: randomUUID(), type: 'chat', message: '我想去外面透透气。', source: '' });
  await settle(j0);
  j0.close();
  // A legacy session reached its old budget with another card already prepared.
  const prepared = { id: 'prepared-1', kind: 'open', source: 'Reading', prompt: '用「况且」说一句。', accepted: [], choices: [], answer: 'a', explanation: 'e', purpose: 'material' };
  const done = { ...prepared, id: 'done-1', prompt: '做完的。' };
  const lastAt = new Date(Date.now() - 2 * 60 * 60_000).toISOString();
  legacyBody(box.path, (b) => {
    b.practice = {
      started: true, mode: 'Daily mix', cards: [done, prepared], index: 1, result: null,
      session: { ...newSession(new Date(lastAt)), spent: 640, budget: 600, ended: true, lastAt, shownAt: null },
    } as unknown as Stored['practice'];
  });
  const j = openJournal(box.path, demo);
  try {
    let s = j.get();
    assert.equal(s.practice.card, null);
    assert.equal(s.practice.done, true, 'the finished session is still available later that day');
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
  const j0 = openJournal(box.path, demo);
  await j0.act({ id: randomUUID(), type: 'chat', message: '我想去外面透透气。', source: '' });
  await settle(j0);
  j0.close();
  // The shape a Build vocabulary session had: a card teaching on the exercise itself.
  const taughtOnCard = (id: string) => ({
    id, kind: 'recall', source: 'Chat', prompt: 'Get some air: ' + id, accepted: [], choices: [], answer: '透透气', explanation: 'e',
    introduction: '透透气 is a short break outside.', purpose: 'material',
  });
  const queued = { id: 'queued', kind: 'recall', source: 'Chat', prompt: 'Also, too.', accepted: [], choices: [], answer: '也', explanation: 'e' };
  legacyBody(box.path, (b) => {
    const session = { id: 'old', startedAt: new Date().toISOString(), budget: 600, spent: 0, estimated: 0, shownAt: null, lastAt: new Date().toISOString(), failures: 0, attempts: 0, skipped: [], uses: {} };
    b.practice = { mode: 'Build vocabulary', cards: [taughtOnCard('front'), taughtOnCard('next')], index: 0, result: null, session } as unknown as Stored['practice'];
    b.pending = [taughtOnCard('pending'), queued];
  });
  const j = openJournal(box.path, demo);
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
test('a lesson’s recall waits two other cards, and during wrap-up the session finishes it before ending', () => {
  const now = new Date('2026-11-24T12:00:00Z');
  const lesson: Lesson = { kind: 'lesson', purpose: 'teach', targets: ['透透气'] };
  const other: Lesson = { kind: 'open', purpose: 'material' };
  const recall: Lesson = { kind: 'recall', purpose: 'settle', stage: 'first', targets: ['透透气'] };
  assert.deepEqual(pendingWork([lesson, other]), [{ opener: lesson, form: '透透气', ready: false }]);
  assert.deepEqual(pendingWork([lesson, other, other]), [{ opener: lesson, form: '透透气', ready: true }]);
  assert.deepEqual(pendingWork([lesson, other, other, recall]), []);
  const p = { mode: 'Daily mix', cards: [lesson, other, other, recall], index: 1, result: null, session: newSession(now) };
  assert.deepEqual(openWork(p).map(w => w.form), ['透透气']);
  p.session.wrapRequested = true;
  assert.equal(finishesSession(p), false, 'finishing this card leaves the recall open');
  finishCard(p, now);
  assert.equal(p.session.ended, undefined, 'open work keeps the session going');
  assert.equal(currentCard(p), recall, 'the recall comes next, ahead of the other prepared card');
  assert.equal(needsCard(p), false);
  assert.equal(finishesSession(p), true);
  finishCard(p, now);
  assert.equal(p.session.ended, true);
  assert.equal(p.cards[p.index], other, 'the other card waits for the next sitting');
  // With no recall prepared yet, the session waits for it and shows nothing else.
  const q = { mode: 'Daily mix', cards: [lesson, other, other], index: 1, result: null, session: newSession(now) };
  q.session.wrapRequested = true;
  finishCard(q, now);
  assert.equal(currentCard(q), undefined);
  assert.equal(q.session.shownAt, null);
  assert.equal(needsCard(q), true, 'during wrap-up, only the closing recall is still prepared');
});

/** Give 透透气 a fresh cue each time it comes due. */
function lessonTutor() {
  return {
    ...demo,
    tutor: async (ctx: TurnContext) => {
      if (ctx.trigger !== 'practice' || ctx.practiceWord?.title !== '透透气') return demoTutor(ctx);
      return {
        reply: '',
        action: { kind: 'practice' as const, title: 'Recall', detail: 'd', exercise: { kind: 'recall' as const, prompt: 'Step out for some air. ' + ++made, accepted: [], choices: [], answer: '透透气', explanation: 'e' } },
      };
    },
  };
}
async function startWithLesson(j: Journal) {
  await j.act({ id: randomUUID(), type: 'addWord', text: '透透气' });
  for (const message of ['演出散场了。', '阳台上有麻雀。', '这些数据需要修复。'])
    await j.act({ id: randomUUID(), type: 'chat', message, source: '' });
  await settle(j);
  await j.curate();
  const s = await j.act({ id: randomUUID(), type: 'practice', mode: 'Daily mix' });
  assert.equal(s.practice.card?.kind, 'lesson');
  return s.practice.card!;
}
async function answerAndNext(j: Journal, answer: string) {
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
    await finishFixtureCard(j, box.path);
    assert.equal(j.get().practice.card?.purpose, 'material');
    await finishFixtureCard(j, box.path);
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

test('returning to active feedback on a new waking day keeps the card and serves yesterday’s word when due', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-10T16:00:00Z') });
  const box = sandbox();
  const j = openJournal(box.path, lessonTutor());
  t.after(() => { j.close(); box.done(); });
  await j.act({ type: 'timeZone', timeZone: 'America/New_York', id: randomUUID() });
  const lesson = await startWithLesson(j);
  await j.act({ id: randomUUID(), type: 'next', cardId: lesson.id });
  await settle(j);
  for (let i = 0; i < 2; i++) await finishFixtureCard(j, box.path);
  assert.equal(j.get().practice.card?.purpose, 'settle');
  await answerAndNext(j, '透透气');
  await settle(j);

  const later = j.priority(new Date('2026-12-30T16:00:00Z')).find(row => row.target.form === '透透气');
  assert.ok(later?.life);
  const current = j.get().practice.card!;
  const answered = await j.act({ type: 'answer', cardId: current.id, answer: '朋友帮我修复了。', id: randomUUID() });
  t.mock.timers.setTime(Date.parse(later.life.due + 'T16:00:00Z'));
  assert.equal(j.priority().find(row => row.target.form === '透透气')?.stage, 'scheduled');
  await j.curate();
  const resumed = await j.act({ id: randomUUID(), type: 'practice', mode: 'Daily mix' });
  assert.equal(resumed.practice.card?.id, current.id);
  assert.deepEqual(resumed.practice.result, answered.practice.result);
  await j.act({ type: 'next', cardId: current.id, id: randomUUID() });
  await settle(j);
  for (let i = 0; i < AHEAD && j.get().practice.card?.purpose === 'material'; i++) {
    await finishFixtureCard(j, box.path);
  }
  assert.equal(j.get().practice.card?.purpose, 'settle', 'the previous lesson and first recall no longer block its scheduled recall');
});

test('yesterday’s exhausted search expires even when a prepared starter still awaits its answer', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-10T06:00:00Z') });
  const box = sandbox();
  const j = openJournal(box.path, demo);
  t.after(() => { j.close(); box.done(); });
  await j.act({ type: 'timeZone', timeZone: 'America/New_York', id: randomUUID() });
  seedCatalogue(box.path);
  await j.act({ type: 'practice', mode: 'Daily mix', id: randomUUID() });
  await finishFixtureCard(j, box.path);
  await finishFixtureCard(j, box.path);
  const lastStarter = j.get().practice.card!;
  body(box.path, ({ practice }) => { practice.session.stopped = 'exhausted'; });
  await j.act({ type: 'addWord', text: '透透气', id: randomUUID() });
  await settle(j);

  t.mock.timers.setTime(Date.parse('2026-12-10T09:00:00Z'));
  await j.curate();
  const returned = j.get().practice;
  assert.equal(returned.card?.id, lastStarter.id);
  assert.equal(returned.session?.stopped, null);
  await finishFixtureCard(j, box.path);
  assert.equal(j.get().practice.card?.kind, 'lesson');
  assert.equal(j.get().practice.card?.prompt, '透透气');
});

test('wrapping up serves the prebuilt first recall immediately and parks unrelated cards', async t => {
  const box = sandbox();
  const j = openJournal(box.path, lessonTutor());
  t.after(() => { j.close(); box.done(); });
  const lesson = await startWithLesson(j);
  await j.act({ id: randomUUID(), type: 'next', cardId: lesson.id });
  const parked = j.get().practice.card!;
  const wrap = await wrapPractice(j);
  assert.equal(wrap.practice.session?.waiting, false);
  assert.equal(wrap.practice.card?.purpose, 'settle');
  assert.equal(wrap.practice.session?.last, true);
  const end = await answerAndNext(j, '透透气');
  assert.equal(end.practice.session?.ended, true);
  assert.equal(end.practice.done, true);
  const later = await j.act({ id: randomUUID(), type: 'practice', mode: 'Daily mix' });
  assert.equal(later.practice.card?.id, parked.id);
});

function legacyLesson(path: string) {
  const lesson = { ...catalogue[0], kind: 'lesson', id: randomUUID(), purpose: 'teach',
    prompt: '透透气', targets: ['透透气'], answer: '透透气', explanation: 'Get some fresh air.' };
  const spacers = [1,2].map(i => ({ ...catalogue[3], id: randomUUID(), prompt: 'Small talk ' + i }));
  body(path, b => Object.assign(b.practice, { started: true, mode: 'Daily mix', index: 0,
    cards: [lesson, ...spacers], result: null, session: newSession(new Date()) }));
  return lesson;
}

test('wrap-up can finish if the tutor cannot supply the owed lesson recall', async t => {
  const box = sandbox();
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const backend = lessonTutor();
  const j = openJournal(box.path, { ...backend, tutor: async ctx => {
    if (ctx.trigger === 'practice' && ctx.practiceWord?.title === '透透气') {
      await gate;
      return { reply: '', action: null };
    }
    return backend.tutor(ctx);
  } });
  t.after(() => { release(); j.close(); box.done(); });
  const lesson = legacyLesson(box.path);
  await j.act({ id: randomUUID(), type: 'next', cardId: lesson.id });
  const wrap = await wrapPractice(j);
  assert.equal(wrap.practice.session?.waiting, true);
  release();
  await settle(j);
  const { session } = body(box.path).practice;
  assert.deepEqual(session.skipped, ['Target: 透透气 · Get some fresh air.']);
  assert.equal(session.stopped, 'exhausted');
  assert.equal(session.ended, true);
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
    if (ctx.trigger === 'followUp') return { exercise: { prompt: cue, accepted: [], explanation: 'Get a breath of air.' } };
    if (ctx.trigger === 'answer') return { landed: false, reply: 'You could use 透透气 here.', followUp: { kind: 'recall', form, reason: 'The learner wanted a breath of fresh air.' } };
    if (ctx.trigger !== 'practice') return demoTutor(ctx);
    if (ctx.practiceWord?.title === form) {
      started();
      await gate;
      throw new Error('lesson recall unavailable');
    }
    return { reply: '', action: { kind: 'practice', title: 'Small talk', detail: 'Respond to a friend.',
      exercise: { kind: 'open', format: 'question', prompt: '朋友：“下课以后想做什么？” ' + ++material,
        choices: [], accepted: [], answer: '出去走走。', explanation: 'Tell your friend your plans.' } } };
  } });
  const db = new DatabaseSync(box.path, { readOnly: true });
  try {
    const lesson = legacyLesson(box.path);
    await j.act({ type: 'next', id: randomUUID(), cardId: lesson.id });
    await preparing;
    const opener = j.get().practice.card!;
    assert.equal(opener.kind, 'open');
    const original = randomUUID();
    const corrected = await j.act({ type: 'answer', id: original, cardId: opener.id, answer: '去外面拿空气。' });
    for (let i = 0; i < 100 && !j.get().practice.skipItems.length; i++) await new Promise(r => setTimeout(r, 10));
    assert.deepEqual(j.get().practice.skipItems, [{ form, attemptId: original }]);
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

test('Skip for today releases a lesson form before wrap-up', async t => {
  const box = sandbox();
  const j = openJournal(box.path, demo);
  t.after(() => { j.close(); box.done(); });
  const form = '透透气';
  const lesson = { id: 'lesson', kind: 'lesson', purpose: 'teach', targets: [form], answer: form, choices: [],
    prompt: form, source: 'Journal', explanation: 'Get some fresh air.' };
  const exercise = { ...lesson, id: 'practice', kind: 'recall', purpose: 'material', prompt: 'Step out for some air.' };
  body(box.path, b => Object.assign(b.practice, {
    started: true, mode: 'Daily mix', cards: [lesson, exercise], index: 1, result: null, session: newSession(new Date()),
  }));
  // A miss on the lesson form shares the first recall the lesson already owes.
  const miss = randomUUID();
  const reveal = await j.act({ type: 'reveal', id: miss, cardId: exercise.id });
  assert.deepEqual(reveal.practice.skipItems, [{ form, attemptId: miss }]);
  await j.act({ type: 'skipForToday', id: randomUUID(), cardId: exercise.id, ...reveal.practice.skipItems[0] });
  const end = await wrapPractice(j);
  assert.equal(end.practice.session?.ended, true);
  assert.equal(end.practice.card, null);
  await settle(j);
  assert.equal(j.get().practice.done, true);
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
      b.pending = [];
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
    for (let i = 0; i < 2; i++) await finishFixtureCard(j, box.path);
    const card = j.get().practice.card!;
    assert.equal(card.kind, 'recall');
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
    seedCatalogue(box.path);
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
    const end = await wrapPractice(j);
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
      await finishFixtureCard(j, box.path);
    }
    await settle(j);
    assert.equal(j.get().practice.card?.purpose, 'settle');
    assert.equal(priority()?.stage, 'first');
    t.mock.timers.setTime(Date.parse('2026-11-26T12:00:00Z'));
    await wrapPractice(j);
    await answerAndNext(j, target);
    await settle(j);

    // Under any assigned policy, the learner now has one clean recall and a new due day.
    const schedule = priority(new Date('2026-12-01T12:00:00Z'))?.life;
    assert.equal(schedule?.clean, 1);
    t.mock.timers.setTime(Date.parse(schedule!.due + 'T12:00:00Z'));
    const before = priority();
    assert.equal(before?.stage, 'scheduled');
    const afterMissAt = new Date(Date.now() + 86_400_000);
    await j.curate();
    await j.act({ id: randomUUID(), type: 'practice', mode: 'Daily mix' });
    for (let i = 0; i < 3; i++) {
      await settle(j);
      if (j.get().practice.card?.purpose === 'settle') break;
      await finishFixtureCard(j, box.path);
    }
    await settle(j);
    const card = j.get().practice.card!;
    assert.equal(card.purpose, 'settle');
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
    const finished = await wrapPractice(j);
    assert.equal(finished.practice.session?.ended, false);
    assert.equal(finished.practice.card?.prompt, card.prompt, 'the revealed scheduled recall is still owed during wrap-up');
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

test('short sittings, a reopened journal and Past mistakes share the 4 a.m. waking day', async t => {
  const setClock = (at: string) => t.mock.timers.setTime(Date.parse(at));
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-11-25T00:00:00Z') });
  const box = sandbox();
  let j = openJournal(box.path, demo);
  try {
    await j.act({ id: randomUUID(), type: 'timeZone', timeZone: 'America/New_York' });
    seedCatalogue(box.path);
    const first = (await j.act({ id: randomUUID(), type: 'practice', mode: 'Daily mix' })).practice.card!;
    setClock('2026-11-25T00:00:30Z');
    await j.act({ id: randomUUID(), type: 'answer', cardId: first.id, answer: catalogue[0].answer });
    const wrap = { id: randomUUID(), type: 'wrapPractice', sessionId: j.get().practice.session!.id } as const;
    assert.equal((await j.act(wrap)).practice.daily.spentSeconds, 30);
    assert.equal((await j.act(wrap)).practice.daily.spentSeconds, 30, 'replaying a receipt gives no extra time');
    j.close();

    setClock('2026-11-25T06:00:00Z'); // 1 a.m. in New York
    j = openJournal(box.path, demo);
    const later = await j.act({ id: randomUUID(), type: 'practice', mode: 'Daily mix' });
    assert.equal(later.practice.daily.spentSeconds, 30);
    setClock('2026-11-25T06:00:20Z');
    await j.act({ id: randomUUID(), type: 'answer', cardId: later.practice.card!.id, answer: catalogue[1].choices[1] });
    const replay = await j.act({ id: randomUUID(), type: 'practice', mode: 'Past mistakes' });
    assert.equal(replay.practice.daily.spentSeconds, 50, 'switching from answered feedback credits that card');
    assert.equal(replay.practice.card?.id, later.practice.card!.id);
    setClock('2026-11-25T06:00:35Z');
    await answerAndNext(j, catalogue[1].answer);
    setClock('2026-11-25T08:59:59Z');
    assert.equal(j.get().practice.daily.spentSeconds, 65);
    setClock('2026-11-25T09:00:00Z');
    assert.equal(j.get().practice.daily.spentSeconds, 0);
    seedCatalogue(box.path);
    await j.act({ id: randomUUID(), type: 'practice', mode: 'Daily mix' });
    setClock('2026-11-25T09:00:12Z');
    const card = j.get().practice.card!;
    await j.act({ id: randomUUID(), type: 'answer', cardId: card.id, answer: body(box.path).practice.cards[0].answer });
    await j.act({ id: randomUUID(), type: 'next', cardId: card.id });
    assert.equal(j.get().practice.daily.spentSeconds, 12);
  } finally {
    j.close();
    box.done();
  }
});

test('an in-flight timed session carries its saved total forward once and keeps serving after ten minutes', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-11-25T18:00:00Z') });
  const box = sandbox();
  let j = openJournal(box.path, demo);
  try {
    await j.act({ id: randomUUID(), type: 'timeZone', timeZone: 'America/New_York' });
    seedCatalogue(box.path);
    const first = (await j.act({ id: randomUUID(), type: 'practice', mode: 'Daily mix' })).practice.card!;
    await settle(j);
    j.close();
    legacyBody(box.path, s => {
      delete s.practiceTime;
      Object.assign(s.practice.session, { budget: 600, spent: 580, estimated: 570 });
    });
    j = openJournal(box.path, demo);
    assert.equal(j.get().practice.daily.spentSeconds, 580);
    assert.equal(j.get().practice.card?.id, first.id);
    t.mock.timers.tick(30_000);
    const next = await answerAndNext(j, catalogue[0].answer);
    assert.deepEqual(next.practice.daily, { spentSeconds: 610, targetSeconds: DAILY_TARGET_SECONDS });
    assert.equal(next.practice.card?.id, catalogue[1].id);
    const wrapped = await wrapPractice(j);
    assert.equal(wrapped.practice.session?.ended, true);
    assert.equal(wrapped.practice.daily.spentSeconds, 610);
  } finally {
    j.close();
    box.done();
  }
});

test('a post-target fifth lesson drains its recall without vetoing a sixth word', async t => {
  const evening = '2026-11-25T02:00:00.000Z';
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-11-25T06:00:00Z') }); // 1 a.m. local
  const box = sandbox();
  const db = new DatabaseSync(box.path);
  importHosted(db, { exportedAt: evening, learner: 'fixture',
    words: ['透透气', '鸟食'].map(hanzi => hosted({ hanzi, mode: 'unstudied' })) });
  const j = openJournal(box.path, lessonTutor());
  try {
    await j.act({ id: randomUUID(), type: 'timeZone', timeZone: 'America/New_York' });
    db.prepare('UPDATE practice_state SET practice_time=?, revision=revision+1')
      .run(JSON.stringify([{ at: evening, seconds: DAILY_TARGET_SECONDS + 30 }]));
    for (const form of ['甲', '乙', '丙', '丁']) {
      appendEvent(db, { id: randomUUID(), kind: 'lesson', at: evening, surface: 'practice', text: '', targets: [form] });
    }
    await j.curate();
    let state = await j.act({ id: randomUUID(), type: 'practice', mode: 'Daily mix' });
    assert.equal(state.practice.daily.spentSeconds, DAILY_TARGET_SECONDS + 30);
    assert.equal(state.practice.card?.kind, 'lesson');
    assert.equal(state.practice.card.prompt, '透透气');
    await j.act({ id: randomUUID(), type: 'next', cardId: state.practice.card.id });
    assert.equal(j.priority().find(row => row.fresh)?.target.form, '鸟食', 'the fifth word leaves another available');
    await settle(j);
    assert.equal(j.get().practice.card?.purpose, 'settle', 'even without a spacer the first recall is served');
    await answerAndNext(j, '透透气');
    await settle(j);
    state = j.get();
    assert.equal(events(db).filter(event => event.kind === 'lesson').length, 5);
    assert.equal(state.practice.card?.kind, 'lesson');
    assert.equal(state.practice.card.prompt, '鸟食', 'the same waking day can include a sixth word');
    await j.act({ id: randomUUID(), type: 'next', cardId: state.practice.card.id });
    assert.equal(events(db).filter(event => event.kind === 'lesson').length, 6);
    assert.equal(j.get().practice.card?.purpose, 'settle');
    await answerAndNext(j, '鸟食');
    assert.deepEqual(events(db).filter(e => e.kind === 'answer' && e.context.stage === 'first')
      .map(e => [e.targets[0], e.context.correct]), [['透透气', true], ['鸟食', true]]);
    assert.ok(j.get().practice.done);
    assert.equal(j.get().practice.session?.stopped, 'exhausted');
    t.mock.timers.setTime(Date.parse('2026-11-25T09:00:00Z')); // 4 a.m.
    assert.ok(!j.priority().some(row => row.fresh));
  } finally {
    j.close();
    db.close();
    box.done();
  }
});
