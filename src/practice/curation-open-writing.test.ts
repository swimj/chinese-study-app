import '../../test/enable-open-writing.ts';
import assert from 'node:assert/strict';
import { checkWriting } from '../../test/card-writing.ts';
import { materialPrompt } from '../tutor/situations/practice.ts';
import test from 'node:test';
import { demoCuration } from '../tools/demo-curation.ts';
import { demoTutor } from './practice.ts';
import { appendEvent } from '../storage/record.ts';
import { situations } from '../tutor/situations/index.ts';
import { demo, fixture, idle, start } from '../../test/curation.ts';

test('an everyday question cannot replace chosen material, even on retry', async t => {
  const { db, j } = fixture(t, { ...demo, async tutor(ctx) {
    if (!ctx.openWriting) return demoTutor(ctx);
    return demoTutor({ ...ctx, openWriting: { ...ctx.openWriting, material: 'none' } });
  } });
  appendEvent(db, { kind: 'chat', surface: 'talk', text: '周末我要去散步。', id: 'line', at: new Date().toISOString() });
  await idle(j);
  const row = db.prepare(`SELECT status, detail FROM curation_preparations
    WHERE plan->>'$.members[0].material.source' LIKE '%周末%'`).get()!;
  assert.equal(row.status, 'deferred');
  assert.match(String(row.detail), /left the chosen material/);
});

test('a reading selection can support open writing without creating an admission, target, lesson or grade', async t => {
  const { db, j, path } = fixture(t, { ...demo, async compare(input) {
    const groups = await demoCuration(input);
    const selected = input.candidates.find(c => c.forms.includes('定型'))!;
    return groups.map(g => g.id === selected.id
      ? { ...g, rank: 1, decision: 'selected', objectives: ['production', 'refinement'], introduction: 'direct', focus: 'A design taking shape' }
      : { ...g, rank: null, decision: 'deferred' });
  }, async tutor(ctx) {
    if (ctx.trigger !== 'practice') return demoTutor(ctx);
    assert.deepEqual(ctx.exerciseForms, ['open']);
    assert.equal(ctx.source, '这个设计还没定型。');
    assert.equal(ctx.writer?.focus, 'A design taking shape');
    assert.equal(ctx.practiceWord?.title, '定型');
    assert.equal(ctx.openWriting?.readingRole, 'savedExpression');
    assert.deepEqual(situations.practiceGen.buildInput(ctx).openWriting, ctx.openWriting);
    if (ctx.preparationRetry) assert.match(ctx.preparationRetry.reason, /Leave the saved sentence/);
    const prompt = ctx.preparationRetry ? '新海报的版式定型了吗？'
      : '“这个设计还没定型。” Tell a colleague if the layout has settled.';
    return { reply: '', action: { kind: 'practice', title: 'Design', detail: 'New plan', exercise: {
      kind: 'open', format: 'question', prompt,
      answer: '版式已经定型了。', accepted: [], choices: [], explanation: 'Give an update.' } } };
  } });
  const reading = { positions: { paper: 'p' }, imports: [{ id: 'paper', title: 'Plans',
    paragraphs: [{ id: 'p', text: '这个设计还没定型。' }] }] };
  const threads = [{ id: 'selection', capturedAt: new Date().toISOString(), messages: [], anchor: {
    surface: 'read', ownerId: 'paper', quote: '定型', startId: 'p', endId: 'p', startOffset: 6, endOffset: 8 } }];
  db.prepare("UPDATE journal SET body=json_set(body,'$.reading',json(?),'$.annotationThreads',json(?))")
    .run(JSON.stringify(reading), JSON.stringify(threads));
  await idle(j);
  const card = (await start(j)).practice.card!;
  assert.equal(card.kind, 'open');
  const written = checkWriting(path, card.id, materialPrompt);
  assert.match(card.prompt, /定型/);
  assert.doesNotMatch(card.prompt, /这个设计还没定型/);
  assert.deepEqual(card.readingOrigin, { form: '定型', documentId: 'paper' });
  assert.equal(db.prepare("SELECT card->>'source' AS source FROM curation_preparations WHERE card->>'id'=?").get(card.id)?.source,
    '这个设计还没定型。');
  for (const table of ['targets', 'events', 'judgments', 'teaching_events'])
    assert.equal(db.prepare('SELECT count(*) AS n FROM ' + table).get()?.n, 0);
  await j.act({ type: 'answer', cardId: card.id, id: 'written-answer', answer: '版式已经定型了。' });
  checkWriting(path, 'written-answer', materialPrompt, written);
});

test('a selection from practice can supply a writing task without implying a reading or a learner composition', async t => {
  const sentence = '这个设计还没定型。';
  const { db, j } = fixture(t, { ...demo, async compare(input) {
    return (await demoCuration(input)).map(group => ({
      ...group, rank: 1, decision: 'selected', objectives: ['production'], introduction: 'direct', focus: 'Describe a design',
    }));
  }, async tutor(ctx) {
    if (ctx.trigger !== 'practice') return demoTutor(ctx);
    const input = situations.practiceGen.buildInput(ctx);
    assert.equal(input.encounter, sentence);
    assert.equal(input.message, ctx.message);
    assert.match(ctx.message, /practice card/);
    assert.equal(ctx.practiceWord?.title, '定型');
    return { reply: '', action: { kind: 'practice', title: 'Design', detail: 'New plan', exercise: {
      kind: 'open', format: 'question', prompt: '新海报的版式定型了吗？',
      answer: '版式已经定型了。', accepted: [], choices: [], explanation: 'Give an update.' } } };
  } });
  const saved = { id: 'piece', kind: 'Practice', title: '定型', source: sentence, detail: '',
    practice: { cardId: 'old', visitId: 'visit', part: 'prompt', start: 6, end: 8, sentence } };
  db.prepare("UPDATE journal SET body=json_set(body,'$.saved',json(?))").run(JSON.stringify([saved]));
  appendEvent(db, { id: 'piece', ref: 'piece', at: new Date().toISOString(), kind: 'capture',
    surface: 'practice', text: '定型', context: { sentence } });
  await idle(j);
  const card = (await start(j)).practice.card!;
  assert.equal(card.kind, 'open');
  assert.equal(card.readingOrigin, undefined);
  assert.equal(db.prepare('SELECT count(*) AS n FROM targets').get()?.n, 0);
});
