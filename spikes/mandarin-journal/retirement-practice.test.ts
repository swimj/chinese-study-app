import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test, { type TestContext } from 'node:test';
import { EXPLICIT_SOURCE } from './admission.ts';
import { rejudgeAdmissions } from './admission-rerun.ts';
import { openJournal, removablePracticeForms } from './journal.ts';
import { catalogue, demoFriend, demoTutor, practiceHistoryByForm } from './practice.ts';
import { readerLedger } from './reader-ledger.ts';
import { addJudgment, appendEvent, events, judgments, upsertTarget } from './record.ts';
import { seedCatalogue } from './test/queued.ts';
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
  await journal.curate();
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
  const ended = await journal.act({ id: randomUUID(), type: 'wrapPractice', sessionId: revealed.practice.session!.id });
  assert.ok(ended.practice.session?.ended, 'the original miss and its word lapse owe no more practice');
  await settle();
  assert.equal(journal.get().practice.canReviewMisses, false);
  assert.equal(await start('Past mistakes'), null);
  await journal.curate();
  const read = await start();
  assert.ok(read?.kind === 'read');
  assert.equal(read.readCheck?.form, '场');
  await journal.act({ id: randomUUID(), type: 'reveal', cardId: read.id });
  await journal.act({ id: randomUUID(), type: 'answer', cardId: read.id, answer: 'Knew it' });
  await journal.act({ id: randomUUID(), type: 'next', cardId: read.id });
  await settle();
  assert.equal(journal.get().practice.card, null, 'the retired word supplies neither read check nor reminder');
  assert.equal(journal.get().attempts.filter(a => a.card.answer === form).length, 1);
  const previous = journal.getPractice()!.revision;
  assert.deepEqual((await rejudge([form])).gained.map(r => r.form), [form]);
  assert.equal(journal.getPractice(previous)?.practice.canReviewMisses, true);
  assert.deepEqual(journal.priority(due).find(row => row.target.form === form)?.life, before.life);
  assert.ok(journal.get().practice.canReviewMisses);
  assert.equal((await start('Past mistakes'))?.prompt, recall.prompt, 'the original missed exercise returns');
  const removedAgain = await journal.act({ id: randomUUID(), type: 'withdrawAdmission', cardId: journal.get().practice.card!.id, form });
  await settle();
  const prior = journal.getPractice()!.revision;
  assert.equal(removedAgain.practice.canReviewMisses, false);
  await journal.act({ id: randomUUID(), type: 'addWord', text: form });
  await settle();
  const readmitted = journal.getPractice(prior);
  assert.equal(readmitted?.practice.canReviewMisses, true);
  assert.equal(readmitted?.practice.undoRemoval, null);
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
    const session = newSession(new Date());
    const cards = [source === 'lesson' ? opener : { ...opener, followUp }, other];
    db.prepare("UPDATE practice_state SET practice=?, revision=revision+1 WHERE id=1").run(JSON.stringify({
      started: true, mode: 'Daily mix', cards, index: 1, result: null, session,
    }));
    assert.deepEqual((await rejudge()).removed.map(r => r.form), [form]);
    await journal.act({ id: randomUUID(), type: 'answer', cardId: other.id, answer: other.answer });
    const end = await journal.act({ id: randomUUID(), type: 'wrapPractice', sessionId: session.id });
    assert.equal(end.practice.card, null);
    assert.equal(end.practice.session?.ended, true, 'the retired obligation cannot extend the session');
    assert.equal(end.practice.session?.finished, 2);
    assert.deepEqual(end.attempts.map(a => a.card.id), [other.id], 'dropping the obligation records no miss');
  });
}

test('removal uses the expressions being studied, including the members of a comparison or correction lesson', () => {
  assert.deepEqual(removablePracticeForms(catalogue[0]), ['修理', '修复'], 'both forms in displayed order');
  assert.deepEqual(removablePracticeForms({ ...catalogue[1], expression: undefined }), ['透透气'], 'old gloss choice');
  assert.deepEqual(removablePracticeForms(catalogue[2]), ['散场'], 'Chinese caption choices are examples');
  assert.deepEqual(removablePracticeForms(catalogue[3]), [], 'open writing has a sample reply');
  const recall = { ...catalogue[0], kind: 'recall' as const, choices: [], answer: ' 修复 ', accepted: ['恢复'] };
  assert.deepEqual(removablePracticeForms(recall), ['修复'], 'a synonym accepted in this cue is still its own target');
  assert.deepEqual(removablePracticeForms({ ...recall, targets: ['修复', '修理'] }), ['修复', '修理']);
  const correction = { form: '把…看得太绝对', relatedForms: ['看待'], eventId: 'e', line: '', flawedForm: '', note: '' };
  assert.deepEqual(removablePracticeForms({ ...recall, kind: 'lesson', correction }), [correction.form, '看待']);
});

test('retiring a competitor drops a queued choice, its retry and missed replay, while its partner can practise alone', async t => {
  const { db, journal, start, settle, earlierGrant, rejudge } = fixture(t);
  seedCatalogue(db);
  const choice = await start();
  assert.equal(choice?.id, 'restore-data');
  await journal.act({ id: randomUUID(), type: 'reveal', cardId: choice!.id });
  await settle();
  assert.ok(journal.get().practice.canReviewMisses);
  const history = practiceHistoryByForm(events(db));
  assert.equal(history.get('修理')?.length, 1, 'the choice is part of both expressions’ history');
  const legacy = events(db).filter(e => e.kind === 'answer').map(e => ({ ...e, context: { ...e.context, choices: undefined } }));
  assert.equal(practiceHistoryByForm(legacy).get('修理')?.length, 1, 'older starter answers kept the known card identity');
  earlierGrant('修理');
  await rejudge();
  const next = await journal.act({ id: randomUUID(), type: 'next', cardId: choice!.id });
  assert.equal(next.practice.card?.id, 'step-out');
  assert.deepEqual(next.practice.skipItems, [], 'the contrast retry no longer opens work');
  assert.equal(await start('Past mistakes'), null);
  const recall = { ...choice, kind: 'recall', id: 'independent', targets: ['修复'], answer: '修复', choices: [] };
  db.prepare("UPDATE practice_state SET pending=?, revision=revision+1 WHERE id=1")
    .run(JSON.stringify([catalogue[0], recall]));
  assert.equal((await start())?.id, recall.id);
  assert.equal(journal.get().attempts.length, 1, 'only the original reveal was recorded');
});

for (const timing of ['before feedback', 'after feedback'] as const) {
  test(`retiring the competing answer ${timing} leaves the ordinary recall eligible and drops the tailored contrast`, async t => {
    const target = '修复';
    const competitor = '修理';
    const cue = 'Restore the damaged data.';
    const contrast = '小张帮我____了文件。';
    const { db, journal, earlierGrant, rejudge, settle, start } = fixture(t, ctx => {
      if (ctx.trigger === 'followUp') return { exercise: {
          prompt: contrast, hint: 'restored', translation: 'Xiao Zhang restored the file for me.', accepted: [], explanation: '修复 restores the file.',
        } };
      if (ctx.trigger === 'miss') return {
        reply: '修复 can restore damaged data.',
        retry: { choice: 'contrast', reason: 'Distinguish restoration from fixing a machine.' },
        followUp: { kind: 'recall', form: target, reason: 'Words for restoring files.' },
      };
      if (ctx.trigger === 'wordVariant' || ctx.trigger === 'practice') return { action: null };
    });
    const original = { id: 'original', kind: 'recall', prompt: cue, answer: target, targets: [target],
      choices: [], source: '', explanation: 'Restoring data.' };
    const open = { id: 'open', kind: 'open', prompt: 'Tell a friend what you do for work.', answer: competitor,
      choices: [], source: '', explanation: '' };
    db.prepare("UPDATE practice_state SET pending=?, revision=revision+1 WHERE id=1")
      .run(JSON.stringify([original, open]));
    assert.equal((await start())?.id, original.id);
    earlierGrant(competitor);
    if (timing === 'before feedback') await rejudge();
    await journal.act({ type: 'answer', id: 'miss', cardId: original.id, answer: competitor });
    await settle();
    const callbacks = events(db).filter(e => e.kind === 'callback' && e.ref === 'miss');
    if (timing === 'before feedback') {
      assert.deepEqual(callbacks, [], 'a new contrast cannot replace the ordinary retry');
      assert.ok(judgments(db).some(j => j.eventId === 'miss' && (j.body as { effectiveChoice?: string }).effectiveChoice === 'keep'));
    } else {
      assert.equal(callbacks[0]?.context.prompt, contrast);
      await rejudge();
      // Reading an attempt, including a bookmarked page's full shell, must not reconcile practice.
      const stored = () => db.prepare('SELECT practice, revision FROM practice_state').get();
      const beforePaging = stored();
      assert.equal(journal.getForAttempt().practice.latestFeedbackId, 'miss');
      assert.equal(journal.getAttempt('miss')?.attempt.card.prompt, cue);
      assert.deepEqual(stored(), beforePaging);
      journal.get(); // Present the retired set to the saved session.
      assert.notDeepEqual(stored(), beforePaging);
      const row = db.prepare("SELECT practice FROM practice_state").get()!;
      const p: { cards: { prompt: string; followUp?: { prompt: string } }[]; wordLapses: { variants: { prompt: string }[] }[] } =
        JSON.parse(String(row.practice));
      assert.ok(!p.cards.some(card => card.prompt === contrast || card.followUp?.prompt === contrast));
      assert.ok(!p.wordLapses.some(lapse => lapse.variants.some(v => v.prompt === contrast)));
    }
    const next = await journal.act({ type: 'next', id: 'next', cardId: original.id });
    assert.equal(next.practice.card?.id, open.id, 'open writing survives even with the retired word as its sample reply');
    assert.equal((await start('Past mistakes'))?.prompt, cue, 'the original recall remains available');
  });
}

test('retiring a related form releases a correction group after its lesson and before its prepared recall', async t => {
  const { db, journal, earlierGrant, rejudge } = fixture(t);
  const at = new Date().toISOString();
  const primary = '把…看得太绝对';
  const member = '看待';
  const correction = { form: primary, relatedForms: [member], eventId: 'original', line: '看待得那么绝对',
    flawedForm: '看待得那么绝对', note: '' };
  const recall = { id: 'group-recall', prompt: 'A nuanced view.', answer: '把这件事看得太绝对', accepted: [], explanation: '' };
  appendEvent(db, { id: 'lesson', kind: 'lesson', at, surface: 'practice', ref: 'lesson-card', text: '',
    targets: [primary], context: { correction, recall } });
  for (const id of ['one', 'two'])
    appendEvent(db, { id, kind: 'answer', at, surface: 'practice', ref: id, text: '', context: { kind: 'open' } });
  const group = { ...recall, correction, kind: 'recall', targets: [primary], followUpTo: 'lesson-card', choices: [], source: '' };
  const solo = { ...recall, id: 'solo', kind: 'recall', targets: [primary], choices: [], source: '' };
  const session = { ...newSession(new Date()), stopped: 'exhausted' };
  db.prepare("UPDATE practice_state SET practice=?, revision=revision+1 WHERE id=1")
    .run(JSON.stringify({ started: true, mode: 'Daily mix', cards: [group, solo], index: 0, result: null, session }));
  assert.equal(journal.get().practice.card?.id, group.id);
  earlierGrant(member);
  await rejudge();
  assert.equal(journal.get().practice.card?.id, solo.id,
    'the queued group recall and its ledger reservation are both gone, and the partner is eligible');
  assert.deepEqual(practiceHistoryByForm(events(db)).get(member)?.map(e => e.id), ['lesson']);
});

test('retirement excludes catalogue cards even when the starter asks for an English gloss', async t => {
  const { db, start, rejudge, earlierGrant, settle } = fixture(t);
  seedCatalogue(db);
  for (const form of ['修复', '透透气']) earlierGrant(form);
  await settle();
  await rejudge();
  const card = await start();
  assert.equal(card?.id, 'san-chang', 'first eligible starter follows the two retired entries');
});

test('removing one starter choice skips it without grading and Undo expires after the next card', async t => {
  const { journal, db, start } = fixture(t);
  seedCatalogue(db);
  const card = await start();
  assert.equal(card?.id, 'restore-data');
  assert.deepEqual(journal.get().practice.removalForms, ['修理', '修复']);
  const remove = { id: randomUUID(), type: 'withdrawAdmission' as const, cardId: card.id, form: '修理' };
  await assert.rejects(journal.act({ ...remove, form: '理' }), /current card/);
  await assert.rejects(journal.act({ ...remove, form: undefined }), /current card/);
  const next = await journal.act(remove);
  assert.equal(next.practice.card?.id, 'step-out');
  assert.equal(next.practice.session?.finished, 0);
  assert.deepEqual(next.attempts, []);
  const undo = { withdrawalId: remove.id, form: '修理' };
  assert.deepEqual((await journal.act(remove)).practice.undoRemoval, undo, 'receipt replay keeps a single removal');
  const [withdrawn] = events(db);
  assert.equal(withdrawn.kind, 'admissionWithdrawn');
  assert.equal(withdrawn.context.cardId, card.id);
  assert.equal(withdrawn.context.attemptId, null);
  assert.deepEqual(withdrawn.targets, ['修理']);
  assert.ok(withdrawn.at);
  const result = await journal.act({ id: randomUUID(), type: 'answer', cardId: 'step-out', answer: 'Step out for some air.' });
  assert.deepEqual(result.practice.undoRemoval, undo, 'answering is still on the next card');
  const later = await journal.act({ id: randomUUID(), type: 'next', cardId: 'step-out' });
  assert.equal(later.practice.undoRemoval, null);
  await assert.rejects(journal.act({ id: randomUUID(), type: 'undoAdmissionWithdrawal', withdrawalId: remove.id }), /no longer/);
  await start('Past mistakes');
  assert.notEqual((await start())?.id, card.id, 'a fresh deck omits the comparison including its removed choice');
});

test('removal from feedback cancels the lapse and Undo restores the original lesson and miss', async t => {
  const { journal, db, start, settle, rejudge } = fixture(t);
  const form = '散场';
  await journal.act({ id: randomUUID(), type: 'addWord', text: form });
  await settle();
  await journal.curate();
  const lesson = await start();
  assert.ok(lesson?.kind === 'lesson' && lesson.prompt === form);
  await journal.act({ id: randomUUID(), type: 'next', cardId: lesson.id });
  await start('Past mistakes');
  const recall = await start();
  assert.ok(recall?.kind === 'recall');
  assert.deepEqual(journal.get().practice.removalForms, [null], 'the control withholds the recall answer');
  const attemptId = randomUUID();
  await journal.act({ id: attemptId, type: 'reveal', cardId: recall.id });
  await settle();
  const due = new Date(Date.now() + 2 * 86400_000);
  const history = journal.priority(due).find(row => row.target.form === form)?.life;
  assert.equal(history?.recalls, 1);
  const priorEvents = events(db);
  const priorJudgments = judgments(db);
  const remove = { id: randomUUID(), type: 'withdrawAdmission' as const, cardId: recall.id, form };
  const next = await journal.act(remove);
  assert.notEqual(next.practice.card?.id, recall.id);
  assert.equal(next.practice.result, null);
  assert.deepEqual(next.practice.skipItems, []);
  assert.equal(next.practice.canReviewMisses, false);
  assert.equal(next.attempts.length, 1);
  assert.equal(events(db).at(-1)?.context.attemptId, attemptId);
  const stored = db.prepare("SELECT practice -> '$.wordLapses' AS lapses FROM practice_state WHERE id=1").get();
  assert.deepEqual(JSON.parse(String(stored?.lapses)), []);
  await settle();
  assert.deepEqual((await rejudge([form])).gained, []);
  assert.ok(!journal.priority(due).some(row => row.target.form === form));
  assert.deepEqual(events(db).slice(0, priorEvents.length), priorEvents);
  assert.deepEqual(judgments(db).slice(0, priorJudgments.length), priorJudgments);
  const undo = { id: randomUUID(), type: 'undoAdmissionWithdrawal' as const, withdrawalId: remove.id };
  const restored = await journal.act(undo);
  assert.equal(restored.practice.undoRemoval, null);
  assert.equal(restored.practice.canReviewMisses, true);
  assert.deepEqual(journal.priority(due).find(row => row.target.form === form)?.life, history);
  await journal.act(undo);
  const undos = events(db).filter(event => event.kind === 'admissionWithdrawalUndone');
  assert.equal(undos.length, 1);
  assert.equal(undos[0].ref, remove.id);
  assert.deepEqual(undos[0].targets, [form]);
  assert.equal((await start('Past mistakes'))?.prompt, recall.prompt, 'the original miss can be practised again');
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
    if (ctx.trigger === 'followUp') return { exercise: { prompt: '我想出去____。', hint: 'get some fresh air', translation: 'I want to go out for some fresh air.', accepted: [], explanation: 'Take a break.' } };
    if (ctx.trigger === 'answer') return { reply: 'You can say 我想出去透透气。', landed: true, followUp: { kind: 'recall', form, reason: 'Practice getting fresh air.' } };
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
  const { db, start, journal, rejudge, earlierGrant } = fixture(t);
  seedCatalogue(db);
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
    let paired = 0;
    const { journal, db, rejudge, settle, earlierGrant } = fixture(t, async ctx => {
      if (ctx.trigger === 'teach') {
        signalStarted();
        await gate;
        if (fails) throw new Error('Fixture lesson generation failed');
      }
      if (ctx.trigger === 'practice' && ctx.practiceWord?.title === '散场') {
        paired++;
        return { action: { kind: 'practice', title: 'Leaving the theater', detail: 'The show has ended.',
          exercise: { kind: 'recall', prompt: '电影____以后，大家都走了。', hint: 'let out', translation: 'Everyone left after the film ended.', choices: [], accepted: [], answer: '散场',
            explanation: '散场 means that the audience is leaving.' },
        } };
      }
      if (ctx.trigger === 'ask') {
        return { reply: 'Queued.', action: { kind: 'practice', title: 'Storage', detail: 'Storage vocabulary.',
          exercise: { kind: 'recall', prompt: 'A disk.', choices: [], accepted: [], answer: '磁盘', explanation: 'A disk.' },
        } };
      }
    });
    await settle();
    earlierGrant('散场');
    await journal.act({ id: randomUUID(), type: 'tutor', message: 'Queue a recall', surface: 'home', source: '' });
    await journal.act({ id: randomUUID(), type: 'chat', message: '数据损坏了，我要修复。', source: '' });
    await settle();
    const preparing = journal.curate();
    try {
      await started;
      const opened = await journal.act({ id: randomUUID(), type: 'practice', mode: 'Daily mix' });
      assert.equal(opened.practice.card?.prompt, 'A disk.', 'the explicit request is served during generation');
      assert.deepEqual((await rejudge()).removed.map(r => r.form), ['散场']);
    } finally {
      finish();
    }
    await preparing;
    await settle();
    assert.equal(paired, fails ? 0 : 1, 'a successful lesson also prepared its recall');
    const lesson = db.prepare("SELECT status, card FROM curation_preparations WHERE plan ->> '$.forms[0]'='散场'").get()!;
    assert.equal(lesson.status, 'invalidated');
    assert.equal(lesson.card, null);
    const ready = db.prepare(`SELECT card ->> '$.kind' AS kind, card ->> '$.everydayQuestion' AS everyday
      FROM curation_preparations WHERE status='ready' ORDER BY everyday`).all();
    assert.deepEqual(ready.map(r => [r.kind, !!r.everyday]), [['open', false], ['open', true]],
      'the writing task and everyday question remain available');
    const row = db.prepare("SELECT practice FROM practice_state WHERE id=1").get()!;
    const { cards, session }: { cards: { answer: string }[]; session: { attempts: number; errors?: unknown[]; skipped: string[] } } =
      JSON.parse(String(row.practice));
    assert.deepEqual(cards.map(c => c.answer), ['磁盘'], 'unseen material stays in the prepared pool');
    assert.deepEqual(session.errors ?? [], []);
    assert.deepEqual(session.skipped, []);
    assert.equal(session.attempts, 0, 'speculative preparation uses no session generation slots');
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
  db.prepare("UPDATE practice_state SET practice=?, revision=revision+1 WHERE id=1").run(
    JSON.stringify({ started: true, mode: 'Daily mix', cards, index: 1, result: null, session }));
  for (const [id, answer] of [['first spacer', '酱油'], ['second spacer', '醋']]) {
    assert.equal(journal.get().practice.card?.id, id);
    await journal.act({ id: randomUUID(), type: 'answer', cardId: id, answer });
    await journal.act({ id: randomUUID(), type: 'next', cardId: id });
  }
  assert.equal(journal.get().practice.card?.id, recall.id);
  await settle();
});
