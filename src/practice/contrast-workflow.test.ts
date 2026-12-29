import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { promptVersions } from '../tutor/situations/index.ts';
import { checkWriting } from '../../test/card-writing.ts';
import { openJournal } from '../journal.ts';
import { seedFinishedSession } from '../../test/queued.ts';
import { demoFriend, demoTutor } from './practice.ts';
import { priorityReport } from '../tools/priority-report.ts';
import { addJudgment, appendEvent, eventById, upsertTarget } from '../storage/record.ts';
import type { TurnContext, TutorResult } from '../tutor/tutor.ts';

const form = '偶尔';
const distractor = '经常';
const choices = [form, distractor];
const explanation = '偶尔 means occasionally.';
const firstPractice = '2026-11-28T05:05:00.000Z'; // Nov 28 in New York
const laterPractice = '2026-11-29T17:00:00.000Z';

// Reopen the word without altering the directed contrast's correct-day history.
function missReadCheck(path: string) {
  using db = new DatabaseSync(path);
  appendEvent(db, { id: randomUUID(), at: new Date().toISOString(), kind: 'answer', surface: 'practice',
    targets: [form], text: "Didn't know", context: { kind: 'read', meaning: 'occasionally', recognition: 'not_known' } });
}

function seedHistory(path: string, historicalChoices = choices) {
  const db = new DatabaseSync(path);
  try {
    const kept = [];
    const earlier = [
      { at: '2026-11-25T20:00:00.000Z', kind: 'recall', prompt: 'Once in a while.' },
      { at: '2026-11-26T20:00:00.000Z', kind: 'recall', prompt: 'Sometimes, though rarely.' },
      // These choices share a learner day even though their UTC dates differ.
      { at: '2026-11-27T23:50:00.000Z', kind: 'choice', prompt: '我很少喝咖啡，只____喝一杯。' },
      { at: '2026-11-28T04:55:00.000Z', kind: 'choice', prompt: '他不常爬山，只____去一次。' },
    ] as const;
    upsertTarget(db, { form, origin: 'noticed', gloss: 'occasionally', at: earlier[0].at });
    for (const { at, kind, prompt } of earlier) {
      const id = randomUUID();
      const cardId = randomUUID();
      const correct = kind === 'choice';
      const answer = correct ? form : distractor;
      appendEvent(db, {
        id, at, kind: 'answer', surface: 'practice', ref: cardId, text: answer,
        context: { kind, prompt, reference: form, correct, explanation }, targets: [form],
      });
      addJudgment(db, { id: randomUUID(), eventId: id, at, source: `rule:${kind}-v1`, body: { correct, targets: [form] } });
      if (kind === 'choice') kept.push({
        id, answer, result: { correct, feedback: form },
        card: { id: cardId, kind, prompt, choices: historicalChoices, answer: form, explanation, source: '', targets: [form] },
      });
    }
    missReadCheck(path);
    // Before answer events included the options, they lived on retained attempt cards.
    const insert = db.prepare('INSERT INTO practice_attempts (id, body) VALUES (?, ?)');
    for (const attempt of kept) insert.run(attempt.id, JSON.stringify(attempt));
    db.exec('UPDATE practice_state SET revision=revision+1 WHERE id=1');
  } finally {
    db.close();
  }
}

function prepareAnotherChoice(path: string) {
  const db = new DatabaseSync(path);
  try {
    const id = randomUUID();
    const card = {
      id, kind: 'choice', purpose: 'review', choices, answer: form, explanation, source: '',
      targets: [form], prompt: '我很少去游泳，只____去一次。',
    };
    db.prepare("UPDATE practice_state SET practice=json_insert(practice,'$.cards[#]',json(?)),revision=revision+1 WHERE id=1")
      .run(JSON.stringify(card));
    return id;
  } finally {
    db.close();
  }
}

async function settle(journal: ReturnType<typeof openJournal>) {
  for (let i = 0; journal.busy() && i < 100; i++)
    await new Promise<void>(resolve => setTimeout(resolve, 10));
  assert.equal(journal.busy(), false);
}

test('a rejected recall stays a recall even when the original plan also permits a choice', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse(firstPractice) });
  const folder = mkdtempSync(join(tmpdir(), 'journal-contrast-repair-'));
  const path = join(folder, 'journal.sqlite');
  const calls: TurnContext[] = [];
  const journal = openJournal(path, {
    mode: 'demo', friend: async ctx => demoFriend(ctx), tutor: async ctx => {
      if (ctx.trigger !== 'practice' || ctx.practiceWord?.title !== form) return demoTutor(ctx);
      calls.push(ctx);
      const exercise = calls.length === 1
        ? { kind: 'recall' as const, prompt: 'Often.', choices: [], answer: distractor }
        : { kind: 'choice' as const, prompt: '我不常看电影，只____去电影院。', choices, answer: form };
      return { action: { kind: 'practice', title: 'Frequency', detail: 'How often?', exercise: {
        ...exercise, explanation, accepted: [],
      } } };
    },
  });
  t.after(() => { journal.close(); rmSync(folder, { recursive: true, force: true }); });
  // The two seeded choices fall on one New York day but two UTC days.
  await journal.act({ type: 'timeZone', id: randomUUID(), timeZone: 'America/New_York' });
  await settle(journal);
  seedHistory(path);
  await journal.curate();
  await settle(journal);
  assert.deepEqual(calls.map(c => c.exerciseForms), [['recall', 'choice'], ['recall']]);
  assert.match(calls[1].preparationRetry!.reason, /The cue tests a different expression/);
  assert.deepEqual(calls[1].preparationRetry?.rejectedDraft, { action: {
    kind: 'practice', title: 'Frequency', detail: 'How often?', exercise: {
      kind: 'recall', prompt: 'Often.', choices: [], answer: distractor, explanation, accepted: [],
    },
  } });
  using db = new DatabaseSync(path, { readOnly: true });
  const row = db.prepare("SELECT status, card, detail FROM curation_preparations WHERE plan->>'$.forms[0]'=?").get(form)!;
  assert.equal(row.status, 'deferred');
  assert.match(String(row.detail), /cannot take the choice form/);
  assert.equal(row.card, null);
});

test('Daily mix retires a practised contrast across learner days and offers it again after the same miss', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse(firstPractice) });
  const folder = mkdtempSync(join(tmpdir(), 'journal-contrast-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const path = join(folder, 'journal.sqlite');
  let choiceCards = 0;
  let recallCards = 0;
  const backend = {
    mode: 'demo' as const,
    friend: async (ctx: TurnContext) => demoFriend(ctx),
    tutor: async (ctx: TurnContext): Promise<TutorResult> => {
      if (ctx.trigger !== 'practice') return demoTutor(ctx);
      if (ctx.practiceWord?.title !== form) return { action: null };
      const choice = ctx.exerciseForms?.includes('choice');
      const prompt = choice
        ? (choiceCards++ === 0 ? '我不常看电影，只____去电影院。' : '她不常出差，只____去一趟上海。')
        : (recallCards++ === 0 ? '我平时坐地铁，____也会骑车。' : '他平常自己做饭，____也点外卖。');
      return { action: { kind: 'practice', title: 'Frequency', detail: 'Recall how often it happens.', exercise: {
        ...(!choice && { hint: recallCards === 1 ? 'occasionally' : 'every now and then',
          translation: recallCards === 1 ? 'I usually take the subway but occasionally cycle.' : 'He normally cooks but sometimes orders takeout.' }),
        kind: choice ? 'choice' : 'recall', prompt, choices: choice ? choices : [], answer: form, explanation, accepted: [],
      } } };
    },
  };

  let journal = openJournal(path, backend);
  const start = () => journal.act({ type: 'practice', id: randomUUID(), mode: 'Daily mix' });
  try {
    await journal.act({ type: 'timeZone', id: randomUUID(), timeZone: 'America/New_York' });
    await settle(journal);
    seedHistory(path);

    const opening = priorityReport(path);
    assert.match(opening.text, /偶尔 \/ 经常 · open · 1 correct choice day/, 'two correct choices on one learner day leave the contrast open');
    const fixedDate = new Date(laterPractice);
    const before = priorityReport(path, fixedDate).ranked.find(row => row.target.form === form);
    assert.ok(before?.pressing);

    await journal.curate();
    const choice = (await start()).practice.card;
    assert.equal(choice?.kind, 'choice');
    assert.deepEqual(choice.choices, choices);
    const written = checkWriting(path, choice.id, promptVersions.practiceGen);
    await settle(journal);
    const prepared = prepareAnotherChoice(path);
    const answerId = randomUUID();
    const answered = await journal.act({ type: 'answer', id: answerId, cardId: choice.id, answer: form });
    assert.equal(answered.practice.result?.correct, true);

    await settle(journal);
    journal.close();
    journal = openJournal(path, backend);
    const db = new DatabaseSync(path, { readOnly: true });
    try {
      const event = eventById(db, answerId);
      assert.equal(event?.ref, choice.id);
      checkWriting(path, answerId, promptVersions.practiceGen, written);
      assert.equal(event.at, firstPractice);
      assert.equal(event.text, form);
      assert.deepEqual(event.targets, [form]);
      assert.equal(event.context.correct, true);
      assert.deepEqual(event.context.choices, choice.choices);
    } finally {
      db.close();
    }
    const retired = priorityReport(path, fixedDate);
    assert.match(retired.text, /偶尔/);
    assert.match(retired.text, /\bretired\b/i, 'a correct choice on a second learner day retires the contrast after restart');
    const after = retired.ranked.find(row => row.target.form === form);
    assert.equal(after?.pressing, true);
    assert.equal(after.score, before.score, 'recognition did not pay down the word’s recall priority');

    const resumed = (await start()).practice;
    assert.equal(resumed.card?.id, choice.id, 'resuming preserves the answered card');
    assert.equal(resumed.result?.correct, true);
    const following = await journal.act({ type: 'next', id: randomUUID(), cardId: choice.id });
    assert.notEqual(following.practice.card?.id, prepared, 'a retired choice prepared earlier stays out of the deck');

    t.mock.timers.setTime(Date.parse(laterPractice));
    seedFinishedSession(path);
    missReadCheck(path);
    await journal.curate();
    const recall = (await start()).practice.card;
    assert.equal(recall?.kind, 'recall');
    const missId = randomUUID();
    const missed = await journal.act({ type: 'answer', id: missId, cardId: recall.id, answer: distractor });
    assert.equal(missed.practice.result?.correct, false);
    await settle(journal);
    const retry = (await journal.act({ type: 'next', id: randomUUID(), cardId: recall.id })).practice;
    assert.deepEqual(retry.skipItems, [{ form, attemptId: missId }]);
    await settle(journal);
    const waiting = prepareAnotherChoice(path);
    const flagged = await journal.act({ type: 'flagExercise', id: randomUUID(), attemptId: missId });
    assert.notEqual(flagged.practice.card?.id, waiting, 'flagging restores retirement before advancing past the canceled retry');

    seedFinishedSession(path);
    missReadCheck(path);
    await journal.curate();
    const anotherRecall = (await start()).practice.card;
    assert.equal(anotherRecall?.kind, 'recall');
    await journal.act({ type: 'answer', id: randomUUID(), cardId: anotherRecall.id, answer: distractor });
    await settle(journal);
    await journal.act({ type: 'next', id: randomUUID(), cardId: anotherRecall.id });
    seedFinishedSession(path);
    await journal.curate();
    const reopened = (await start()).practice.card;
    assert.equal(reopened?.kind, 'choice', 'the matching recall miss reopened choice practice');
    assert.deepEqual(reopened.choices, choices);
    await settle(journal);
  } finally {
    journal.close();
  }
});

test('a choice retry keeps its second correction when one option retires', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse(firstPractice) });
  const folder = mkdtempSync(join(tmpdir(), 'journal-contrast-retry-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const path = join(folder, 'journal.sqlite');
  const otherDistractor = '总是';
  const offered = [...choices, otherDistractor];
  let variantRequests = 0;
  const journal = openJournal(path, {
    mode: 'demo',
    friend: async ctx => demoFriend(ctx),
    tutor: async ctx => {
      if (ctx.trigger === 'wordVariant') {
        variantRequests++;
        return {};
      }
      if (ctx.trigger === 'miss') return { reply: explanation };
      if (ctx.trigger !== 'practice' || ctx.practiceWord?.title !== form || !ctx.exerciseForms?.includes('choice'))
        return { action: null };
      return { action: {
        kind: 'practice', title: 'Frequency', detail: 'Say how often it happens.',
        exercise: { kind: 'choice', prompt: '我不常看电影，只＿＿去电影院。', answer: form, choices: offered, explanation, accepted: [] },
      } };
    },
  });
  try {
    await journal.act({ type: 'timeZone', id: randomUUID(), timeZone: 'America/New_York' });
    await settle(journal);
    seedHistory(path, offered);
    await journal.curate();
    const first = (await journal.act({ type: 'practice', id: randomUUID(), mode: 'Daily mix' })).practice.card;
    assert.equal(first?.kind, 'choice');
    assert.deepEqual(first.choices, offered);
    const missId = randomUUID();
    await journal.act({ type: 'answer', id: missId, cardId: first.id, answer: otherDistractor });
    await settle(journal);

    const retry = (await journal.act({ type: 'next', id: randomUUID(), cardId: first.id })).practice.card;
    assert.equal(retry?.kind, 'choice');
    await journal.act({ type: 'answer', id: randomUUID(), cardId: retry.id, answer: form });
    assert.ok(priorityReport(path).text.split('\n').some(line =>
      line.includes(form) && line.includes(distractor) && /\bretired\b/i.test(line)));
    const remaining = (await journal.act({ type: 'next', id: randomUUID(), cardId: retry.id })).practice;
    assert.equal(remaining.card?.kind, 'recall');
    assert.equal(remaining.card.prompt, first.prompt.replace('＿＿', '____'));
    assert.deepEqual(remaining.card.choices, []);
    assert.deepEqual(remaining.skipItems, [{ form, attemptId: missId }]);

    const done = await journal.act({ type: 'answer', id: randomUUID(), cardId: remaining.card.id, answer: form });
    assert.equal(done.practice.result?.correct, true);
    assert.deepEqual(done.practice.skipItems, []);
    await settle(journal);
    assert.equal(variantRequests, 1, 'the existing retry request was the only attempt to generate an alternative');
  } finally {
    journal.close();
  }
});
