import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test, { type TestContext } from 'node:test';
import { createActivity } from './src/activity/activity.ts';
import { importHosted, type HostedExport } from './hosted-import.ts';
import { openJournal } from './journal.ts';
import { demoFriend, demoTutor } from './src/practice/practice.ts';
import { rank, signalsFrom, type Signal } from './src/practice/priority.ts';
import { openReaderCatalog } from './src/reading/reader-catalog.ts';
import { openLanguageRelease } from './src/reading/reader-language-release.ts';
import { createLookupService } from './src/reading/reader-lookup-service.ts';
import { addJudgment, appendEvent, createRecordTables, events, judgments, nextUnjudged, targets, type RecordedEvent, type Target } from './record.ts';
import { notice, noticeSourcesFor } from './src/tutor/situations/notice.ts';
import { writeReleaseFixture } from './test/reader-release-fixture.ts';
import type { TurnContext, TutorResult } from './src/tutor/tutor.ts';
import { seedQueued } from './test/queued.ts';

const demo = {
  mode: 'demo' as const,
  tutor: async (ctx: TurnContext) => demoTutor(ctx),
  friend: async (ctx: TurnContext) => demoFriend(ctx),
};
type Journal = ReturnType<typeof openJournal>;
async function settle(j: Journal) {
  for (let i = 0; i < 100 && j.busy(); i++) await new Promise((r) => setTimeout(r, 20));
  assert.equal(j.busy(), false, 'background work should finish');
}
function sandbox() {
  const folder = mkdtempSync(join(tmpdir(), 'journal-record-'));
  return { path: join(folder, 'journal.db'), done: () => rmSync(folder, { recursive: true, force: true }) };
}
const read = <T>(path: string, f: (db: DatabaseSync) => T) => {
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    return f(db);
  } finally {
    db.close();
  }
};
const hosted = (over: Partial<HostedExport['words'][number]> & { hanzi: string }): HostedExport['words'][number] => ({
  pinyin: null, meaning: null, mode: 'practice', inStash: true, dismissedAt: null, addedAt: null, lastPractisedAt: null,
  dueAt: null, intervalHours: null, attempts: 0, incorrect: 0, lastIncorrectAt: null, recentMistakes: [], ...over,
});

test('reflecting before the quiet deadline uses the reflection notice, so a reach the learner was shown links to the word already held', async () => {
  const box = sandbox();
  const db = new DatabaseSync(box.path);
  importHosted(db, {
    exportedAt: '2026-11-20T00:00:00.000Z',
    learner: 'test',
    words: [hosted({ hanzi: '分心', meaning: 'be distracted', dueAt: '2026-11-01T00:00:00.000Z', intervalHours: 240, attempts: 6, incorrect: 2 })],
  });
  db.close();
  const j = openJournal(box.path, demo);
  try {
    await j.act({ id: randomUUID(), type: 'chat', message: '我在图书馆老是 get distracted。', source: '' });
    await settle(j);
    assert.equal(read(box.path, judgments).length, 0, 'a chat line waits for a quiet stretch');
    await j.act({ id: randomUUID(), type: 'reflect', source: '' });
    await settle(j);
    const [chat, event] = read(box.path, events);
    assert.equal(chat.kind, 'chat');
    assert.equal(event.kind, 'reflect');
    assert.equal(event.text, '我在图书馆老是 get distracted。');
    assert.match(String(event.context.tutorSaid), /分心/, 'the judgment sees the takeaways the learner read');
    const [judgment] = read(box.path, judgments);
    assert.equal(judgment.eventId, event.id);
    assert.equal(judgment.source, 'demo:notice-v6');
    const target = read(box.path, targets).find((t) => t.form === '分心')!;
    assert.equal(target.origin, 'imported', 'the need attaches to the imported word rather than creating another');
    const top = j.priority()[0];
    assert.equal(top.target.form, '分心');
    assert.match(top.reasons.join(' '), /needed in “get distracted”/);
    assert.match(top.reasons.join(' '), /also in the old app/);
  } finally {
    j.close();
    box.done();
  }
});

test('each margin notice sees the selection and only the reply to that question', async t => {
  const box = sandbox();
  const requests: Record<string, unknown>[] = [];
  const reply = 'Yes, 只是 works here. You could also say 就.';
  const j = openJournal(box.path, {
    ...demo,
    async tutor(ctx) {
      if (ctx.trigger === 'ask') return { reply, action: null };
      if (ctx.trigger === 'notice') requests.push(notice.buildInput(ctx));
      return demoTutor(ctx);
    },
  });
  t.after(() => { j.close(); box.done(); });
  const quote = '旧报刊亭';
  const ownerId = 'riverside-kiosk';
  const block = j.readingParagraphs(ownerId)![0];
  const startOffset = block.text.indexOf(quote);
  const id = randomUUID();
  const question = 'Can I say 我只是看了一眼？';
  const note = 'I remember that kiosk.';
  await j.act({ type: 'annotationPost', id, message: question, askTutor: true,
    anchor: { surface: 'read', ownerId, startId: block.id, endId: block.id, startOffset, endOffset: startOffset + quote.length, quote } });
  await settle(j);
  await j.act({ type: 'annotationPost', id: randomUUID(), annotationId: id, message: note, askTutor: false });
  await settle(j);
  const [asked, written] = read(box.path, events);
  assert.deepEqual(asked.context, { respondingTo: quote, tutorSaid: reply });
  assert.deepEqual(written.context, { respondingTo: quote });
  assert.ok(!('tutorSaid' in requests[1]));
  assert.deepEqual(requests.map(r => [r.kind, r.text, r.respondingTo, r.tutorSaid]), [
    ['annotation', question, quote, reply], ['annotation', note, quote, undefined],
  ]);
});

test('ChatGPT capture preserves the original evidence once across concurrent calls, retries and restart', async t => {
  const start = Date.parse('2026-12-07T15:00:00Z');
  t.mock.timers.enable({ apis: ['Date'], now: start });
  const box = sandbox();
  let journal = openJournal(box.path, demo);
  const capture = {
    type: 'externalLearningMoment' as const, id: randomUUID(), title: 'Getting distracted', forms: ['分心'],
    learnerQuote: '我在图书馆老是 get distracted。', difficulty: 'How to say “get distracted” at the library.',
    tutorFeedback: 'Use 分心 for losing focus.', explicitSave: false,
  };
  const repeat = { ...capture, id: randomUUID(), title: 'Losing focus at the library',
    learnerQuote: '我在图书馆老是 get distractedd!', tutorFeedback: '分心 means to get distracted.' };
  try {
    const before = journal.get();
    await Promise.all([journal.act(capture), journal.act(capture), journal.act(repeat)]);
    await settle(journal);
    const after = journal.get();
    const notes = after.saved.filter(item => item.kind === 'Note');
    assert.equal(notes.length, 1);
    const [note] = notes;
    assert.equal(note.kind, 'Note');
    assert.equal(note.title, capture.title);
    assert.equal(note.source, 'External tutor · ChatGPT');
    assert.equal(note.savedAt, new Date(start).toISOString());
    assert.equal(after.activity.length, 1);
    assert.equal(after.activity[0].source, note.source);
    assert.ok(note.detail.includes(capture.learnerQuote) && note.detail.includes(capture.difficulty));
    assert.ok(note.detail.includes(capture.tutorFeedback));
    const recorded = read(box.path, events);
    assert.deepEqual(recorded.map(event => event.kind), ['externalLearningMoment', 'addWord']);
    const [event, intake] = recorded;
    assert.equal(intake.ref, note.id);
    assert.equal(event.id, capture.id);
    assert.equal(event.kind, 'externalLearningMoment');
    assert.equal(event.surface, 'externalTutor');
    assert.equal(event.ref, note.id);
    assert.equal(event.at, note.savedAt);
    assert.equal(event.text, capture.learnerQuote);
    assert.deepEqual(event.context, { forms: capture.forms, difficulty: capture.difficulty,
      tutorSaid: capture.tutorFeedback, explicitSave: false, source: 'ChatGPT' });
    assert.deepEqual(after.wordIntakes.map(word => [word.id, word.intent]), [[intake.id, 'ask']]);
    assert.deepEqual(after.practice, before.practice);
    assert.equal(after.tutor.at(-1)?.wordIntakeId, intake.id);
    assert.deepEqual(after.chat, before.chat);
    assert.deepEqual(read(box.path, targets).map(target => target.form), ['分心']);
    assert.equal(note.triage?.status, 'done');

    journal.close();
    journal = openJournal(box.path, demo);
    t.mock.timers.setTime(start + 10 * 60_000);
    await journal.act({ ...repeat, id: randomUUID() });
    assert.equal(journal.get().saved.filter(item => item.kind === 'Note').length, 1);
    t.mock.timers.setTime(start + 10 * 60_000 + 1);
    await journal.act(capture);
    await journal.act(repeat); // A suppressed call also has a durable receipt.
    assert.equal(journal.get().saved.filter(item => item.kind === 'Note').length, 1);
    await assert.rejects(journal.act({ ...capture, title: 'A different request' }), /already identifies a different request/);
    await journal.act({ ...capture, id: randomUUID() });
    assert.equal(journal.get().saved.filter(item => item.kind === 'Note').length, 2);
    assert.equal(read(box.path, events).filter(event => event.kind === 'externalLearningMoment').length, 2);
  } finally {
    journal.close();
    box.done();
  }
});

test('an explicit save can precede feedback, and different forms or short learner examples remain distinct', async () => {
  const box = sandbox();
  const journal = openJournal(box.path, demo);
  const capture = {
    type: 'externalLearningMoment' as const, title: 'Direction', forms: ['来', '去'],
    learnerQuote: '进来', difficulty: 'Which direction does this indicate?', explicitSave: true,
  };
  try {
    for (const fields of [capture, { ...capture, learnerQuote: '进去' }, { ...capture, forms: ['进'] }]) {
      await journal.act({ ...fields, id: randomUUID() });
    }
    const recorded = read(box.path, events);
    assert.equal(recorded.length, 3);
    assert.equal(journal.get().saved.length, 3);
    assert.equal(recorded[0].context.explicitSave, true);
    assert.ok(!('tutorSaid' in recorded[0].context));
    assert.ok(!journal.get().saved[0].detail.includes('ChatGPT feedback'));
  } finally {
    journal.close();
    box.done();
  }
});

test('converted history becomes events without times, and the model never reads it', async () => {
  const box = sandbox();
  const seed = new DatabaseSync(box.path);
  seed.exec('CREATE TABLE journal(id INTEGER PRIMARY KEY, revision INTEGER, body TEXT)');
  seed.prepare('INSERT INTO journal VALUES (1, 3, ?)').run(
    JSON.stringify({
      tutor: [{ role: 'user', text: 'How do I say get distracted?' }],
      activeThreadId: 'first',
      threads: [{ id: 'first', title: 'Library', turns: [{ id: 't1', role: 'user', text: '我老是 get distracted。' }] }],
      reflections: [], annotationThreads: [], activity: [], saved: [], pending: [], notice: '',
      reading: { documentId: 'river', positions: {}, annotations: [], imports: [] },
      attempts: [{ id: 'a1', card: { id: 'c', kind: 'choice', prompt: 'p', choices: ['修理', '修复'], answer: '修复', explanation: 'e', source: 's', targets: ['修复'] }, answer: '修理', result: { correct: false, feedback: 'e' } }],
      practice: { mode: 'Daily mix', cards: [], index: 0, result: null },
    }),
  );
  seed.close();
  const j = openJournal(box.path, demo);
  try {
    await settle(j);
    const converted = read(box.path, events);
    assert.deepEqual(converted.map((e) => e.kind).sort(), ['answer', 'ask', 'chat']);
    assert.ok(converted.every((e) => e.at === null));
    const all = read(box.path, judgments);
    assert.deepEqual(all.map((x) => x.source), ['rule:choice-v1'], 'only the free rule judgment, no model reading');
    assert.equal(j.priority()[0]?.target.form, undefined, 'no target exists for an unsaved word');
    j.close();
    // Reopening does not convert twice.
    const again = openJournal(box.path, demo);
    again.close();
    assert.equal(read(box.path, events).length, converted.length);
  } finally {
    box.done();
  }
});

test('daily mix teaches a saved word on a lesson card that asks nothing, and finishing it records the lesson with an assigned policy', async () => {
  const box = sandbox();
  const asked: TurnContext[] = [];
  const j = openJournal(box.path, {
    ...demo,
    tutor: async (ctx: TurnContext) => {
      if (ctx.trigger === 'teach' || ctx.practiceWord || ctx.trigger === 'reveal') asked.push(ctx);
      return demoTutor(ctx);
    },
  });
  try {
    await j.act({ id: randomUUID(), type: 'addWord', text: '报备', context: '朋友说出去玩要跟男朋友报备' });
    await settle(j);
    assert.match(j.priority()[0].reasons.join(), /saved, not practiced yet/);
    await j.curate();
    const s = await j.act({ id: randomUUID(), type: 'practice', mode: 'Daily mix' });
    const card = s.practice.card!;
    assert.equal(card.kind, 'lesson', 'the word is taught on a card of its own');
    assert.equal(card.purpose, 'teach');
    assert.equal(card.teaching![0].parts[0].kind, 'text', 'the lesson opens with a scene');
    assert.deepEqual(asked.map(ctx => ctx.trigger), ['teach', 'practice']);
    const [teach, recall] = asked;
    assert.equal(teach.writer?.focus, '报备');
    assert.equal(recall.writer?.focus, teach.writer?.focus);
    assert.equal(recall.source, teach.teach?.encounter);
    assert.equal(recall.practiceWord?.title, '报备');
    assert.deepEqual(teach.teach, {
      form: '报备',
      pinyin: 'bàobèi',
      gloss: 'Notify someone for the record or to keep them informed.',
      encounter: '朋友说出去玩要跟男朋友报备',
      savedExample: {
        text: '周末有访客，需要提前向物业报备。',
        translation: 'If you have visitors this weekend, you need to notify the property manager in advance.',
      },
    });
    await assert.rejects(j.act({ id: randomUUID(), type: 'answer', cardId: card.id, answer: '报备' }), /nothing to answer/);
    await j.act({ id: randomUUID(), type: 'next', cardId: card.id });
    await settle(j);
    const recorded = read(box.path, events);
    assert.equal(recorded.filter((e) => e.kind === 'answer').length, 0, 'no check right after teaching');
    const lesson = recorded.find((e) => e.kind === 'lesson')!;
    assert.deepEqual(lesson.targets, ['报备']);
    const graduation = lesson.context.graduation as { policy: string; version: string };
    assert.ok(['A', 'B', 'C'].includes(graduation.policy), 'one policy is assigned at random');
    assert.equal(graduation.version, 'graduation-v1');
    assert.ok((lesson.context.sentences as string[]).length, 'the taught sentences stay with the lesson');
    assert.deepEqual(recall.taughtWith, lesson.context.sentences);
    const sources = read(box.path, db => db.prepare(`SELECT card->>'source' AS lesson,
      card->>'$.followUp.source' AS recall FROM curation_preparations WHERE card->>'id'=?`).get(card.id)!);
    assert.equal(sources.lesson, teach.teach?.encounter);
    assert.equal(sources.recall, sources.lesson);
    assert.deepEqual(read(box.path, judgments).map((x) => x.source), ['demo/admit-v3'], 'the assignment is part of the event, not a rerunnable judgment; only the save’s admission is judged');
    const ranked = j.priority().find((r) => r.target.form === '报备')!;
    assert.equal(ranked.purpose, 'settle');
    assert.equal(ranked.stage, 'first');
    const first = j.get().practice.card!;
    assert.equal(first.kind, 'recall');
    await j.act({ type: 'reveal', id: randomUUID(), cardId: first.id });
    await settle(j);
    assert.equal(asked.find(c => c.reveal)?.reveal?.encounter, sources.lesson);
  } finally {
    j.close();
    box.done();
  }
});

test('when teaching fails, no lesson is shown and the word stays new', async () => {
  const box = sandbox();
  const j = openJournal(box.path, {
    ...demo,
    tutor: async (ctx: TurnContext) => {
      if (ctx.trigger === 'teach') throw new Error('offline');
      return demoTutor(ctx);
    },
  });
  try {
    await j.act({ id: randomUUID(), type: 'addWord', text: '分心' });
    await settle(j);
    await j.curate();
    await j.act({ id: randomUUID(), type: 'practice', mode: 'Daily mix' });
    await settle(j);
    const stored = j.get();
    assert.ok(!stored.practice.card || stored.practice.card.kind !== 'lesson');
    assert.equal(read(box.path, db => db.prepare("SELECT status FROM curation_preparations WHERE detail LIKE '%offline%'").get()?.status),
      'deferred', 'the failed preparation is retained for diagnosis');
    assert.equal(read(box.path, events).filter((e) => e.kind === 'lesson').length, 0);
    assert.equal(j.priority().find((r) => r.target.form === '分心')?.purpose, 'teach', 'the word is still waiting to be taught');
  } finally {
    j.close();
    box.done();
  }
});

const target = (form: string, over: Partial<Target> = {}): Target => ({
  id: 1, form, kind: 'word', gloss: null, pinyin: null, origin: 'noticed', createdAt: '2026-11-01T00:00:00.000Z', hosted: null, ...over,
});
const at = (day: number) => new Date(Date.UTC(2026, 10, day, 12)).toISOString();
const now = new Date(Date.UTC(2026, 10, 23, 12));

test('a weakness gets a bounded number of clean days, then graduates', () => {
  const need: Signal = { form: '修复', role: 'needed', at: at(18), eventId: 'e1' };
  const open = rank([target('修复')], [need], now, 'UTC');
  assert.ok(open[0].score > 2);
  const once = rank([target('修复')], [need, { form: '修复', role: 'correct', at: at(19), eventId: 'e2' }], now, 'UTC');
  assert.ok(once[0].score < open[0].score);
  const twice = rank(
    [target('修复')],
    [need, { form: '修复', role: 'correct', at: at(19), eventId: 'e2' }, { form: '修复', role: 'used', at: at(21), eventId: 'e3' }],
    now,
    'UTC',
  );
  assert.equal(twice.length, 0, 'two clean days after the latest weakness retire it');
  const sameDay = rank(
    [target('修复')],
    [need, { form: '修复', role: 'correct', at: at(19), eventId: 'e2' }, { form: '修复', role: 'correct', at: at(19), eventId: 'e3' }],
    now,
    'UTC',
  );
  assert.equal(sameDay.length, 1, 'repeats on one day count once');
});

test('a correct choice is recognition and never counts toward graduation; a wrong one is still a miss', () => {
  const event = (id: string, day: number, kind: 'choice' | 'recall'): [string, RecordedEvent] =>
    [id, { id, seq: day, at: at(day), kind: 'answer', surface: 'practice', ref: null, text: '修复', context: { kind }, targets: ['修复'] }];
  const rule = (eventId: string, kind: 'choice' | 'recall', correct: boolean) =>
    ({ id: 'j-' + eventId, eventId, at: at(23), source: 'rule:' + kind + '-v1', body: { correct, targets: ['修复'] } });
  const evs = new Map([event('c1', 19, 'choice'), event('c2', 20, 'choice'), event('c3', 21, 'choice'), event('r1', 19, 'recall'), event('r2', 21, 'recall')]);
  const roles = signalsFrom([rule('c1', 'choice', true), rule('c3', 'choice', false), rule('r1', 'recall', true)], evs).map((s) => s.role);
  assert.deepEqual(roles, ['recognized', 'missed', 'correct']);
  const need: Signal = { form: '修复', role: 'needed', at: at(18), eventId: 'n' };
  const choices = signalsFrom([rule('c1', 'choice', true), rule('c2', 'choice', true)], evs);
  const afterChoices = rank([target('修复')], [need, ...choices], now, 'UTC');
  assert.equal(afterChoices.length, 1, 'two correct choices on two days retire nothing');
  assert.doesNotMatch(afterChoices[0].reasons.join(), /clean day/);
  const recalls = signalsFrom([rule('r1', 'recall', true), rule('r2', 'recall', true)], evs);
  assert.equal(rank([target('修复')], [need, ...recalls], now, 'UTC').length, 0, 'two correct recalls on two days do');
});

test('target use in an open answer is a signal for priority, never for graduation', () => {
  const need: Signal = { form: '体面', role: 'needed', at: at(18), eventId: 'n' };
  const openUse = (day: number): Signal => ({ form: '体面', role: 'used', at: at(day), eventId: 'o' + day, practice: true });
  const prompted = rank([target('体面')], [need, openUse(19), openUse(21)], now, 'UTC');
  assert.equal(prompted.length, 1, 'natural use in open answers does not retire a weakness');
  const ownUse = (day: number): Signal => ({ form: '体面', role: 'used', at: at(day), eventId: 'u' + day });
  assert.equal(rank([target('体面')], [need, ownUse(19), ownUse(21)], now, 'UTC').length, 0, 'the learner’s own use elsewhere still does');
  const avoided: Signal = { form: '潜台词', role: 'avoided', at: at(20), eventId: 'a', practice: true };
  assert.equal(rank([target('潜台词')], [avoided], now, 'UTC').length, 0, 'an open answer that did without the expression is no weakness');
  const flawed: Signal = { form: '人家', role: 'flawed', at: at(20), eventId: 'f', practice: true };
  const raised = rank([target('人家')], [flawed], now, 'UTC');
  assert.equal(raised[0]?.pressing, true, 'a flawed use in an open answer raises the target');
  assert.equal(raised[0].purpose, 'weakness');
});

test('a choice is allowed only for a contrast the learner has demonstrably confused', () => {
  const slip: Signal = { form: '有意', role: 'needed', at: at(18), eventId: 's', evidence: '有意思的避开下乡' };
  const fresh = rank([target('有意')], [slip], now, 'UTC')[0];
  assert.equal(fresh.purpose, 'weakness');
  assert.equal(fresh.contrast, undefined, 'a slip comes back first as recall');
  const recalled: Signal = { form: '有意', role: 'correct', at: at(19), eventId: 'r', practice: true };
  assert.equal(rank([target('有意')], [slip, recalled], now, 'UTC')[0].contrast, true, 'after a recall, the confused contrast may be a choice');
  const miss = (day: number): Signal => ({ form: '修复', role: 'missed', at: at(day), eventId: 'm' + day, practice: true });
  assert.equal(rank([target('修复')], [miss(19)], now, 'UTC')[0].contrast, undefined);
  const twice = rank([target('修复')], [miss(19), miss(20)], now, 'UTC')[0];
  assert.equal(twice.contrast, true, 'a repeated miss is a demonstrated confusion');
  assert.equal(twice.purpose, 'review');
});

test('new signals outweigh the old app, whose misses still order its due words', () => {
  const due = { mode: 'practice', inStash: true, dismissed: false, addedAt: null, lastPractisedAt: null, dueAt: at(10), intervalHours: 240, lastIncorrectAt: null, recentMistakes: [] };
  const ranked = rank(
    [
      target('稳', { origin: 'imported', hosted: { ...due, attempts: 20, incorrect: 0 } }),
      target('修复', { origin: 'imported', hosted: { ...due, attempts: 20, incorrect: 6, lastIncorrectAt: at(15) } }),
      target('透透气'),
      target('报备', { origin: 'imported', hosted: { ...due, dismissed: true, attempts: 3, incorrect: 3 } }),
    ],
    [{ form: '透透气', role: 'flawed', at: at(5), eventId: 'e' }],
    now,
    'UTC',
  );
  assert.deepEqual(ranked.map((r) => r.target.form), ['透透气', '修复', '稳']);
  assert.ok(ranked[1].score <= 0.3, 'the hosted SRS contributes at most 0.3');
});

test('an unstudied stash word waits to be taught; unstudied bulk words are not imported', () => {
  const box = sandbox();
  const db = new DatabaseSync(box.path);
  try {
    importHosted(db, {
      exportedAt: now.toISOString(),
      learner: 'test',
      words: [hosted({ hanzi: '钻空子', mode: 'unstudied' }), hosted({ hanzi: '公共汽车', mode: 'unstudied', inStash: false }), hosted({ hanzi: '稳', inStash: false, dueAt: at(10), attempts: 10, incorrect: 3 })],
    });
    const ranked = rank(targets(db), [], now, 'UTC');
    assert.deepEqual(ranked.map((r) => r.target.form), ['钻空子', '稳']);
    assert.match(ranked[0].reasons.join(), /in the old stash, never taught/);
    assert.ok(ranked[1].score > 0.1, 'a studied word outside the stash is not discounted');
  } finally {
    db.close();
    box.done();
  }
});

test('only the newest model reading of an event counts, and failed readings count for nothing', () => {
  const e = { id: 'e', seq: 1, at: at(20), kind: 'chat' as const, surface: 'chat', ref: null, text: '我想出去透气', context: {}, targets: [] };
  const reading = (when: number, needs: string[]) => ({
    id: String(when), eventId: 'e', at: at(when), source: 'model:x/notice-v1',
    body: { communicated: 'clear', uses: [], intended: [], needs: needs.map((form) => ({ form, kind: 'word', gloss: '', evidence: '透气', note: '' })) },
  });
  const failed = { id: 'f', eventId: 'e', at: at(22), source: 'model:x/notice-v1', body: { failed: 'timeout' } };
  const signals = signalsFrom([reading(20, ['透透气']), reading(21, ['出去走走']), failed], new Map([['e', e]]));
  assert.deepEqual(signals.map((s) => s.form), ['出去走走']);
});

test('a notice quotes the learner exactly and answers for every intended form', () => {
  const input: TurnContext = {
    trigger: 'notice', message: '', surface: 'chat', source: '', tutorHistory: [], chatHistory: [], saved: [],
    notice: { kind: 'answer', text: '我只是看了一眼', intended: ['只是'], knownInText: ['只是'] },
  };
  assert.deepEqual(Object.keys(notice.schema.shape.notice.shape).sort(), ['confusions', 'intended', 'needs', 'uses']);
  const ok = notice.schema.parse({ notice: { uses: [], needs: [], intended: [{ form: '只是', outcome: 'natural' }], confusions: [] } });
  assert.equal(notice.validate(ok, input).intended[0].outcome, 'natural');
  assert.throws(() => notice.validate({ notice: { ...ok.notice, intended: [] } }, input), /intended form/);
  assert.throws(
    () => notice.validate({ notice: { ...ok.notice, needs: [{ form: '瞥', kind: 'word', gloss: 'glance', evidence: 'glanced', note: '' }] } }, input),
    /quote the learner text/,
  );
  assert.throws(() => notice.validate({ notice: { ...ok.notice, uses: [{ form: 'only', kind: 'word', quality: 'natural', note: '' }] } }, input), /Chinese/);
  const demo = demoTutor(input);
  assert.ok(demo.notice && !('communicated' in demo.notice));
  assert.ok(!('communicated' in notice.validate(demo, input)));
});

test('a notice preserves only confusions attributed to one quoted learner line and a specific target', () => {
  const text = '技术员修理了损坏的数据。\n他们昨天保养了自行车。';
  const input: TurnContext = {
    trigger: 'notice', message: '', surface: 'chat', source: '', tutorHistory: [], chatHistory: [], saved: [],
    notice: {
      kind: 'reflect', text, intended: [], knownInText: [], tutorSaid: 'Use 修复 for the damaged data.',
    },
  };
  const body = {
    uses: [{ form: '保养', kind: 'word', quality: 'natural', note: '' }], intended: [],
    needs: [{ form: '修复', kind: 'word', gloss: 'restore', evidence: '修理了损坏的数据', note: '' }],
  } as const;
  const supported = { form: '修复', confusedForm: '修理', evidence: '修理了损坏的数据' };
  const confusions = [
    supported,
    { form: '修复', confusedForm: '保养', evidence: '修理了损坏的数据' }, // Appears only on another line.
    { form: '修复', confusedForm: '保养', evidence: text }, // The whole reflection cannot establish the slip.
    { form: '保养', confusedForm: '修理', evidence: '修理了损坏的数据' }, // No flaw or need for this target.
    { form: '修复', confusedForm: '修理', evidence: '修理了硬盘' }, // Not a quote of the learner.
  ];
  const raw = notice.schema.parse({ notice: { ...body, confusions } });
  assert.deepEqual(notice.validate(raw, input), { ...body, confusions: [supported] });
  const { confusions: _missing, ...legacy } = raw.notice;
  assert.equal(notice.schema.safeParse({ notice: legacy }).success, false, 'the model must report its attributions');
  assert.deepEqual(notice.validate({ notice: legacy }, input), { ...body, confusions: [] });
});

test('an open answer can show a confusion for an intended form used with a flaw', () => {
  const input: TurnContext = {
    trigger: 'notice', message: '', surface: 'chat', source: '', tutorHistory: [], chatHistory: [], saved: [],
    notice: { kind: 'answer', text: '他有意思地躲开了，只是不愿意谈起这件事。', intended: ['有意', '只是', '话题'], knownInText: ['只是'] },
  };
  const supported = { form: '有意', confusedForm: '有意思', evidence: '有意思地躲开了' };
  const raw = notice.schema.parse({ notice: {
    uses: [], needs: [], intended: [
      { form: '有意', outcome: 'flawed' }, { form: '只是', outcome: 'natural' }, { form: '话题', outcome: 'avoided' },
    ],
    confusions: [
      supported,
      { form: '只是', confusedForm: '不愿意', evidence: '只是不愿意谈起这件事' },
      { form: '话题', confusedForm: '这件事', evidence: '谈起这件事' },
    ],
  } });
  assert.deepEqual(notice.validate(raw, input).confusions, [supported]);
});

test('the newer notice queue skips judgments from an earlier notice version of the same model', () => {
  const db = new DatabaseSync(':memory:');
  try {
    createRecordTables(db);
    const event = { at: at(22), kind: 'reflect' as const, surface: 'chat', text: '我想出去走走' };
    appendEvent(db, { ...event, id: 'new' });
    appendEvent(db, { ...event, id: 'other-model' });
    appendEvent(db, { ...event, id: 'same-model' });
    addJudgment(db, { at: at(22), id: 'old', eventId: 'same-model', source: 'model:x/notice-v1', body: { failed: 'timeout' } });
    addJudgment(db, { at: at(22), id: 'other', eventId: 'other-model', source: 'model:y/notice-v1', body: {} });
    appendEvent(db, { ...event, id: 'margin', kind: 'annotation' });
    addJudgment(db, { at: at(22), id: 'prior', eventId: 'margin', source: 'model:x/notice-v3', body: {} });
    appendEvent(db, { ...event, id: 'reflected' });
    const prior = { communicated: 'clear', uses: [{ form: '走走', kind: 'word', quality: 'natural', note: '' }],
      intended: [], needs: [], confusions: [] };
    addJudgment(db, { at: at(22), id: 'v4', eventId: 'reflected', source: 'model:x/notice-v4', body: prior });
    const stored = judgments(db).find(j => j.id === 'v4')!;
    assert.deepEqual(stored.body, prior);
    assert.deepEqual(signalsFrom([stored], new Map(events(db).map(e => [e.id, e]))).map(s => s.form), ['走走']);
    appendEvent(db, { ...event, id: 'previous-version' });
    addJudgment(db, { at: at(22), id: 'v5', eventId: 'previous-version', source: 'model:x/notice-v5', body: prior });
    const sources = noticeSourcesFor('model:x/');
    assert.equal(sources[0], 'model:x/notice-v6');
    assert.equal(nextUnjudged(db, sources, at(21))?.id, 'other-model');
    addJudgment(db, { at: at(22), id: 'judged', eventId: 'other-model', source: 'model:x/notice-v2', body: {} });
    assert.equal(nextUnjudged(db, sources, at(21))?.id, 'new');
  } finally {
    db.close();
  }
});

test('admitted words remain available despite open work, and a taught word settles before it graduates', () => {
  const fresh = Array.from({ length: 7 }, (_, i) => target('新' + i, { origin: 'saved', createdAt: at(22) }));
  const all = new Map([...fresh, ...['甲', '乙', '丙'].map((f) => target(f))].map((t) => [t.form, 'explicit save']));
  assert.equal(rank(fresh, [], now, 'UTC', all).length, fresh.length, 'all admitted words can compete');
  assert.equal(rank(fresh, [], now, 'UTC').length, 0, 'nothing unadmitted is taught');
  const natural: Signal = { form: '新0', eventId: 'conversation', at: at(23), practice: false, role: 'used' };
  assert.equal(rank(fresh, [natural], now, 'UTC', all).filter(row => row.fresh).length, fresh.length,
    'a natural use is evidence for the comparison, not a prior lesson');
  const taught = (form: string, day: number): Signal => ({ form, role: 'taught', at: at(day), eventId: 'e-' + form, practice: true });
  const taughtToday = ['甲', '乙', '丙'].map((form) => taught(form, 23));
  const afterTeaching = rank([...fresh, ...['甲', '乙', '丙'].map((f) => target(f, { origin: 'saved' }))], taughtToday, now, 'UTC', all);
  assert.equal(afterTeaching.filter((r) => r.fresh).length, fresh.length, 'teaching earlier today does not reduce the field');
  assert.ok(afterTeaching.find((r) => r.target.form === '甲')?.pressing, 'a word taught today is still settling');
  const busy = Array.from({ length: 8 }, (_, i) => ({ form: '弱' + i, role: 'needed' as const, at: at(20), eventId: 'n' + i }));
  const competing = rank([...fresh, ...busy.map((s) => target(s.form))], busy, now, 'UTC', all);
  assert.equal(competing.filter((r) => r.fresh).length, fresh.length, 'eight open weaknesses do not veto new words');
  const settled = rank([target('甲')], [taught('甲', 18), { form: '甲', role: 'correct', at: at(19), eventId: 'c1' }, { form: '甲', role: 'used', at: at(21), eventId: 'c2' }], now, 'UTC');
  assert.equal(settled.length, 0, 'two clean days after teaching retire it');
});

for (const [typed, matchedAlternative] of [['单 车。', '单车'], ['自 行车。', null]] as const) {
  test('typed recall records the grade and first matching form for ' + typed, async t => {
    const box = sandbox();
    const accepted = ['自行车！', '自行車', '单车', '单 车'];
    const calls: string[] = [];
    const j = openJournal(box.path, {
      ...demo,
      tutor: async ctx => {
        calls.push(ctx.trigger);
        return demoTutor(ctx);
      },
    });
    t.after(() => { j.close(); box.done(); });
    seedQueued(box.path, [{
      kind: 'recall', title: 'Bicycle', rationale: 'Recall the word for bicycle.',
      prompt: 'Bicycle.', answer: '自行车', accepted, choices: [], explanation: '自行车 means bicycle.',
    }]);
    const { practice } = await j.act({ id: randomUUID(), type: 'practice', mode: 'Daily mix' });
    const action = { id: randomUUID(), type: 'answer' as const, cardId: practice.card!.id, answer: typed };
    const state = await j.act(action);
    await j.act(action);
    assert.deepEqual(state.practice.result, { correct: true, feedback: '自行车' });
    assert.ok(!calls.includes('answer') && !calls.includes('miss'), 'no tutor feedback for a correct recall');
    const event = read(box.path, events).find(e => e.id === action.id)!;
    assert.equal(event.ref, action.cardId);
    assert.equal(event.context.correct, true);
    assert.equal(event.text, typed);
    assert.equal(event.context.reference, '自行车');
    assert.deepEqual(event.context.accepted, accepted);
    const evidence = read(box.path, judgments).filter(j => j.eventId === action.id && j.source === 'rule');
    assert.deepEqual(evidence.map(j => j.body), matchedAlternative === null ? [] : [{
      kind: 'valid_alternative', matchedForm: matchedAlternative, reference: '自行车', text: typed, correct: true,
      reason: 'Matched a listed alternative.',
    }]);
  });
}

test('a forgiven recall slip keeps the original answer and feedback without creating practice', async t => {
  const box = sandbox();
  const answer = '之所以把会议改成线上形式是因为某些同时来不了办公室';
  const reference = '之所以把会议改到线上，是因为有几位同事没法来办公室';
  const reply = '同时 should be 同事 here.';
  const pattern = '之所以…是因为…';
  const j = openJournal(box.path, { ...demo, async tutor(ctx) {
    if (ctx.trigger === 'miss') return { reply, valid_alternative: { answer, reason: 'Both halves of the pattern fit.' } };
    return demoTutor(ctx);
  } });
  t.after(() => { j.close(); box.done(); });
  seedQueued(box.path, [{
    kind: 'recall', title: 'Explain the change', rationale: pattern, targets: [pattern],
    prompt: '我们____。', hint: "We moved the meeting online because a few coworkers couldn't come to the office.",
    answer: reference, choices: [], explanation: 'Give the reason using ' + pattern,
  }]);
  const { practice } = await j.act({ id: randomUUID(), type: 'practice', mode: 'Daily mix' });
  const cardId = practice.card!.id;
  const id = randomUUID();
  const state = await j.act({ id, type: 'answer', cardId, answer });
  const result = { correct: true, feedback: reference + '\n' + reply };
  assert.deepEqual(state.practice.result, result);
  assert.deepEqual(state.practice.skipItems, []);
  await j.act({ id: randomUUID(), type: 'next', cardId });
  await settle(j);
  const saved = j.getAttempt(id)!.attempt;
  assert.equal(saved.answer, answer);
  assert.equal(saved.gradeSource, 'tutor');
  assert.deepEqual(saved.result, result);
  const history = read(box.path, events);
  const event = history.find(e => e.id === id)!;
  assert.equal(event.text, answer);
  assert.equal(event.context.tutorVerdict, 'valid_alternative');
  assert.equal(history.some(e => e.kind === 'callback' && e.ref === id), false);
  const rows = read(box.path, judgments).filter(row => row.eventId === id);
  assert.deepEqual(rows.map(row => row.source).sort(), ['tutor', 'tutor:recall-v1']);
  assert.ok(event.at);
  const since = event.at;
  assert.equal(read(box.path, db => nextUnjudged(db, ['unseen-notice-version'], since)), undefined);
});

async function startTypoCheck(t: TestContext, missFeedback?: TutorResult) {
  const box = sandbox();
  const assets = join(dirname(box.path), 'assets');
  writeReleaseFixture(assets);
  const release = openLanguageRelease('v1', assets);
  const db = new DatabaseSync(box.path);
  const activity = createActivity(db);
  // 垂 has a catalog reading. For 锤 only the saved target supplies the reading.
  importHosted(db, { learner: 'fixture', exportedAt: '2026-11-01T00:00:00Z',
    words: [hosted({ hanzi: '锤', meaning: 'hammer', pinyin: 'chuí', dueAt: '2026-11-02T00:00:00Z', attempts: 4,
      incorrect: 1, lastPractisedAt: '2026-10-31T12:00:00Z', lastIncorrectAt: '2026-10-31T12:00:00Z' })] });
  const calls: string[] = [];
  const reader = createLookupService({ release, catalogSnapshot: openReaderCatalog(box.path, release).snapshot,
    contextEnabled: true, async context() { calls.push('reader'); throw new Error('Unexpected reader lookup'); } });
  const j = openJournal(box.path, { ...demo, async tutor(ctx) {
    calls.push(ctx.trigger);
    if (ctx.trigger === 'miss' && missFeedback) return missFeedback;
    return demoTutor(ctx);
  } }, activity, reader.recallLexicon);
  t.after(() => { j.close(); db.close(); release.close(); box.done(); });

  await j.curate();
  const { practice } = await j.act({ id: randomUUID(), type: 'practice', mode: 'Daily mix' });
  assert.equal(practice.card?.kind, 'recall');
  await settle(j);
  return { j, practice, db, calls };
}

test('a tutor-endorsed recall retains its feedback and earns the correct priority signal after a typo pause', async t => {
  const reply = '榔头 also names a hammer.';
  const { j, practice, db, calls } = await startTypoCheck(t, {
    reply, valid_alternative: { answer: '榔头', reason: reply },
    ambiguous_cue: { answer: '锤子', learnerReading: 'A tool.', intendedReading: 'A tool.', reason: 'Different wording.' },
  });
  const typed = { type: 'answer' as const, id: randomUUID(), cardId: practice.card!.id, answer: '榔头' };
  assert.ok((await j.act(typed)).recallPaused, '榔头 is absent from the test lexicon');
  const action = { ...typed, id: randomUUID(), afterTypoPause: true } as const;
  const state = await j.act(action);
  assert.equal(state.practice.result?.correct, true);
  assert.ok(state.practice.result.feedback.endsWith(reply));
  await j.act(action);
  assert.equal(calls.filter(trigger => trigger === 'miss').length, 1);
  const rows = judgments(db).filter(row => row.eventId === action.id);
  assert.deepEqual(rows.filter(row => row.source === 'tutor').map(row => row.body), [{
    kind: 'valid_alternative', reason: reply, text: '榔头', reference: '锤', correct: true,
    model: 'demo', prompt: 'feedback-v20',
  }]);
  const byId = new Map(events(db).map(event => [event.id, event]));
  assert.deepEqual(signalsFrom(rows, byId).map(s => [s.form, s.role, s.exercise]), [['锤', 'correct', 'recall']]);
  assert.deepEqual(state.practice.skipItems, []);
});

for (const scenario of [
  { first: '垂', pause: true, final: '垂', correct: false },
  { first: '垂与', pause: true, final: '锤。', correct: true },
  { first: '𰻞', pause: true, final: '垂', correct: false },
  { first: '图书馆', pause: false, final: '图书馆', correct: false },
]) {
  test(`typed recall grades ${scenario.final} after the learner first submits ${scenario.first}`, async t => {
    const { j, practice, db, calls } = await startTypoCheck(t);
    const action = { type: 'answer' as const, cardId: practice.card!.id, shownAt: practice.card!.shownAt!,
      id: randomUUID(), answer: scenario.first };
    const changes = () => db.prepare('SELECT total_changes() AS n').get()!.n;
    const before = changes();
    calls.length = 0;
    let state = await j.act(action);
    if (scenario.pause) {
      assert.equal(state.recallPaused, true);
      assert.deepEqual(state.practice.card, practice.card);
      assert.equal(state.practice.result, null);
      assert.deepEqual(state.practice.skipItems, [], 'a paused submission has no retry');
      assert.equal(state.attempts.length, 0);
      assert.equal((await j.act(action)).recallPaused, true, 'retrying a lost response preserves the pause');
      assert.equal(changes(), before, 'no journal, receipt, activity or learning-record write');
      assert.deepEqual(calls, [], 'the check never consulted a model');
      state = await j.act({ ...action, id: randomUUID(), answer: scenario.final });
    }
    assert.equal(state.recallPaused, undefined);
    assert.equal(state.practice.result?.correct, scenario.correct);
    assert.deepEqual(state.practice.skipItems.map(item => item.form), scenario.correct ? [] : ['锤']);
    assert.equal(state.attempts.length, 1);
    assert.deepEqual(events(db).filter(e => e.kind === 'answer').map(e => e.text), [scenario.final]);
    assert.deepEqual(calls, scenario.correct ? [] : ['miss'], 'ordinary miss feedback still runs');
  });
}

test('a retry gets its own typing pause and rejects stale submissions', async t => {
  const { j, practice } = await startTypoCheck(t);
  const first = { type: 'answer' as const, id: randomUUID(), cardId: practice.card!.id,
    shownAt: practice.card!.shownAt!, answer: '垂' };
  assert.equal((await j.act(first)).recallPaused, true);
  const confirmed = { ...first, id: randomUUID(), afterTypoPause: true as const };
  assert.equal((await j.act(confirmed)).practice.result?.correct, false);
  const again = await j.act({ type: 'next', id: randomUUID(), cardId: first.cardId });
  const retry = again.practice.card!;
  assert.equal(retry.kind, 'recall');
  await assert.rejects(j.act(first), /exercise changed/);
  await assert.rejects(j.act({ ...first, cardId: retry.id, shownAt: '2000-01-01T00:00:00.000Z' }), /exercise changed/);
  assert.equal((await j.act(confirmed)).practice.result, null, 'a committed retry still replays its receipt');
  assert.equal((await j.act({ ...first, id: randomUUID(), cardId: retry.id, shownAt: retry.shownAt! })).recallPaused, true);
});

test('an imported review accepts normalized forms immediately and sends an unlisted answer to the tutor', async () => {
  const box = sandbox();
  const db = new DatabaseSync(box.path);
  importHosted(db, {
    exportedAt: '2026-11-01T00:00:00.000Z',
    learner: 'test',
    words: [
      hosted({ hanzi: '战胜', pinyin: 'zhànshèng', meaning: 'to prevail over; to defeat', dueAt: '2026-11-05T00:00:00.000Z', intervalHours: 240, attempts: 13, incorrect: 4,
        lastPractisedAt: '2026-10-31T12:00:00Z', lastIncorrectAt: '2026-10-31T12:00:00Z' }),
      hosted({ hanzi: '难得', pinyin: 'nándé', meaning: 'seldom; hard to come by', dueAt: '2026-11-05T00:00:00.000Z', intervalHours: 240, attempts: 9, incorrect: 3,
        lastPractisedAt: '2026-10-31T12:00:00Z', lastIncorrectAt: '2026-10-31T12:00:00Z' }),
    ],
  });
  db.close();
  const j = openJournal(box.path, demo);
  try {
    await j.curate();
    let s = await j.act({ id: randomUUID(), type: 'practice', mode: 'Daily mix' });
    const formFor = (prompt: string) => (prompt.startsWith('to prevail') ? '战胜' : '难得');
    let card = s.practice.card!;
    assert.equal(card.kind, 'recall');
    assert.equal(card.purpose, 'review');
    assert.ok(!card.prompt.includes(formFor(card.prompt)), 'the cue does not give the answer away');
    s = await j.act({ id: randomUUID(), type: 'answer', cardId: card.id, answer: ' ' + formFor(card.prompt) + '。' });
    assert.equal(s.practice.result?.correct, true);
    await j.act({ id: randomUUID(), type: 'next', cardId: card.id });
    await settle(j);
    s = j.get();
    card = s.practice.card!;
    assert.equal(card.kind, 'recall');
    s = await j.act({ id: randomUUID(), type: 'answer', cardId: card.id, answer: '不知道' });
    assert.equal(s.practice.result?.correct, false);
    assert.ok(s.practice.result?.feedback.startsWith(formFor(card.prompt)), 'a miss shows the expected form first');
    await settle(j);
    const sources = read(box.path, judgments).map((x) => x.source);
    assert.deepEqual(sources, ['rule:recall-v1', 'tutor:recall-v1']);
  } finally {
    j.close();
    box.done();
  }
});
