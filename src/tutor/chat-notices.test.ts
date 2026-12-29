import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test, { type TestContext } from 'node:test';
import { activityStep } from '../activity/activity.ts';
import { CHAT_QUIET_MS, nextChatStretch } from './chat-notices.ts';
import { collectCuration } from '../practice/curation-pool.ts';
import { diagnostics } from '../server/diagnostics.ts';
import { demoCuration } from '../tools/demo-curation.ts';
import { decode, encode, fresh } from '../../hosted/storage/journal.ts';
import { correctionLesson, demoCorrectionLesson } from './situations/correction-lesson.ts';
import { actionSchema, openJournal } from '../journal.ts';
import type { JournalWorkspace } from '../storage/journal-storage.ts';
import { demoTutor } from '../practice/practice.ts';
import { signalsFrom } from '../practice/priority.ts';
import { priorityReport } from '../tools/priority-report.ts';
import { addJudgment, appendEvent, events, judgments, judgedToday, targets, targetByForm, upsertTarget } from '../storage/record.ts';
import { chatNotice, type ChatTurn } from './situations/chat-notice.ts';
import { demo, fixture, idle, start, type Backend } from '../../test/curation.ts';
import type { TurnContext } from './tutor.ts';

const slip = '昨天再下雨了。';
const reach = '我在图书馆老是 get distracted。';
const chat = (message: string) => ({ id: randomUUID(), type: 'chat' as const, source: '', message });
const reflect = () => ({ id: randomUUID(), type: 'reflect' as const, source: '' });

function latch() {
  let resolve!: () => void;
  const promise = new Promise<void>(done => { resolve = done; });
  return { promise, resolve };
}

async function setup(t: TestContext, overrides: Partial<Backend> = {}) {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: Date.parse('2026-12-01T12:00:00Z') });
  const calls: TurnContext[] = [];
  const backend: Backend = { ...demo, friend: async () => '然后呢？', ...overrides,
    async tutor(ctx) {
      calls.push(ctx);
      return activityStep('model', ctx.trigger, async () => overrides.tutor ? overrides.tutor(ctx) : demoTutor(ctx));
    },
  };
  const f = fixture(t, backend);
  let j = f.j;
  await idle(j);
  t.after(() => j.close());
  return {
    ...f, calls, get j() { return j; },
    reopen() {
      j.close();
      j = openJournal(f.path, backend, f.activity);
      return j;
    },
    async quiet() {
      await idle(j);
      t.mock.timers.tick(CHAT_QUIET_MS);
      await idle(j);
    },
    reads: () => calls.filter(c => c.trigger === 'chatNotice' || c.trigger === 'notice'),
    signals: () => signalsFrom(judgments(f.db), new Map(events(f.db).map(e => [e.id, e]))),
  };
}

for (const [room, line, form, existing] of [
  ['Talk', slip, '又', false], ['Quick chat', slip, '又', true], ['Talk', reach, '分心', false],
] as const) {
  test(room + ' teaches ' + form + ' from the original line before recall, without reflection', async t => {
    const f = await setup(t);
    const quick = room === 'Quick chat';
    const threadId = quick ? randomUUID() : 'first';
    if (quick) await f.j.act({ id: threadId, type: 'newThread', quick: true, title: 'New chat' });
    if (existing) upsertTarget(f.db, { form, origin: 'saved', gloss: 'again', at: new Date().toISOString() });
    const send = { ...chat(line), ...(quick && { threadId, target: 'thread' as const, expectedLastTurnId: null }) };
    await f.activity.action('Send chat message', send.id, () => f.j.act(send));
    const before = f.j.getThread(threadId);
    await f.quiet();
    assert.deepEqual(f.j.getThread(threadId), before);
    assert.equal(f.j.get().reflections.length, 0);
    assert.equal(f.j.get().tutor.length, 0);
    assert.equal(f.reads().length, 1);
    assert.equal(targets(f.db).length, 1);
    const target = targetByForm(f.db, form)!;
    assert.equal(target.origin, existing ? 'saved' : 'noticed');
    const correction = target.correction!;
    assert.equal(correction.eventId, send.id);
    assert.equal(correction.line, line);
    assert.equal(correction.flawedForm, line === slip ? '再' : undefined);
    assert.equal(correction.reach, line === reach ? reach.slice(0, -1) : undefined);
    const pool = collectCuration(f.db, f.path, new Date()).input;
    assert.ok(!pool.candidates.some(c => c.observation));
    assert.equal(pool.evidence.find(e => e.kind === 'chat')?.threadId, threadId);
    assert.ok(priorityReport(f.path).text.includes(room + ' · ' + threadId));
    const trace = f.activity.report(24).calls.find(c => c.label === 'chatNotice')!;
    assert.ok(f.activity.trace(trace.actionId)?.spans.some(s => s.label.endsWith(room + ' · ' + threadId)));
    await f.j.curate();
    const lesson = (await start(f.j)).practice.card;
    assert.equal(lesson?.kind, 'lesson');
    const traceCard = diagnostics(f.path, '/api/diagnostics/card?id=' + lesson.id);
    assert.partialDeepStrictEqual(traceCard.body, { card: { chat: { threadId, messageId: send.id, quick } } });
    assert.ok(lesson.teaching![0].parts[0].text.includes(line.slice(0, -1)));
    assert.ok(lesson.teaching![1].parts.some(p => p.text.includes(form)));
    await f.j.act({ type: 'next', cardId: lesson.id, id: randomUUID() });
    await idle(f.j);
    const recall = f.j.get().practice.card;
    assert.equal(recall?.kind, 'recall');
    const answerId = randomUUID();
    const result = await f.j.act({ type: 'answer', cardId: recall.id, id: answerId, answer: form });
    assert.equal(result.practice.result?.correct, true);
    const answer = events(f.db).find(e => e.id === answerId)!;
    assert.deepEqual(answer.context.correction, correction);
    assert.equal(answer.context.followUpTo, lesson.id);
    await idle(f.j);
    assert.equal(events(f.db).filter(e => e.kind === 'lesson').length, 1);
  });
}

test('each thread goes quiet independently, even over restart, and only new unchecked lines are sent', async t => {
  const f = await setup(t);
  appendEvent(f.db, { ...chat(slip), text: slip, at: new Date().toISOString(), kind: 'chat', surface: 'chat', ref: 'first' });
  const first = chat('我已经到家了。');
  await f.j.act(first);
  await idle(f.j);
  t.mock.timers.tick(90_000);
  const threadId = randomUUID();
  await f.j.act({ id: threadId, type: 'newThread', quick: true, title: 'New chat' });
  await f.j.act({ ...chat('去吃饭吧。'), threadId, target: 'thread', expectedLastTurnId: null });
  t.mock.timers.tick(60_000);
  await f.j.act(chat('明天要早起。'));
  await idle(f.reopen());
  t.mock.timers.tick(CHAT_QUIET_MS - 60_001);
  await idle(f.j);
  assert.deepEqual(f.reads(), []);
  t.mock.timers.tick(1);
  await idle(f.j);
  assert.equal(f.reads().length, 1);
  assert.equal(f.reads()[0].chatNotice?.[0].learner[0], '去吃饭吧。');
  t.mock.timers.tick(60_000);
  await idle(f.j);
  assert.equal(f.reads().length, 2);
  assert.deepEqual(f.reads()[1].chatNotice, [
    { turn: 1, learner: [first.message], partner: undefined },
    { turn: 2, learner: ['明天要早起。'], partner: '然后呢？' },
  ]);
  await idle(f.reopen());
  await f.j.act(first);
  await f.quiet();
  assert.equal(f.reads().length, 2);
  assert.deepEqual(targets(f.db), []);
  assert.deepEqual(f.signals(), []);
  assert.equal(nextChatStretch(f.db), undefined);
});

test('English, pasted and quoted Mandarin, images and partner replies cannot supply evidence', async t => {
  const f = await setup(t, { friend: async () => slip });
  await f.j.act(chat('English only.'));
  await f.j.act(chat('Look at “' + slip + '”'));
  await f.j.act({ ...chat(slip), pasted: [[0, slip.length]] });
  await f.j.act(chat("'" + slip + "'"));
  await f.j.act(chat('> ' + slip));
  await f.j.act(chat('原文：' + slip));
  appendEvent(f.db, { id: randomUUID(), text: '', kind: 'chat', surface: 'chat', at: new Date().toISOString(), ref: 'first',
    context: { noticeAfter: new Date().toISOString(), attachmentId: 'picture', imageEvidence: slip } });
  await f.quiet();
  assert.equal(f.reads().length, 0);
  await f.j.act({ ...chat(slip + '我没看懂。'), pasted: [[0, slip.length]] });
  await f.quiet();
  const ctx = f.reads()[0];
  assert.deepEqual(chatNotice.buildInput(ctx), { turns: [{ turn: 1, partner: slip, learner: ['我没看懂。'] }] });
  assert.equal(ctx.image, undefined);
  assert.equal(targets(f.db).length, 0);
  const point = { turn: 1, form: '又', kind: 'word' as const, flawedForm: '再', evidence: slip, gloss: 'again', note: 'A repetition.' };
  assert.throws(() => chatNotice.validate({ points: [point] }, ctx), /learner line/);
  const turns: ChatTurn[] = [{ turn: 1, learner: ['昨天再', '下雨了。'] }];
  assert.throws(() => chatNotice.validate({ points: [{ ...point, evidence: '昨天再\n下雨了。' }] }, { ...ctx, chatNotice: turns }), /learner line/);
  assert.equal(actionSchema.safeParse({ ...chat(slip), pasted: [[0, 20]] }).success, false);
});

test('reflection before quiet owns its lines and a later reflection checks only the untouched suffix', async t => {
  const f = await setup(t);
  await f.j.act(chat(reach));
  await f.j.act(reflect());
  await f.quiet();
  assert.deepEqual(f.reads().map(c => c.trigger), ['notice']);
  assert.equal(targetByForm(f.db, '分心')?.correction, undefined);
  await f.j.act(chat(slip));
  await f.quiet();
  await f.j.act(chat('雨停了。'));
  const review = await f.j.act(reflect());
  await f.quiet();
  assert.equal(review.reflections.length, 2);
  assert.ok(f.calls.findLast(c => c.trigger === 'reflect')?.reflectionTurns?.some(m => m.text === slip));
  assert.deepEqual(f.reads().map(c => c.notice?.text ?? c.trigger), [reach, 'chatNotice', '雨停了。']);
  assert.equal(f.signals().filter(s => s.form === '又').length, 1);
});

test('a check in flight neither blocks the partner nor competes with a reflection', async t => {
  const started = latch();
  const gate = latch();
  const f = await setup(t, { async tutor(ctx) {
    if (ctx.trigger === 'chatNotice') { started.resolve(); await gate.promise; }
    return demoTutor(ctx);
  } });
  await f.j.act(chat(reach));
  await idle(f.j);
  t.mock.timers.tick(CHAT_QUIET_MS);
  await started.promise;
  const view = await f.j.act(reflect());
  assert.ok(view.reflections.at(-1)?.takeaways.some(t => t.text.includes('分心')));
  const next = await f.j.act(chat('我先走了。'));
  assert.equal(next.chat.at(-1)?.text, '然后呢？');
  gate.resolve();
  await idle(f.j);
  assert.deepEqual(f.reads().map(c => c.trigger), ['chatNotice']);
  assert.equal(f.signals().filter(s => s.form === '分心').length, 1);
  await f.quiet();
  assert.deepEqual(f.reads()[1].chatNotice?.map(c => c.learner), [['我先走了。']]);
});

test('an interrupted check resumes, and a failed batch spends one daily check and stops', async t => {
  const gate = latch();
  const entered = latch();
  let tries = 0;
  const f = await setup(t, { mode: 'live', compare: demoCuration, async tutor(ctx) {
    if (ctx.trigger === 'chatNotice') {
      if (++tries === 1) { entered.resolve(); await gate.promise; }
      else throw new Error('Provider unavailable');
    }
    return demoTutor(ctx);
  } });
  const first = chat(slip);
  await f.j.act(first);
  await f.j.act(chat(reach));
  for (let i = 0; i < 149; i++) addJudgment(f.db, { id: randomUUID(), eventId: first.id,
    source: 'model:other/notice-v6', body: { failed: 'timeout' }, at: new Date().toISOString() });
  await idle(f.j);
  t.mock.timers.tick(CHAT_QUIET_MS);
  await entered.promise;
  f.reopen();
  gate.resolve();
  await idle(f.j);
  assert.equal(tries, 2);
  assert.equal(judgedToday(f.db, 'UTC'), 150);
  assert.equal(nextChatStretch(f.db), undefined);
  await f.j.act(chat(slip));
  await f.quiet();
  assert.equal(tries, 2);
  assert.ok(nextChatStretch(f.db));
  t.mock.timers.tick(86_400_000);
  await idle(f.j);
  await idle(f.reopen());
  assert.equal(tries, 3);
  assert.equal(judgedToday(f.db, 'UTC'), 1);
  assert.deepEqual(targets(f.db), []);
});

test('a prepared exercise on an existing expression gives way to the chat lesson', async t => {
  const f = await setup(t);
  upsertTarget(f.db, { form: '分心', origin: 'noticed', gloss: 'get distracted', at: new Date().toISOString() });
  await f.j.curate();
  const candidate = () => collectCuration(f.db, f.path, new Date()).input.candidates.find(c => c.label === '分心');
  assert.equal(candidate()?.eligibility?.reason, 'Prepared');
  await f.j.act(chat(reach));
  await f.quiet();
  await f.j.curate();
  const lesson = (await start(f.j)).practice.card;
  assert.equal(lesson?.kind, 'lesson');
  assert.ok(lesson.teaching![0].parts[0].text.includes('get distracted'));
});

test('a reach must teach and test the same expression', () => {
  const target = { form: '分心', line: reach, reach: 'get distracted', relatedForms: [], note: '', previousPrompts: [] };
  const ctx: TurnContext = { trigger: 'correctionLesson', surface: 'practice', message: '', source: '',
    tutorHistory: [], chatHistory: [], saved: [], correctionLesson: target };
  const lesson = demoCorrectionLesson(target);
  assert.throws(() => correctionLesson.validate({ correctionLesson: { ...lesson,
    corrected: '我在图书馆老是走神。', change: '走神 means your mind wanders.' } }, ctx), /Teach and practise/);
  assert.throws(() => correctionLesson.validate({ correctionLesson: { ...lesson,
    recall: { ...lesson.recall, answer: '走神' } } }, ctx), /Teach and practise/);
});

test('the hosted journal round-trips a pending deadline, accounting and attribution through storage', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-01T12:00:00Z') });
  const db = fresh('UTC');
  const backend = { ...demo, mode: 'live' as const, compare: demoCuration };
  const first = openJournal({ db, lookupRevision: 0n }, backend);
  const send = chat(slip);
  await first.act(send);
  await first.act(chat('我没带伞。'));
  await idle(first);
  assert.equal(first.nextNoticeAt(), Date.now() + CHAT_QUIET_MS);
  first.close();
  t.mock.timers.setTime(Date.now() + CHAT_QUIET_MS);
  const reopened = decode(structuredClone({ ...db.rows, ...encode(db) }));
  const second = openJournal({ db: reopened, lookupRevision: 0n }, backend);
  t.after(() => second.close());
  await idle(second);
  const saved = decode(structuredClone({ ...reopened.rows, ...encode(reopened) }));
  assert.equal(judgedToday(saved, 'UTC'), 1);
  assert.equal(nextChatStretch(saved), undefined);
  assert.equal(targetByForm(saved, '又')?.correction?.eventId, send.id);
  await second.act(reflect());
  await idle(second);
  assert.equal(judgedToday(reopened, 'UTC'), 1);
});

test('a parked journal waking past both deadlines checks the chat before freezing the comparison', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-01T12:00:00Z') });
  const comparisons: string[][] = [];
  const backend: Backend = { ...demo, compare: async input => {
    comparisons.push(input.candidates.map(c => c.label));
    return [];
  } };
  const db = fresh('UTC');
  const path: JournalWorkspace = { db, lookupRevision: 0n };
  const first = openJournal(path, backend);
  await idle(first);
  await first.act(chat('明天我坐火车。'));
  await idle(first);
  const continuation = path.park!();
  first.close();
  assert.deepEqual(comparisons, []);
  t.mock.timers.setTime(Date.now() + 11 * 60_000);
  const second = openJournal({ db, lookupRevision: 0n, continuation }, backend);
  t.after(() => second.close());
  await idle(second);
  assert.deepEqual(comparisons, [['Learner line 1']]);
});
