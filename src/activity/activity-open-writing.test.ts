import '../../test/enable-open-writing.ts';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { activityStep, createActivity } from './activity.ts';
import { demoCuration } from '../tools/demo-curation.ts';
import { openJournal } from '../journal.ts';
import { demoTutor } from '../practice/practice.ts';
import { demo, idle } from '../../test/curation.ts';

test('curation and generation run as background jobs while notices follow their event', async () => {
  const activity = createActivity(new DatabaseSync(':memory:'));
  let generated = 0;
  const journal = openJournal(':memory:', {
    ...demo,
    compare: input => activityStep('model', 'Compare practice', () => demoCuration(input)),
    async tutor(ctx) {
      if (ctx.trigger !== 'practice') return activityStep('model', ctx.trigger, async () => demoTutor(ctx));
      return activityStep('model', 'Generate exercise', async () => ({
        reply: 'Try a new exercise.',
        action: { kind: 'practice' as const, title: 'Exercise', detail: 'Review.',
          exercise: { kind: 'open' as const, format: 'question' as const, prompt: ++generated + '：周末你打算做什么？', choices: [],
            answer: '我想去散步。', accepted: [], explanation: 'Reply about your plans.' } },
      }));
    },
  }, activity);
  const act = (a: Parameters<typeof journal.act>[0]) => a.type === 'answer' ? journal.act(a)
    : activity.action(a.type, a.id, () => journal.act(a));
  const trace = (ref: string) => {
    const row = activity.report(24).actions.flatMap(entry =>
      entry.kind === 'session' ? activity.sessionActions(entry.id) : [entry]).find(root => root.reference === ref)!;
    return activity.trace(row.id)!;
  };
  try {
    await idle(journal);
    for (const place of ['公园', '河边', '广场', '学校', '超市', '商场', '湖边', '郊外'])
      await act({ type: 'chat', id: randomUUID(), message: '我想去' + place + '透透气。', source: '' });
    await journal.curate();
    const before = generated;
    assert.ok(before > 1, 'the pool prepared several cards');
    assert.equal(activity.db.prepare("SELECT 1 FROM curation_preparations WHERE status='selected'").get(), undefined);
    const comparison = activity.report(24).calls.find(call => call.label === 'Compare practice')!;
    assert.equal(comparison.phase, 'background');
    assert.equal(activity.trace(comparison.actionId)!.spans.find(s => s.id === comparison.parentId)?.label, 'Curate practice');
    const start = randomUUID();
    await act({ type: 'practice', id: start, mode: 'Daily mix' });
    await idle(journal);
    assert.equal(trace(start).action.callCount, 0, 'the prepared exercise needs no foreground generation');
    const card = journal.get().practice.card!;
    await assert.rejects(act({ type: 'reveal', id: randomUUID(), cardId: card.id }));
    assert.equal(journal.get().attempts.length, 0);
    const answer = randomUUID();
    await act({ type: 'answer', id: answer, cardId: card.id, answer: '我想去散步。' });
    const next = randomUUID();
    await act({ type: 'next', id: next, cardId: card.id });
    await idle(journal);
    assert.ok(trace(answer).spans.some(s => s.kind === 'model' && s.phase === 'foreground'));
    assert.ok(trace(answer).spans.some(s => s.label === 'Language notice' && s.phase === 'background'));
    assert.equal(trace(next).action.callCount, 0);
    for (let i = 2; i < 5; i++) {
      const current = journal.get().practice.card!;
      await act({ type: 'answer', id: randomUUID(), cardId: current.id, answer: '我想去散步。' });
      await act({ type: 'next', id: randomUUID(), cardId: current.id });
      await idle(journal);
    }
    assert.equal(generated, before, 'no top-up during practice');
    const calls = activity.report(24).calls.filter(call => call.label === 'Generate exercise');
    assert.equal(calls.length, generated);
    for (const call of calls) {
      const job = activity.trace(call.actionId)!.spans.find(s => s.id === call.parentId)!;
      assert.equal(call.phase, 'background');
      assert.equal(call.actionId, comparison.actionId);
      assert.equal(job.label, 'Prepare curated practice · direct');
      assert.ok(activity.db.prepare('SELECT 1 FROM curation_preparations WHERE decision=?').get(job.reference));
    }

    const question = randomUUID();
    await act({ type: 'tutor', id: question, message: 'What does this mean?', surface: 'home', source: '' });
    await idle(journal);
    const asked = trace(question);
    const job = asked.spans.find(span => span.kind === 'job' && span.label === 'Language notice')!;
    assert.deepEqual([job.reference, job.parentId, job.outcome], [question, asked.action.id, 'Applied']);
    assert.ok(asked.spans.some(s => s.label === 'notice' && s.parentId === job.id));
  } finally {
    journal.close();
    activity.db.close();
  }
});
