import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test, { type TestContext } from 'node:test';
import { activeWithdrawals, isAdmission, type AdmissionBody } from './admission.ts';
import { admittedOf, openJournal } from './journal.ts';
import { demoFriend, demoTutor } from './practice.ts';
import { eventById, events, judgments, targetByForm, targets, upsertTarget } from './record.ts';
import { signalsFrom } from './priority.ts';
import { RECALL_GAP } from './session.ts';
import type { TurnContext } from './tutor.ts';

type Journal = ReturnType<typeof openJournal>;
type Capture = Parameters<Journal['act']>[0] & { type: 'externalLearningMoment' };
type Backend = NonNullable<Parameters<typeof openJournal>[1]>;

const demo: Backend = {
  mode: 'demo',
  tutor: async ctx => demoTutor(ctx),
  friend: async ctx => demoFriend(ctx),
};

const word = '散场';
const wordAsk = 'What does 散场 mean in 散场以后?';
const wordSave = 'Please save 散场 as a word to practice when I talk about films.';
const production = '昨天再下雨了。';
const material = 'I know all the words but lose track of which branch of a conditional applies.';
const plainNote = 'Please remember that I like handwritten notes.';

function capture(learnerQuote: string, extra: Partial<Capture> = {}): Capture {
  return {
    type: 'externalLearningMoment',
    id: randomUUID(),
    title: 'A moment from tutoring',
    forms: [],
    learnerQuote,
    difficulty: 'A point the learner wanted to revisit.',
    explicitSave: false,
    ...extra,
  };
}

function fixture(t: TestContext, tutor: Backend['tutor'] = demo.tutor) {
  const dir = mkdtempSync(join(tmpdir(), 'journal-external-triage-'));
  const path = join(dir, 'journal.db');
  const backend = { ...demo, tutor };
  let journal = openJournal(path, backend);
  const db = new DatabaseSync(path);
  t.after(() => {
    journal.close();
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });
  return {
    get journal() { return journal; },
    db,
    reopen() {
      journal.close();
      journal = openJournal(path, backend);
    },
  };
}

async function settle(journal: Journal) {
  for (let attempt = 0; attempt < 150 && journal.busy(); attempt++) {
    await new Promise(resolve => setTimeout(resolve, 20));
  }
  assert.equal(journal.busy(), false, 'journal workers finished');
}

function outcome(journal: Journal, noteId: string) {
  const note = journal.reconcileAndGet().saved.find(piece => piece.id === noteId);
  assert.equal(note?.kind, 'Note');
  return note.triage;
}

function wordOutcome(journal: Journal, db: DatabaseSync, noteId: string, intent: 'ask' | 'save') {
  const result = outcome(journal, noteId);
  assert.equal(result?.status, 'done');
  assert.equal(result.words.length, 1);
  const [link] = result.words;
  assert.equal(link.form, word);
  const intake = journal.reconcileAndGet().wordIntakes.find(item => item.id === link.intakeId);
  assert.equal(intake?.externalNoteId, noteId);
  assert.equal(eventById(db, noteId)?.context.explicitSave, intent === 'save');
  assert.equal(intake.intent, intent);
  assert.equal(intake.status, 'ready');
  const event = eventById(db, link.intakeId);
  assert.equal(event?.kind, 'addWord');
  assert.equal(event.ref, noteId);
  assert.equal(event.text, word);
  const decisions = judgments(db).filter(record => record.eventId === link.intakeId && isAdmission(record.source));
  assert.equal(decisions.length, 1);
  const body = decisions[0].body as AdmissionBody;
  assert.equal(body.explicit, intent === 'save');
  assert.equal(body.request?.sent, eventById(db, noteId)?.text);
  assert.equal(body.decisions.find(decision => decision.form === word)?.admit, true);
  return intake;
}

test('admission can teach a new word from an ask and keep a deliberate literary save for recognition', async t => {
  const { journal, db } = fixture(t);
  const asked = capture(wordAsk, { forms: [word] });
  const curiosity = capture('Please save 屠龙之技 from this old story.', { forms: ['屠龙之技'], explicitSave: true });
  await journal.act(asked);
  await journal.act(curiosity);
  await settle(journal);
  wordOutcome(journal, db, asked.id, 'ask');
  assert.deepEqual(journal.priority().map(row => row.target.form), [word]);
  const quieter = journal.reconcileAndGet().wordIntakes.find(intake => intake.externalNoteId === curiosity.id)!;
  const judgment = judgments(db, 'admission').find(entry => entry.eventId === quieter.id)!.body as AdmissionBody;
  assert.equal(judgment.explicit, true);
  assert.equal(judgment.decisions[0].admit, false);
  await journal.curate();
  const opened = await journal.act({ type: 'practice', id: randomUUID(), mode: 'Daily mix' });
  assert.equal(opened.practice.card?.kind, 'lesson');
  assert.equal(opened.practice.card.prompt, word);
  assert.equal(opened.practice.card.externalNoteId, asked.id);
});

test('an external word question and a deliberate word save obey practice withdrawal', async t => {
  const { journal, db } = fixture(t);
  await journal.act({ type: 'addWord', id: randomUUID(), text: word });
  await settle(journal);
  assert.equal(admittedOf(db).has(word), true);

  await journal.curate();
  const started = await journal.act({ type: 'practice', id: randomUUID(), mode: 'Daily mix' });
  const lesson = started.practice.card;
  assert.equal(lesson?.kind, 'lesson');
  assert.equal(lesson.prompt, word);
  const remove = { type: 'withdrawAdmission' as const, id: randomUUID(), cardId: lesson.id, form: word };
  await journal.act(remove);
  assert.equal(admittedOf(db).has(word), false);

  const asked = capture(wordAsk, { forms: [word], tutorFeedback: 'It means the show let out.' });
  await journal.act(asked);
  await settle(journal);
  wordOutcome(journal, db, asked.id, 'ask');
  assert.equal(eventById(db, asked.id)?.context.tutorSaid, asked.tutorFeedback);
  assert.equal(activeWithdrawals(events(db)).get(word), remove.id);
  assert.equal(admittedOf(db).has(word), false);

  const saved = capture(wordSave, { forms: [word], explicitSave: true });
  await journal.act(saved);
  await settle(journal);
  wordOutcome(journal, db, saved.id, 'save');
  assert.equal(activeWithdrawals(events(db)).has(word), false);
  assert.equal(admittedOf(db).has(word), true);
  assert.deepEqual(events(db).filter(event => event.kind === 'admissionWithdrawalUndone').map(event => event.ref), [remove.id]);
});

test('an external word save finishing after a later withdrawal leaves the form withdrawn', { timeout: 12_000 }, async t => {
  let signalStarted!: () => void;
  let release!: () => void;
  const entered = new Promise<void>(resolve => { signalStarted = resolve; });
  const unlocked = new Promise<void>(resolve => { release = resolve; });
  const { journal, db } = fixture(t, async ctx => {
    if (ctx.trigger === 'externalTriage') {
      signalStarted();
      await unlocked;
    }
    return demoTutor(ctx);
  });
  await journal.act({ type: 'addWord', id: randomUUID(), text: word });
  await settle(journal);
  await journal.curate();
  const started = await journal.act({ type: 'practice', id: randomUUID(), mode: 'Daily mix' });
  const lesson = started.practice.card;
  assert.ok(lesson?.kind === 'lesson' && lesson.prompt === word);
  const saved = capture(wordSave, { forms: [word], explicitSave: true });
  const remove = { type: 'withdrawAdmission' as const, id: randomUUID(), cardId: lesson.id, form: word };
  try {
    await journal.act(saved);
    assert.equal(outcome(journal, saved.id)?.status, 'pending');
    await entered;
    await journal.act(remove);
  } finally {
    release();
  }
  await settle(journal);
  wordOutcome(journal, db, saved.id, 'save');
  assert.equal(activeWithdrawals(events(db)).get(word), remove.id);
  assert.equal(admittedOf(db).has(word), false);
});

test('an external correction teaches the exact wording and schedules fresh recall after two cards', async t => {
  const f = fixture(t);
  const moment = capture(production, { forms: ['再', '又'], tutorFeedback: 'For a repeat that already happened, use 又.' });
  await settle(f.journal); // Compare only once all evidence for this batch is present.
  // Unrelated Talk supplies enough open material to fill the correction recall gap.
  for (const message of ['窗台上搁着半杯茶。', '门口挂着一桶伞，上面写着“没带伞就拿一把”。'])
    await f.journal.act({ id: randomUUID(), type: 'chat', message, source: '' });
  await f.journal.act(moment);
  await settle(f.journal);
  const result = outcome(f.journal, moment.id);
  assert.equal(result?.status, 'done');
  assert.deepEqual(result.corrections, ['又']);
  assert.deepEqual(result.words, []);
  const review = judgments(f.db).find(j => j.eventId === moment.id)!;
  assert.equal(review.source, 'demo/external-triage-v3');
  const byId = new Map(events(f.db).map(event => [event.id, event]));
  for (const source of ['demo/external-triage-v1', 'demo/external-triage-v2', review.source]) {
    const signals = signalsFrom([{ ...review, source }], byId);
    assert.deepEqual(signals.map(s => [s.form, s.role]), [['又', 'needed']]);
  }
  const recorded = targetByForm(f.db, '又')?.correction;
  assert.equal(recorded?.eventId, moment.id);
  assert.equal(recorded.line, production);
  assert.equal(recorded.flawedForm, '再');

  await f.journal.curate();
  const opened = await f.journal.act({ type: 'practice', id: randomUUID(), mode: 'Daily mix' });
  const lesson = opened.practice.card;
  assert.equal(lesson?.kind, 'lesson');
  const teaching = lesson.teaching?.flatMap(beat => beat.parts.map(part => part.text)).join('\n');
  assert.ok(teaching?.includes('昨天再下雨了'));
  assert.equal(lesson.externalNoteId, moment.id);
  assert.ok(teaching?.includes('昨天又下雨了。'));
  const receipt = f.db.prepare(`SELECT t.event_id, t.excerpt, o.objective, r.focus FROM curation_servings s
    JOIN curation_decisions d ON d.id=s.decision
    JOIN curation_revisions r ON r.id=d.revision
    JOIN opportunity_teaching o ON o.revision=d.revision
    JOIN teaching_events t ON t.id=o.teaching_id AND t.card_id=s.card WHERE t.kind='lesson' AND s.card=?`);
  assert.equal(receipt.get(lesson.id), undefined, 'preparation and serving alone do not teach');
  const lessonEventId = randomUUID();
  await f.journal.act({ type: 'next', id: lessonEventId, cardId: lesson.id });
  await settle(f.journal);
  assert.deepEqual(eventById(f.db, lessonEventId)?.context.correction, recorded);
  const taught = receipt.get(lesson.id);
  assert.equal(taught?.event_id, lessonEventId);
  assert.equal(taught.excerpt, teaching);
  assert.equal(taught.objective, taught.focus, 'finishing teaches the focus of the assigned revision');

  f.reopen();
  for (let position = 0; position < RECALL_GAP; position++) {
    await settle(f.journal);
    const card = f.journal.reconcileAndGet().practice.card;
    assert.equal(card?.kind, 'open');
    await f.journal.act({ type: 'answer', id: randomUUID(), cardId: card.id, answer: '我下班以后才有空。' });
    await f.journal.act({ type: 'next', id: randomUUID(), cardId: card.id });
  }
  await settle(f.journal);
  const recall = f.journal.reconcileAndGet().practice.card;
  assert.equal(recall?.kind, 'recall');
  assert.match(recall.prompt, /坏了/);
  assert.doesNotMatch(recall.prompt, /下雨/);
  assert.equal(recall.externalNoteId, moment.id);
  const answerId = randomUUID();
  const answered = await f.journal.act({ type: 'answer', id: answerId, cardId: recall.id, answer: '又' });
  assert.equal(answered.practice.result?.correct, true);
  const answer = eventById(f.db, answerId);
  assert.deepEqual(answer?.context.correction, recorded);
  assert.equal(answer.context.followUpTo, lesson.id);
  assert.equal(answered.attempts.at(-1)?.card.externalNoteId, moment.id);
});

for (const finish of ['wrap up', 'out of material'] as const) {
  test(`a correction lesson serves its prepared recall immediately on ${finish}`, async t => {
    const f = fixture(t);
    await settle(f.journal);
    if (finish === 'wrap up') {
      await f.journal.act({ id: randomUUID(), type: 'chat', message: '窗台上搁着半杯茶。', source: '' });
    }
    await f.journal.act(capture(production, { forms: ['再', '又'] }));
    await settle(f.journal);
    await f.journal.curate();
    const opened = await f.journal.act({ id: randomUUID(), type: 'practice', mode: 'Daily mix' });
    const lesson = opened.practice.card!;
    assert.equal(lesson.kind, 'lesson');
    const sessionId = opened.practice.session!.id;
    const taught = randomUUID();
    await f.journal.act({ id: taught, type: 'next', cardId: lesson.id });
    await settle(f.journal);
    if (finish === 'wrap up') {
      assert.equal(f.journal.reconcileAndGet().practice.card?.kind, 'open', 'a spacer is already on screen');
      await f.journal.act({ id: randomUUID(), type: 'wrapPractice', sessionId });
    } else {
      assert.equal(f.journal.reconcileAndGet().practice.session?.waiting, false, 'the prepared closer needs no further work');
    }
    const practice = f.journal.reconcileAndGet().practice;
    assert.equal(practice.done, false);
    const cue = eventById(f.db, taught)!.context.recall as { id: string };
    assert.equal(practice.card?.id, cue.id, 'the next card is the recall prepared with the lesson');
    f.reopen();
    const resumed = await f.journal.act({ id: randomUUID(), type: 'practice', mode: 'Daily mix' });
    assert.equal(resumed.practice.session?.id, sessionId);
    assert.equal(resumed.practice.session?.wrappingUp, finish === 'wrap up');
    assert.equal(resumed.practice.card?.id, cue.id);
    const answered = await f.journal.act({ id: randomUUID(), type: 'answer', cardId: cue.id, answer: '又' });
    assert.equal(answered.practice.result?.correct, true);
    const end = await f.journal.act({ id: randomUUID(), type: 'next', cardId: cue.id });
    assert.equal(end.practice.done, true);
    if (finish === 'out of material') assert.equal(end.practice.session?.stopped, 'exhausted');
  });
}

test('a first attributed slip on an existing word and a separate writing difficulty both reach practice', async t => {
  const { journal, db } = fixture(t);
  upsertTarget(db, { form: '又', kind: 'word', origin: 'noticed', at: new Date().toISOString() });
  const mixed = capture(production + ' ' + material, { forms: ['又', '再'] });
  await journal.act(mixed);
  await settle(journal);
  assert.equal(targetByForm(db, '又')?.correction?.eventId, mixed.id);
  await journal.curate();
  const opened = await journal.act({ id: randomUUID(), type: 'practice', mode: 'Daily mix' });
  assert.equal(opened.practice.card?.kind, 'lesson');
  await journal.act({ id: randomUUID(), type: 'next', cardId: opened.practice.card.id });
  await settle(journal);
  const writing = journal.reconcileAndGet().practice.card;
  assert.equal(writing?.kind, 'open');
  assert.equal(writing.externalNoteId, mixed.id);
  assert.match(writing.prompt, /要是雨停了/);
});

test('a later external intake leaves the earlier local card attributed to its original source', async t => {
  const { journal } = fixture(t);
  await journal.act({ type: 'addWord', id: randomUUID(), text: word });
  await settle(journal);
  await journal.curate();
  const opened = await journal.act({ type: 'practice', id: randomUUID(), mode: 'Daily mix' });
  const local = opened.practice.card!;
  const asked = capture(wordAsk, { forms: [word] });
  await journal.act(asked);
  await settle(journal);
  const stillOpen = journal.reconcileAndGet().practice.card!;
  assert.equal(stillOpen.id, local.id);
  assert.equal(stillOpen.externalNoteId, undefined);
  assert.equal(journal.reconcileAndGet().wordIntakes.at(-1)?.externalNoteId, asked.id);
});

test('broad material supplies one linked open exercise and a plain note stays out of practice', async t => {
  const calls: TurnContext[] = [];
  const { journal, db } = fixture(t, async ctx => {
    if (ctx.openWriting && ctx.source || ctx.trigger === 'answer') calls.push(ctx);
    return demoTutor(ctx);
  });
  const exerciseSource = capture(material, { difficulty: 'Following the condition and its consequence.' });
  const noteOnly = capture(plainNote, { explicitSave: true });
  await journal.act(exerciseSource);
  await journal.act(noteOnly);
  await settle(journal);
  const materialRoute = outcome(journal, exerciseSource.id);
  const noteRoute = outcome(journal, noteOnly.id);
  assert.equal(materialRoute?.status, 'done');
  assert.equal(noteRoute?.status, 'done');
  assert.equal(materialRoute.material, true);
  assert.equal(noteRoute.material, false);
  for (const route of [materialRoute, noteRoute]) {
    assert.deepEqual(route.words, []);
    assert.deepEqual(route.corrections, []);
  }
  assert.deepEqual(targets(db), []);
  assert.deepEqual(journal.reconcileAndGet().wordIntakes, []);

  await journal.curate();
  const started = await journal.act({ type: 'practice', id: randomUUID(), mode: 'Daily mix' });
  const card = started.practice.card;
  assert.equal(card?.kind, 'open');
  assert.match(card.prompt, /要是雨停了/);
  assert.equal(card.externalNoteId, exerciseSource.id);
  assert.equal(card.readingOrigin, undefined);
  const answerId = randomUUID();
  await journal.act({ type: 'answer', id: answerId, cardId: card.id, answer: '我下班以后才有空。' });
  assert.equal(calls[0].difficulty, exerciseSource.difficulty);
  assert.equal(calls[0].source, material);
  assert.equal(JSON.parse(calls.find(c => c.trigger === 'answer')!.source).source, material);
  assert.equal(journal.reconcileAndGet().attempts.at(-1)?.card.source, material);
  assert.deepEqual(eventById(db, answerId)?.targets, []);
  assert.equal(eventById(db, answerId)?.context.externalNoteId, exerciseSource.id);
});

test('a failed triage can be retried after restart without duplicating its routes', async t => {
  const multi = 'What does 散场 mean? I also wrote 昨天再下雨了。';
  const moment = capture(multi, { forms: [word, '再', '又'], difficulty: 'Choosing the right repetition marker and understanding the word for a show letting out.' });
  let calls = 0;
  const f = fixture(t, async (ctx: TurnContext) => {
    if (ctx.trigger === 'externalTriage') {
      calls++;
      if (calls === 1) throw new Error('Synthetic model failure');
    }
    return demoTutor(ctx);
  });
  const repeat = { ...moment, id: randomUUID(), title: 'The same two learning points' };
  await Promise.all([f.journal.act(moment), f.journal.act(moment), f.journal.act(repeat)]);
  await settle(f.journal);
  assert.equal(outcome(f.journal, moment.id)?.status, 'failed');
  assert.equal(eventById(f.db, moment.id)?.text, multi);
  assert.equal(f.journal.reconcileAndGet().saved.filter(note => note.kind === 'Note').length, 1);
  assert.deepEqual(f.journal.reconcileAndGet().wordIntakes, []);
  assert.deepEqual(targets(f.db), []);
  assert.equal(calls, 1);

  f.reopen();
  assert.equal(outcome(f.journal, moment.id)?.status, 'failed');
  const retry = { type: 'retryExternalTriage' as const, id: randomUUID(), noteId: moment.id };
  await Promise.all([f.journal.act(retry), f.journal.act(retry)]);
  await settle(f.journal);
  const intake = wordOutcome(f.journal, f.db, moment.id, 'ask');
  const result = outcome(f.journal, moment.id);
  assert.equal(result?.status, 'done');
  assert.deepEqual(result.corrections, ['又']);
  assert.equal(targetByForm(f.db, '又')?.correction?.eventId, moment.id);
  assert.equal(calls, 2);

  f.reopen();
  await Promise.all([f.journal.act(moment), f.journal.act(repeat), f.journal.act(retry), f.journal.act({ ...retry, id: randomUUID() })]);
  await settle(f.journal);
  assert.deepEqual(outcome(f.journal, moment.id), result);
  assert.deepEqual(f.journal.reconcileAndGet().wordIntakes.map(item => item.id), [intake.id]);
  assert.equal(events(f.db).filter(event => event.kind === 'externalLearningMoment').length, 1);
  assert.equal(events(f.db).filter(event => event.kind === 'addWord').length, 1);
  assert.equal(calls, 2);
});
