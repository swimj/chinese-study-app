import assert from 'node:assert/strict';
import type { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { answerEvidenceReport } from './answer-evidence-report.ts';
import { traceReport } from './curation-history.ts';
import { collectCuration } from './curation-pool.ts';
import { curationView } from './curation-view.ts';
import { diagnostics } from './diagnostics.ts';
import { openJournal, practicePriorities } from './journal.ts';
import { recordRequest } from './practice-requests.ts';
import { signalsFrom } from './priority.ts';
import { appendEvent, eventById, events, judgments, upsertTarget } from './record.ts';
import { demo, fixture, idle, start } from './test/curation.ts';
import { seedQueued } from './test/queued.ts';

const form = '觉得';
const card = { id: 'open', purpose: 'settle' as const, stage: 'first' as const, kind: 'recall' as const, prompt: '我____这个办法不错。', hint: 'think',
  translation: 'I think this is a good idea.', answer: form, choices: [], explanation: 'Give your impression.',
  targets: [form], accepted: ['感觉', '覺得'] };
const at = '2026-11-02T12:00:00.000Z';
const state = (db: DatabaseSync) => practicePriorities(db, new Date(), 'UTC').states().find(s => s.target.form === form)!;
function lesson(db: DatabaseSync) {
  upsertTarget(db, { form, origin: 'saved', at });
  appendEvent(db, { id: 'lesson', at, kind: 'lesson', surface: 'practice', text: '', targets: [form],
    context: { graduation: { policy: 'A', version: 'graduation-v1' }, firstRecall: { ...card, purpose: 'settle', stage: 'first' } } });
}
function roles(db: DatabaseSync) {
  return signalsFrom(judgments(db), new Map(events(db).map(e => [e.id, e])))
    .filter(s => s.exercise).map(s => [s.form, s.role]);
}

for (const listed of [false, true]) test('感觉 leaves 觉得 untested with normal review credit via ' + (listed ? 'list' : 'tutor'), async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-11-03T12:00:00Z') });
  let calls = 0;
  const backend = { ...demo, tutor: (async ctx => {
    if (ctx.trigger === 'miss') calls++;
    return demo.tutor(ctx);
  }) satisfies typeof demo.tutor };
  const { j, db, path } = fixture(t, backend);
  await idle(j);
  lesson(db);
  seedQueued(db, [{ ...card, accepted: listed ? card.accepted : [] }]);
  const cardId = (await start(j)).practice.card!.id;
  const result = await j.act({ type: 'answer', id: 'answer', cardId, answer: '感觉' });
  assert.equal(result.practice.result?.correct, true);
  assert.equal(calls, listed ? 0 : 1);
  assert.deepEqual(result.practice.skipItems, []);
  assert.equal(result.practice.canReviewMisses, false);
  assert.deepEqual(eventById(db, 'answer')?.context.untested, [form]);
  assert.deepEqual(roles(db), [[form, 'correct']]);
  const life = state(db).life!;
  assert.deepEqual([life.due, life.clean, life.recalls], ['2026-11-04', 1, 1]);
  const view = curationView(collectCuration(db, path, new Date()).input);
  const item = view.candidates.find(c => c.target && c.forms.includes(form))!;
  assert.equal(item.practice?.recallScheduled, true);
  const answer = view.evidence.find(e => e.text === '感觉' && item.events.includes(e.seq))!;
  assert.equal(answer.signals?.[0].role, 'correct');
  assert.ok(!('untested' in answer));
  for (const report of [answerEvidenceReport(path), traceReport(path, ['--session', 'latest']), traceReport(path, ['--form', form])])
    assert.match(report, /untested · 觉得/);
  assert.match(JSON.stringify(diagnostics(path, '/api/diagnostics/card?id=answer').body), /"untested":\["觉得"\]/);
  j.close();
  const reopened = openJournal(path, backend);
  t.after(() => reopened.close());
  assert.deepEqual(state(db).life, life);
  assert.deepEqual(eventById(db, 'answer')?.context.untested, [form]);
  await reopened.act({ type: 'flagExercise', id: 'flag', attemptId: 'answer' });
  assert.equal(state(db).stage, 'first');
  assert.deepEqual(roles(db), []);
});

test('a saved request changes neither the grade nor the next queued cue', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-11-03T12:00:00Z') });
  const { j, db } = fixture(t, demo);
  await idle(j);
  lesson(db);
  appendEvent(db, { id: 'request', at, kind: 'ask', surface: 'tutor', text: 'Practise 觉得' });
  recordRequest(db, { eventId: 'request', title: form, detail: 'Practise 觉得', encounter: '', forms: ['想', form] });
  const second = { ...card, id: 'second', prompt: '我____这部电影很好看。', hint: 'think' };
  seedQueued(db, [card, second]);
  const cardId = (await start(j)).practice.card!.id;
  await j.act({ type: 'answer', id: 'accepted', cardId, answer: '感觉' });
  assert.deepEqual(eventById(db, 'accepted')?.context.untested, [form]);
  assert.equal(state(db).life?.clean, 1);
  const next = (await j.act({ type: 'next', id: 'next', cardId })).practice.card!;
  assert.deepEqual([next.id, next.prompt, next.hint], [second.id, second.prompt, second.hint]);
  const another = await j.act({ type: 'answer', id: 'again', cardId: next.id, answer: '感觉' });
  assert.equal(another.practice.result?.correct, true);
});

test('listed traditional spelling demonstrates its own target on a two-target card', async t => {
  const { j, db } = fixture(t, demo);
  seedQueued(db, [{ ...card, targets: [form, '办法'], prompt: '____。', answer: '我觉得这个办法不错', accepted: ['我覺得這樣不錯'] }]);
  const cardId = (await start(j)).practice.card!.id;
  await j.act({ type: 'answer', id: 'mixed', cardId, answer: '我覺得這樣不錯' });
  assert.deepEqual(eventById(db, 'mixed')?.context.untested, ['办法']);
  assert.deepEqual(roles(db), [[form, 'correct'], ['办法', 'correct']]);
});
