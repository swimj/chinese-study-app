import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { setImmediate, setTimeout } from 'node:timers/promises';
import { answerEvidenceReport } from './answer-evidence-report.ts';
import { openJournal } from './journal.ts';
import { demoFriend, demoTutor } from './practice.ts';
import { priorityReport } from './priority-report.ts';
import { eventById, events, judgments, upsertTarget } from './record.ts';
import type { TurnContext, TutorResult } from './tutor.ts';

const exercises = [
  { answer: '修复', prompt: '把这张受损的照片＿＿。 (restore)' },
  { answer: '晾干', prompt: '把刚洗的衣服＿＿。 (air-dry)' },
  { answer: '归还', prompt: '今天要把借来的书＿＿。 (return)' },
];
const wrongAnswer = '修好';
const reason = '修好 fits this sentence and conveys the intended repair.';

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>(done => { resolve = done; });
  return { promise, resolve };
}

for (const stage of ['scheduled', 'displayed', 'flagged'] as const) {
  const choice = stage === 'flagged' ? 'contrast' : 'release';
  test(`delayed ${choice} for a ${stage} retry preserves the recorded miss`, { timeout: 5000 }, async () => {
    const dir = mkdtempSync(join(tmpdir(), 'journal-retry-feedback-'));
    const path = join(dir, 'fixture.sqlite');
    const started = deferred();
    const held = deferred();
    let calls = 0;
    const tutor = async (ctx: TurnContext): Promise<TutorResult> => {
      if (ctx.trigger === 'ask') {
        const exercise = exercises.find(card => card.answer === ctx.message);
        assert.ok(exercise);
        return { reply: 'Queued.', action: { kind: 'practice', title: exercise.answer, detail: exercise.prompt,
          exercise: { kind: 'recall', choices: [], accepted: [], explanation: exercise.prompt, ...exercise } } };
      }
      if (ctx.trigger === 'wordVariant') throw new Error('No fixture variant.');
      if (ctx.trigger !== 'miss' || ctx.message !== wrongAnswer) return demoTutor(ctx);
      calls++;
      started.resolve();
      await held.promise;
      return {
        reply: '修复 focuses on restoring the photograph.',
        retry: { choice, reason },
        ...(stage === 'flagged' && { callback: {
          form: '修复', reason: 'Practise restoring missing material.',
          recall: { prompt: '档案里的视频损坏了，技术员正在____文件。 (restore the original data)',
            accepted: [], explanation: '修复 restores the damaged video file.' },
        } }),
        ...(stage === 'displayed' && { valid_alternative: { answer: wrongAnswer, reason } }),
      };
    };
    const journal = openJournal(path, { mode: 'demo', tutor, friend: async ctx => demoFriend(ctx) });
    const db = new DatabaseSync(path, { readOnly: true });
    let submission: ReturnType<typeof journal.act> | undefined;
    try {
      for (const { answer } of exercises) {
        await journal.act({ type: 'tutor', id: `queue-${answer}`, message: answer, surface: 'home', source: '' });
      }
      for (let i = 0; journal.busy() && i < 100; i++) await setTimeout(10);
      assert.equal(journal.busy(), false, 'background work from the queue requests has settled');

      // A personal practice request has no tracked target by default. Seed a
      // tracked word so this fixture also exercises the rule's priority signal.
      {
        using fixture = new DatabaseSync(path);
        const row = fixture.prepare('SELECT body FROM journal WHERE id = 1').get();
        const body = JSON.parse(String(row?.body)) as { pending: { targets?: string[] }[] };
        body.pending[0].targets = [exercises[0].answer];
        fixture.prepare('UPDATE journal SET body = ?, revision = revision + 1 WHERE id = 1').run(JSON.stringify(body));
        upsertTarget(fixture, { form: exercises[0].answer, kind: 'word', origin: 'imported', at: new Date().toISOString() });
      }
      const original = (await journal.act({ type: 'practice', mode: 'Daily mix', id: 'start' })).practice.card;
      assert.equal(original?.prompt, exercises[0].prompt);
      assert.equal(original.kind, 'recall');

      const answer = { type: 'answer', id: 'miss', cardId: original.id, answer: wrongAnswer } as const;
      submission = journal.act(answer);
      await Promise.race([started, submission.then(() => {
        assert.fail('The answer completed without calling the tutor.');
      })]);
      const event = eventById(db, answer.id);
      assert.equal(event?.context.correct, false, 'the rule grade is durable while feedback waits');
      assert.equal(journal.get().practice.result?.correct, false);
      assert.equal(answerEvidenceReport(path), 'No recall answer evidence recorded.');
      assert.deepEqual(journal.get().practice.skipItems, [{ form: exercises[0].answer, attemptId: answer.id }]);
      const grades = () => judgments(db).filter(row => row.eventId === answer.id && row.source === 'rule:recall-v1');
      const originalGrade = grades();
      assert.equal(originalGrade.length, 1);

      const next = (cardId: string) => journal.act({ type: 'next', id: `next-${cardId}`, cardId });
      const advanceThroughOtherCards = async () => {
        await next(original.id);
        for (const exercise of exercises.slice(1)) {
          const card = journal.get().practice.card;
          assert.equal(card?.prompt, exercise.prompt);
          await journal.act({ type: 'answer', id: `answer-${card.id}`, cardId: card.id, answer: exercise.answer });
          await next(card.id);
        }
      };
      if (stage === 'displayed') {
        await advanceThroughOtherCards();
        assert.equal(journal.get().practice.card?.prompt, original.prompt, 'the reserved retry is now visible');
        assert.notEqual(journal.get().practice.card?.id, original.id);
      } else if (stage === 'flagged') {
        await journal.act({ type: 'flagExercise', id: 'flag', attemptId: answer.id });
        assert.deepEqual(journal.get().practice.skipItems, []);
        assert.equal(journal.get().practice.canReviewMisses, false);
      }

      const visible = journal.get().practice.card;
      const now = new Date();
      const before = priorityReport(path, now);
      if (stage !== 'flagged')
        assert.ok(before.ranked.find(row => row.target.form === exercises[0].answer)?.reasons.some(reason => reason.includes('missed')));
      const replay = journal.act(answer);
      await setImmediate();
      assert.equal(calls, 1, 'replaying the submission joins the in-flight call');
      held.resolve();
      await Promise.all([submission, replay]);
      await journal.act(answer);
      assert.equal(calls, 1);
      assert.equal(events(db).filter(row => row.id === answer.id).length, 1);
      assert.deepEqual(eventById(db, answer.id), event);
      assert.deepEqual(grades(), originalGrade);

      const after = priorityReport(path, now);
      assert.deepEqual(after.ranked, before.ranked);
      assert.deepEqual(after.experiment, before.experiment);
      if (stage === 'scheduled') assert.equal(after.text, before.text);

      const report = answerEvidenceReport(path);
      assert.match(report, /1 entry/);
      assert.match(report, /original grade incorrect/);
      assert.ok(report.includes('Tutor retry choice ' + choice));
      assert.equal(judgments(db).filter(row => row.eventId === answer.id && (row.body as { kind?: string }).kind === 'retry').length, 1);
      assert.ok(report.includes(reason));
      const state = journal.get();
      assert.deepEqual(state.practice.card, visible);
      const attempt = state.attempts.find(item => item.id === answer.id);
      assert.equal(attempt?.result.correct, false);
      assert.ok(attempt.result.outcome !== 'revealed');
      assert.deepEqual(state.practice.skipItems, []);
      assert.equal(state.practice.canReviewMisses, stage !== 'flagged');

      if (stage === 'displayed') {
        assert.match(report, /Valid alternative · tutor/);
        assert.ok(visible);
        const retry = await journal.act({ type: 'answer', id: 'visible-retry', cardId: visible.id, answer: exercises[0].answer });
        assert.equal(retry.practice.result?.correct, true);
        assert.deepEqual(retry.practice.skipItems, [], 'there is no second retry after the visible one');
        assert.notEqual((await next(visible.id)).practice.card?.prompt, original.prompt);
      } else {
        assert.equal(attempt?.result.retryReleased, stage === 'scheduled' ? true : undefined);
        await advanceThroughOtherCards();
        assert.notEqual(journal.get().practice.card?.prompt, original.prompt);
        if (stage === 'flagged') {
          assert.match(report, /Applied retry choice keep/);
          assert.ok(!events(db).some(row => row.kind === 'callback' && row.ref === answer.id));
        }
      }
    } finally {
      held.resolve();
      await submission?.catch(() => undefined);
      db.close();
      journal.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });
}

for (const decision of ['omit', 'keep', 'invalid contrast', 'flag contrast'] as const) {
  test(`a same-target callback on a typed miss follows the retry decision: ${decision}`, async t => {
    const dir = mkdtempSync(join(tmpdir(), 'journal-retry-callback-'));
    const path = join(dir, 'fixture.sqlite');
    const form = '让人觉得';
    const fresh = 'You have never seen the house. Report a visitor’s impression: 听说那间屋子____很温暖。';
    const journal = openJournal(path, { mode: 'demo', friend: async ctx => demoFriend(ctx), tutor: async ctx => {
      if (ctx.trigger !== 'miss') return demoTutor(ctx);
      const choice = decision === 'keep' ? 'keep' : 'contrast';
      return {
        reply: '让人觉得 describes a general impression.',
        ...(decision !== 'omit' && { retry: { choice, reason: 'Practise the general impression.' } }),
        callback: { form, reason: 'Report the reaction of other visitors.', recall: {
          prompt: decision === 'invalid contrast' ? fresh.replace('____', form) : fresh,
          accepted: [], explanation: '让人觉得 describes how a visitor feels.',
        } },
      };
    } });
    const db = new DatabaseSync(path, { readOnly: true });
    t.after(() => { journal.close(); db.close(); rmSync(dir, { recursive: true, force: true }); });
    await journal.act({ type: 'tutor', id: 'queue', surface: 'home', source: '', message: 'Queue practice for ' + form });
    const opener = (await journal.act({ type: 'practice', mode: 'Daily mix', id: 'start' })).practice.card!;
    await journal.act({ type: 'answer', cardId: opener.id, id: 'miss', answer: '让我感觉' });
    const callbacks = events(db).filter(e => e.kind === 'callback' && e.ref === 'miss');
    const requested = judgments(db).filter(j => j.eventId === 'miss' && j.source === 'tutor').map(j => j.body);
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

test('reopening resumes feedback on the committed miss once', { timeout: 5000 }, async t => {
  const dir = mkdtempSync(join(tmpdir(), 'journal-resume-feedback-'));
  const path = join(dir, 'fixture.sqlite');
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const started = deferred();
  const held = deferred();
  const offline = { mode: 'demo' as const, friend: async (ctx: TurnContext) => demoFriend(ctx) };
  const first = openJournal(path, { ...offline, tutor: async ctx => {
    if (ctx.trigger === 'miss') { started.resolve(); await held.promise; }
    return demoTutor(ctx);
  } });
  await first.act({ type: 'tutor', id: 'queue', surface: 'home', source: '', message: 'Queue practice for 毫无关系' });
  const card = (await first.act({ type: 'practice', id: 'start', mode: 'Daily mix' })).practice.card!;
  const answer = { type: 'answer' as const, id: 'miss', cardId: card.id, answer: '毫不相关' };
  const oldResponse = first.act(answer);
  await started.promise;
  first.close();
  let calls = 0;
  const reopened = openJournal(path, { ...offline, tutor: async ctx => {
    if (ctx.trigger === 'miss') calls++;
    return demoTutor(ctx);
  } });
  t.after(() => reopened.close());
  try {
    for (let i = 0; reopened.busy() && i < 100; i++) await setTimeout(10);
    const { practice, attempts } = await reopened.act(answer);
    assert.equal(calls, 1);
    assert.equal(attempts.length, 1);
    assert.equal(practice.result?.correct, false);
    assert.ok(practice.result?.outcome !== 'revealed' && practice.result?.retryReleased);
    assert.deepEqual(practice.skipItems, []);
  } finally {
    held.resolve();
    await oldResponse;
  }
});
