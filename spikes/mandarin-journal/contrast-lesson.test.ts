import assert from 'node:assert/strict';
import test from 'node:test';
import { demoTutor } from './practice.ts';
import { contrastLesson, type ContrastLesson, type ContrastLessonRequest } from './situations/contrast-lesson.ts';
import { validateTurn } from './situations/index.ts';
import type { TurnContext } from './tutor.ts';

const request: ContrastLessonRequest = {
  forms: ['只', '只是'], focus: 'Limit the action or introduce a reservation',
  encounter: '我只买了一张票。', previousPrompts: ['我____想试试。'],
};
const context: TurnContext = {
  trigger: 'contrastLesson', source: '', message: '', surface: 'Daily mix', saved: [], tutorHistory: [], chatHistory: [],
  contrastLesson: request,
};

test('the contrast writer sees the encounter separately and only its own retry material', () => {
  const preparationRetry = { step: 'contrastLesson' as const, reason: 'Both fit', rejectedDraft: demoTutor(context) };
  const writer = { focus: 'unused', earlierTeaching: 'unrelated' };
  const input = { ...context, writer, source: 'unrelated', message: 'unrelated' };
  assert.deepEqual(contrastLesson.buildInput(input), request);
  assert.deepEqual(contrastLesson.buildInput({ ...input, preparationRetry }), { ...request, preparationRetry });
});

test('the lesson names both expressions immediately, illustrates each in order and keeps the quiz separate', () => {
  const orders: [string, string][] = [request.forms, ['只是', '只']];
  for (const forms of orders) {
    const ctx = { ...context, contrastLesson: { ...request, forms } };
    const draft = contrastLesson.schema.parse(demoTutor(ctx));
    const { beats, quiz } = validateTurn('contrastLesson', draft, ctx);
    assert.equal(beats[0].parts[0].text, forms.join(' / '));
    assert.equal(beats.length, 2);
    for (const [i, beat] of beats.entries()) {
      assert.ok(beat.parts.find(part => part.kind === 'chinese')?.text.includes(forms[i]));
      assert.ok(beat.parts.some(part => part.kind === 'translation'));
    }
    assert.equal(beats[1].parts.at(-1)?.text, draft.contrastLesson.overlap);
    assert.equal(quiz.answer, '只是');
    assert.ok(!JSON.stringify(beats).includes(quiz.prompt));
    assert.throws(() => validateTurn('ask', draft, { ...context, trigger: 'ask' }), /Only contrast teaching/);
  }
});

test('reject ambiguous, impossible, repeated and incomplete contrast quiz drafts before serving', () => {
  const lesson = demoTutor(context).contrastLesson!;
  const validate = (changes: Partial<ContrastLesson>) =>
    validateTurn('contrastLesson', { contrastLesson: { ...lesson, ...changes } }, context);
  const { first, quiz } = lesson;
  assert.throws(() => validate({ quiz: { ...quiz, prompt: '我____想看看。', firstFits: true } }), /Both expressions fit/);
  assert.throws(() => validate({ quiz: { ...quiz, secondFits: false } }), /Neither expression fits/);
  for (const prompt of ['我____想喝杯水。', '我愿意帮忙，____今天没空。', '我____买了一张票。', '我____想试试。'])
    assert.throws(() => validate({ quiz: { ...quiz, prompt } }), /fresh situation/);
  for (const prompt of ['____', '我愿意帮忙。', '我____想____。'])
    assert.throws(() => validate({ quiz: { ...quiz, prompt } }), /one Mandarin blank/);
  assert.throws(() => validate({ first: { ...first, sentence: '我只是想看看。' } }), /Show 只/);
  assert.throws(() => validate({ first: { ...first, use: '' } }), /Show 只/);
});
