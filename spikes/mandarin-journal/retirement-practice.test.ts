import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test, { type TestContext } from 'node:test';
import { EXPLICIT_SOURCE } from './admission.ts';
import { rejudgeAdmissions } from './admission-rerun.ts';
import { openJournal } from './journal.ts';
import { demoFriend, demoTutor } from './practice.ts';
import { readerLedger } from './reader-ledger.ts';
import { addJudgment, appendEvent, events, judgments, upsertTarget } from './record.ts';
import { newSession } from './session.ts';
import type { TurnContext, TutorResult } from './tutor.ts';

function fixture(t: TestContext, respond?: (ctx: TurnContext) => TutorResult | undefined | Promise<TutorResult | undefined>) {
  const directory = mkdtempSync(join(tmpdir(), 'journal-retired-practice-'));
  const path = join(directory, 'fixture.sqlite');
  const backend = {
    mode: 'demo' as const,
    friend: async (ctx: TurnContext) => demoFriend(ctx),
    tutor: async (ctx: TurnContext) => await respond?.(ctx) ?? demoTutor(ctx),
  };
  const journal = openJournal(path, backend);
  const db = new DatabaseSync(path);
  t.after(() => {
    journal.close();
    db.close();
    rmSync(directory, { recursive: true, force: true });
  });
  async function settle() {
    for (let i = 0; i < 150 && journal.busy(); i++) await new Promise(resolve => setTimeout(resolve, 20));
    assert.equal(journal.busy(), false);
  }
  async function start(mode: 'Daily mix' | 'Past mistakes' = 'Daily mix') {
    await journal.act({ id: randomUUID(), type: 'practice', mode });
    await settle();
    return journal.get().practice.card;
  }
  async function rejudge(admit: string[] = []) {
    return rejudgeAdmissions(path, { apply: true, backend: {
      ...backend, tutor: async ({ admission }) => ({ admission: { decisions: admission!.forms.map(({ form }) => ({
        form, admit: admit.includes(form), reason: admit.includes(form) ? 'Useful for speaking.' : 'Recognition is enough.',
      })) } }),
    } });
  }
  function earlierGrant(form: string) {
    const id = randomUUID();
    const at = new Date().toISOString();
    appendEvent(db, { id, at, kind: 'addWord', surface: 'home', text: form });
    upsertTarget(db, { form, origin: 'saved', at });
    addJudgment(db, { id: randomUUID(), eventId: id, at, source: EXPLICIT_SOURCE,
      body: { explicit: true, decisions: [{ form, admit: true, reason: 'Saved for practice.' }] } });
  }
  return { journal, db, path, start, rejudge, settle, earlierGrant };
}

test('a rejudged lesson and miss stay in history, leave practice, and return when readmitted', async t => {
  const form = '散场';
  const { journal, db, path, start, rejudge, settle } = fixture(t);
  await journal.act({ id: randomUUID(), type: 'addWord', text: form });
  await settle();
  const lesson = await start();
  assert.ok(lesson?.kind === 'lesson' && lesson.prompt === form);
  await journal.act({ id: randomUUID(), type: 'next', cardId: lesson.id });
  await start('Past mistakes');
  const recall = await start();
  assert.ok(recall?.kind === 'recall' && recall.purpose === 'settle');
  const miss = randomUUID();
  const revealed = await journal.act({ id: miss, type: 'reveal', cardId: recall.id });
  assert.deepEqual(revealed.practice.skipItems, [{ form, attemptId: miss }], 'the miss opened a retry');
  assert.equal(revealed.attempts.at(-1)?.card.answer, form);
  await settle();
  const priorEvents = events(db);
  const priorJudgments = judgments(db);
  assert.ok(priorEvents.some(e => e.kind === 'lesson' && e.targets.includes(form)));
  assert.ok(priorEvents.some(e => e.id === miss && e.context.correct === false));
  assert.ok(priorJudgments.some(j => j.eventId === miss));
  const due = new Date(Date.now() + 2 * 86400_000);
  const before = journal.priority(due).find(row => row.target.form === form);
  assert.ok(before?.stage === 'scheduled');
  assert.equal(before.life?.recalls, 1);
  // Both the recently taught word and its never-admitted component qualify for read checks.
  const ledger = readerLedger(path);
  for (const word of ['场', form]) {
    for (const documentId of ['one', 'two']) {
      ledger.record({ documentId, blockId: 'line', endBlockId: 'line', sourceEnd: word.length,
        startedAt: new Date().toISOString(), input: { kind: 'selection', text: word, start: 0, end: word.length },
        result: { route: 'contextual', start: 0, end: word.length, answer: { span: word, gloss: 'fixture gloss', pinyin: '' }, evidence: {} } });
    }
  }
  assert.deepEqual((await rejudge()).removed.map(r => r.form), [form]);
  assert.deepEqual(events(db), priorEvents);
  assert.deepEqual(judgments(db).slice(0, priorJudgments.length), priorJudgments);
  assert.ok(!journal.priority(due).some(row => row.target.form === form));
  db.prepare("UPDATE journal SET body=json_set(body, '$.practice.session.spent', 600), revision=revision+1 WHERE id=1").run();
  const ended = await journal.act({ id: randomUUID(), type: 'next', cardId: recall.id });
  assert.ok(ended.practice.session?.ended, 'the original miss and its word lapse owe no more practice');
  await settle();
  assert.equal(journal.get().practice.canReviewMisses, false);
  assert.equal(await start('Past mistakes'), null);
  const read = await start();
  assert.ok(read?.kind === 'read');
  assert.equal(read.readCheck?.form, '场');
  await journal.act({ id: randomUUID(), type: 'reveal', cardId: read.id });
  await journal.act({ id: randomUUID(), type: 'answer', cardId: read.id, answer: 'Knew it' });
  await journal.act({ id: randomUUID(), type: 'next', cardId: read.id });
  await settle();
  assert.equal(journal.get().practice.card, null, 'the retired word supplies neither read check nor reminder');
  assert.equal(journal.get().attempts.filter(a => a.card.answer === form).length, 1);
  assert.deepEqual((await rejudge([form])).gained.map(r => r.form), [form]);
  assert.deepEqual(journal.priority(due).find(row => row.target.form === form)?.life, before.life);
  assert.ok(journal.get().practice.canReviewMisses);
  assert.equal((await start('Past mistakes'))?.prompt, recall.prompt, 'the original missed exercise returns');
});

for (const source of ['lesson', 'refresh', 'callback'] as const) {
  test(`losing admission cancels a pending ${source} recall at the session boundary`, async t => {
    const { journal, db, rejudge, earlierGrant } = fixture(t);
    const form = '修复';
    earlierGrant(form);
    const opener = { id: 'opener', kind: source === 'callback' ? 'open' : source, targets: source === 'callback' ? [] : [form],
      prompt: 'Earlier practice', answer: source === 'callback' ? '我来帮忙。' : form, choices: [], source: '', explanation: '' };
    const followUp = { id: 'reserved', kind: 'recall', prompt: 'Restore a disk.', answer: form, choices: [],
      targets: [form], followUpTo: opener.id, source: '', explanation: '' };
    const other = { id: 'other', kind: 'recall', prompt: 'A disk.', answer: '磁盘', choices: [], source: '', explanation: '' };
    const session = { ...newSession(new Date(), 1), shownAt: new Date(Date.now() - 2000).toISOString() };
    const cards = [source === 'lesson' ? opener : { ...opener, followUp }, other];
    db.prepare("UPDATE journal SET body=json_set(body, '$.practice', json(?)), revision=revision+1 WHERE id=1").run(JSON.stringify({
      started: true, mode: 'Daily mix', cards, index: 1, result: null, session,
    }));
    assert.deepEqual((await rejudge()).removed.map(r => r.form), [form]);
    await journal.act({ id: randomUUID(), type: 'answer', cardId: other.id, answer: other.answer });
    const end = await journal.act({ id: randomUUID(), type: 'next', cardId: other.id });
    assert.equal(end.practice.card, null);
    assert.equal(end.practice.session?.ended, true, 'the retired obligation cannot extend the session');
    assert.equal(end.practice.session?.finished, 2);
    assert.deepEqual(end.attempts.map(a => a.card.id), [other.id], 'dropping the obligation records no miss');
  });
}

test('retirement excludes catalogue cards even when the starter asks for an English gloss', async t => {
  const { start, rejudge, earlierGrant, settle } = fixture(t);
  for (const form of ['修复', '透透气']) earlierGrant(form);
  await settle();
  await rejudge();
  const card = await start();
  assert.equal(card?.id, 'san-chang', 'first eligible starter follows the two retired entries');
});

test('a queued recall and a new feedback callback cannot serve the retired form', async t => {
  const form = '透透气';
  const { journal, db, settle, start, rejudge, earlierGrant } = fixture(t, ctx => {
    if (ctx.trigger === 'ask') return { reply: 'Queued.', action: { kind: 'practice', title: 'After class', detail: 'After class.',
      exercise: ctx.message === 'Queue recall'
        ? { kind: 'recall', prompt: 'Get some fresh air.', choices: [], accepted: [], answer: ' ' + form + ' ', explanation: 'Take a short break.' }
        : { kind: 'open', format: 'express', prompt: 'What would you like to do after class?', choices: [], accepted: [],
          answer: '我想去散步。', explanation: 'Tell your friend your plans.' },
    } };
    if (ctx.trigger === 'answer') return { reply: 'You can say 我想出去透透气。', landed: true, callback: {
      form, reason: 'Practice getting fresh air.', recall: { prompt: '我想出去____。 (get some fresh air)', accepted: [], explanation: 'Take a break.' },
    } };
    if (ctx.trigger === 'practice') return { reply: '', action: null };
  });
  earlierGrant(form);
  for (const message of ['Queue recall', 'Queue conversation'])
    await journal.act({ id: randomUUID(), type: 'tutor', message, surface: 'home', source: '' });
  await settle();
  await rejudge();
  const open = await start();
  assert.ok(open?.kind === 'open', 'the unattempted recall ahead of this card has been withdrawn');
  await journal.act({ id: randomUUID(), type: 'answer', cardId: open.id, answer: '我想出去吸口空气。' });
  await journal.act({ id: randomUUID(), type: 'next', cardId: open.id });
  await settle();
  assert.equal(journal.get().practice.card, null, 'no recall is owed for the retired callback');
  assert.deepEqual(events(db).filter(e => e.kind === 'callback'), []);
});

test('resuming a session withdraws its unattempted current card without spending a slot', async t => {
  const { start, journal, rejudge, earlierGrant } = fixture(t);
  const original = await start();
  assert.equal(original?.id, 'restore-data');
  earlierGrant('修复');
  await rejudge();
  const resumed = await start();
  assert.equal(resumed?.id, 'step-out', 'resume serves the next prepared card');
  assert.equal(journal.get().practice.session?.finished, 0);
  assert.deepEqual(journal.get().attempts, []);
});

for (const fails of [false, true]) {
  test(`rejudging during lesson preparation discards its ${fails ? 'failure' : 'result'} without using a slot`, { timeout: 5000 }, async t => {
    let signalStarted!: () => void;
    let finish!: () => void;
    const started = new Promise<void>(resolve => { signalStarted = resolve; });
    const gate = new Promise<void>(resolve => { finish = resolve; });
    let material = 0;
    const { journal, db, rejudge, settle, earlierGrant } = fixture(t, async ctx => {
      if (ctx.trigger === 'teach') {
        signalStarted();
        await gate;
        if (fails) throw new Error('Fixture lesson generation failed');
      }
      if (ctx.trigger === 'ask' || ctx.trigger === 'practice') {
        const cue = ctx.trigger === 'ask' ? 'A disk.' : 'A disk (practice ' + ++material + ').';
        return { reply: 'Queued.', action: { kind: 'practice', title: 'Storage', detail: 'Storage vocabulary.',
          exercise: { kind: 'recall', prompt: cue, choices: [], accepted: [], answer: '磁盘', explanation: 'A disk.' },
        } };
      }
    });
    earlierGrant('散场');
    await journal.act({ id: randomUUID(), type: 'tutor', message: 'Queue a recall', surface: 'home', source: '' });
    await settle();
    const opened = await journal.act({ id: randomUUID(), type: 'practice', mode: 'Daily mix' });
    assert.equal(opened.practice.card?.prompt, 'A disk.');
    await started;
    try {
      assert.deepEqual((await rejudge()).removed.map(r => r.form), ['散场']);
    } finally {
      finish();
    }
    await settle();
    const row = db.prepare("SELECT body -> '$.practice' AS practice FROM journal WHERE id=1").get()!;
    const { cards, session }: { cards: { answer: string }[]; session: { attempts: number; errors?: unknown[]; skipped: string[] } } =
      JSON.parse(String(row.practice));
    assert.deepEqual(cards.map(c => c.answer), ['磁盘', '磁盘', '磁盘']);
    assert.deepEqual(session.errors ?? [], []);
    assert.deepEqual(session.skipped, []);
    assert.equal(session.attempts, 2, 'only the two material cards used a generation slot');
  });
}

test('withdrawing a spacer preserves the gap and prepared recall for a still-admitted component', async t => {
  const { journal, db, earlierGrant, rejudge, settle } = fixture(t);
  const form = '大酱';
  const dish = '大酱焖蚝';
  earlierGrant(form);
  earlierGrant(dish);
  await rejudge([form]);
  const card = (id: string, answer: string) => ({
    id, kind: 'recall', targets: [answer], answer, prompt: id, choices: [], source: 'fixture', explanation: answer,
  });
  const lesson = { ...card('lesson', form), kind: 'lesson', purpose: 'teach' };
  const recall = { ...card('prepared recall', form), purpose: 'settle', stage: 'first' };
  const cards = [lesson, card('retired spacer', dish), card('first spacer', '酱油'), recall, card('second spacer', '醋')];
  const session = { ...newSession(new Date()), stopped: 'exhausted' };
  db.prepare("UPDATE journal SET body=json_set(body, '$.practice', json(?)), revision=revision+1 WHERE id=1").run(
    JSON.stringify({ started: true, mode: 'Daily mix', cards, index: 1, result: null, session }));
  for (const [id, answer] of [['first spacer', '酱油'], ['second spacer', '醋']]) {
    assert.equal(journal.get().practice.card?.id, id);
    await journal.act({ id: randomUUID(), type: 'answer', cardId: id, answer });
    await journal.act({ id: randomUUID(), type: 'next', cardId: id });
  }
  assert.equal(journal.get().practice.card?.id, recall.id);
  await settle();
});
