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
import { addJudgment, appendEvent, events, judgments, upsertTarget } from './record.ts';
import { demo, fixture, idle, start } from './test/curation.ts';
import { scheduledWord } from './test/preparation-run.ts';
import { seedQueued } from './test/queued.ts';

const form = '觉得';
const card = { id: 'open', purpose: 'settle' as const, stage: 'first' as const, kind: 'recall' as const, prompt: '我____这个办法不错。', hint: 'think',
  translation: 'I think this is a good idea.', answer: form, choices: [], explanation: 'Give your impression.',
  targets: [form], accepted: ['感觉', '覺得'] };
const at = '2026-11-02T12:00:00.000Z';
const state = (db: DatabaseSync, now = new Date()) => practicePriorities(db, now, 'UTC').states().find(s => s.target.form === form)!;
function lesson(db: DatabaseSync, id = 'lesson', time = at) {
  upsertTarget(db, { form, origin: 'saved', at: time });
  appendEvent(db, { id, at: time, kind: 'lesson', surface: 'practice', text: '', targets: [form],
    context: { graduation: { policy: 'A', version: 'graduation-v1' }, firstRecall: { ...card, purpose: 'settle', stage: 'first' } } });
}
function request(db: DatabaseSync, forms: string[]) {
  appendEvent(db, { id: 'request', at, kind: 'ask', surface: 'tutor', text: 'Practise 觉得' });
  recordRequest(db, { eventId: 'request', title: form, detail: 'Practise 觉得', encounter: '', forms });
}
function roles(db: DatabaseSync) {
  return signalsFrom(judgments(db), new Map(events(db).map(e => [e.id, e])))
    .filter(s => s.exercise).map(s => [s.form, s.role]);
}

for (const listed of [false, true]) test('open cue accepts 感觉 and pauses 觉得 via ' + (listed ? 'list' : 'tutor'), async t => {
  let calls = 0;
  const backend = { ...demo, tutor: (async ctx => {
    if (ctx.trigger === 'miss') calls++;
    return demo.tutor(ctx);
  }) satisfies typeof demo.tutor };
  const { j, db, path } = fixture(t, backend);
  await idle(j);
  lesson(db);
  request(db, listed ? [] : ['感觉', '觉得好']);
  seedQueued(db, [{ ...card, accepted: listed ? card.accepted : [] },
    { ...card, id: 'obsolete', prompt: '你____怎么样？', purpose: 'settle', stage: 'scheduled' }]);
  const cardId = (await start(j)).practice.card!.id;
  const result = await j.act({ type: 'answer', id: 'answer', cardId, answer: '感觉' });
  assert.equal(result.practice.result?.correct, true);
  assert.equal(calls, +!listed);
  assert.deepEqual(result.practice.skipItems, []);
  assert.equal(result.practice.canReviewMisses, false);
  assert.deepEqual(roles(db), [[form, 'untested']]);
  const life = state(db, new Date('2030-01-01')).life!;
  assert.deepEqual([life.due, life.clean, life.recalls], [null, 0, 0]);
  const view = curationView(collectCuration(db, path, new Date()).input);
  const item = view.candidates.find(c => c.target && c.forms.includes(form))!;
  assert.equal(item.practice?.recallScheduled, undefined);
  const answer = view.evidence.find(e => e.text === '感觉' && item.events.includes(e.seq))!;
  assert.deepEqual([answer.correct, answer.respondingTo, answer.hint, answer.reference, answer.signals?.[0].role],
    [true, card.prompt, card.hint, form, 'untested']);
  for (const report of [answerEvidenceReport(path), traceReport(path, ['--session', 'latest']), traceReport(path, ['--form', form]),
    JSON.stringify(diagnostics(path, '/api/diagnostics/card?id=answer').body)])
    assert.match(report, /觉得 untested.*off schedule/);
  assert.notEqual((await j.act({ type: 'next', id: 'next', cardId })).practice.card?.id, 'obsolete');
  assert.ok(!events(db).some(e => e.kind === 'skip'));
  j.close();
  const reopened = openJournal(path, backend);
  t.after(() => reopened.close());
  assert.deepEqual(state(db).life, life);
  await reopened.act({ type: 'flagExercise', id: 'flag', attemptId: 'answer' });
  assert.equal(state(db).stage, 'first');
  assert.deepEqual(roles(db), []);
});

test('a named form stays due across days and the next cue explicitly requests it', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-11-03T12:00:00Z') });
  const { j, db, path } = fixture(t, demo);
  await idle(j);
  lesson(db);
  request(db, ['想', form]);
  seedQueued(db, [card]);
  const cardId = (await start(j)).practice.card!.id;
  await j.act({ type: 'answer', id: 'accepted', cardId, answer: '感觉' });
  assert.equal(state(db).stage, 'first');
  assert.match(answerEvidenceReport(path), /觉得 untested.*kept due.*requested/);
  assert.equal((await j.act({ type: 'next', id: 'next', cardId })).practice.card, null);
  t.mock.timers.tick(86_400_000);
  const focused = (await start(j)).practice.card!;
  assert.match(focused.hint!, /Use 觉得/);
  const missed = await j.act({ type: 'answer', id: 'miss', cardId: focused.id, answer: '感觉' });
  assert.equal(missed.practice.result?.correct, false);
  assert.deepEqual(roles(db), [[form, 'untested'], [form, 'missed']]);
});

test('listed traditional spelling demonstrates its own target on a two-target card', async t => {
  const { j, db } = fixture(t, demo);
  seedQueued(db, [{ ...card, targets: [form, '办法'], prompt: '____。', answer: '我觉得这个办法不错', accepted: ['我覺得這樣不錯'] }]);
  const cardId = (await start(j)).practice.card!.id;
  await j.act({ type: 'answer', id: 'mixed', cardId, answer: '我覺得這樣不錯' });
  assert.deepEqual(roles(db), [[form, 'correct'], ['办法', 'untested']]);
});

test('a word retry closes without a second turn and the prior miss survives', async t => {
  const { j, db } = fixture(t, demo);
  lesson(db);
  seedQueued(db, [card]);
  const cardId = (await start(j)).practice.card!.id;
  await j.act({ type: 'answer', id: 'wrong', cardId, answer: '喝' });
  const retry = (await j.act({ type: 'next', id: 'next', cardId })).practice.card!;
  const result = await j.act({ type: 'answer', id: 'retry', cardId: retry.id, answer: '感觉' });
  assert.equal(result.practice.result?.correct, true);
  assert.deepEqual(result.practice.skipItems, []);
  assert.equal(result.practice.canReviewMisses, true);
  assert.deepEqual(roles(db), [[form, 'missed'], [form, 'untested']]);
  assert.equal(state(db).life?.due, null);
  assert.equal((await j.act({ type: 'next', id: 'finish', cardId: retry.id })).practice.card, null);
});

test('a new lesson or a later miss restarts reviews, old binary grades still stand', async t => {
  const { db, j } = fixture(t, demo);
  scheduledWord(db, form, 'think', '2026-11-02');
  assert.equal(state(db).life?.clean, 1);
  seedQueued(db, [card]);
  const cardId = (await start(j)).practice.card!.id;
  await j.act({ type: 'answer', id: 'accepted', cardId, answer: '感觉' });
  assert.equal(state(db).life?.clean, 1);
  assert.equal(state(db).life?.due, null);
  const time = new Date(Date.now() + 1000).toISOString();
  appendEvent(db, { id: 'later', at: time, kind: 'answer', surface: 'practice', targets: [form], text: '错', context: { kind: 'recall' } });
  addJudgment(db, { id: 'grade', eventId: 'later', at: time, source: 'tutor:recall-v1', body: { targets: [form], correct: false } });
  assert.equal(state(db).life?.state, 'settling');
  assert.ok(state(db).life?.due);
  lesson(db, 'again', new Date(Date.now() + 2000).toISOString());
  assert.equal(state(db).life?.state, 'first');
});
