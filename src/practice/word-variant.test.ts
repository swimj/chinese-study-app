import assert from 'node:assert/strict';
import test from 'node:test';
import { demoTutor } from './practice.ts';
import { situationFor, situations, validateTurn } from '../tutor/situations/index.ts';
import type { WordVariantExample, WordVariantRequest } from '../tutor/situations/word-variant.ts';
import type { TurnContext } from '../tutor/tutor.ts';
import { rotatingExercise, type WordLapse } from './word-lapse.ts';

const target: WordVariantRequest = {
  form: '报备', gloss: 'Notify someone so a plan is on record.', pinyin: 'bào bèi',
  original: { prompt: '访客信息请提前向前台＿＿。 Notify reception of visitors in advance.', explanation: '提前报备 lets reception plan ahead.' },
  previousPrompts: [],
};
const ctx: TurnContext = { trigger: 'wordVariant', wordVariant: target, surface: 'Practice',
  message: '', source: '', chatHistory: [], tutorHistory: [], saved: [] };

test('both retry policies serve the first new cue, then differ when two variants are ready', () => {
  const original = { kind: 'choice' as const, prompt: 'Original', choices: ['报备', '保证'], answer: '报备', explanation: '' };
  for (const policy of ['alternate-original', 'least-recent'] as const) {
    const cues = ['First cloze', 'Second cloze'].map(prompt => ({ prompt, accepted: ['報備'], explanation: '' }));
    const lapse: WordLapse = { policy, form: '报备', remaining: 2, variants: cues, firstMissId: 'miss', sourceAnswerId: 'miss', pending: [] };
    const served = ['Original'];
    for (let i = 0; i < 3; i++) served.push(rotatingExercise(lapse, original, served).prompt);
    assert.deepEqual(served.slice(1), policy === 'alternate-original'
      ? ['First cloze', 'Original', 'Second cloze'] : ['First cloze', 'Second cloze', 'Original']);
  }
});

test('one word variant blanks the target and grades the written forms for its new sentence', () => {
  assert.equal(situationFor(ctx.trigger), 'wordVariant');
  assert.deepEqual(situations.wordVariant.buildInput(ctx), { target });
  const result = demoTutor(ctx);
  const { recall } = validateTurn('wordVariant', result, ctx);
  assert.deepEqual(recall.accepted, ['報備']);
  assert.deepEqual(validateTurn('wordVariant', { wordVariant: { ...result.wordVariant!, accepted: ['报备', '報備', ' 報備 '] } }, ctx).recall.accepted, ['報備']);
  assert.equal(recall.prompt.split('____').length, 2);
  assert.equal(recall.prompt.replace('____', target.form), result.wordVariant!.sentence);
  assert.equal(recall.translation, result.wordVariant!.translation);
  assert.equal(recall.hint, 'report in advance');
  assert.doesNotMatch(recall.prompt, /报备|報備|bào bèi/iu);
  assert.throws(() => validateTurn('wordVariant', { ...result, landed: false }, ctx), /Only exercise feedback/);
  assert.throws(() => validateTurn('wordVariant', { ...result, reply: 'Hello' }, ctx), /one example/);
});

test('validation rejects repeated Mandarin sentences even when their English frame and blank width change', () => {
  const result = demoTutor(ctx);
  const example = result.wordVariant!;
  for (const sentence of ['访客信息请提前向前台报备。', '宿舍来了访客，要先报备。']) {
    const withHistory = { ...ctx, wordVariant: { ...target, previousPrompts: ['Another situation: 宿舍来了访客，要先___。'] } };
    assert.throws(() => validateTurn('wordVariant', { wordVariant: { ...example, sentence } }, withHistory), /fresh sentence/);
  }
  for (const seen of [example.sentence, example.sentence.replace('报备', '____') + ' Try this scene.']) {
    const withHistory = { ...ctx, wordVariant: { ...target, previousPrompts: [seen] } };
    assert.throws(() => validateTurn('wordVariant', result, withHistory), /fresh sentence/);
  }
});

test('invalid clozes, reading changes and leaked answer forms leave the saved exercise available', () => {
  const good = demoTutor(ctx).wordVariant!;
  const validate = (patch: Partial<WordVariantExample>) => validateTurn('wordVariant', { wordVariant: { ...good, ...patch } }, ctx);
  for (const sentence of ['报备。', '公司要求提前登记。', '我需要报备，再报备一次。', '他们明天出发。今天要报备。', '去____报备。'])
    assert.throws(() => validate({ sentence }), /one Mandarin sentence/);
  assert.throws(() => validate({ hint: '报备的意思？' }), /gives away/);
  assert.throws(() => validate({ translation: 'Report the change (bàobèi).' }), /gives away/);
  assert.throws(() => validate({ translation: 'Report the change (bao bei).' }), /gives away/);
  assert.throws(() => validate({ sentence: '他忘了报备，把通知上的報備两个字都看漏了。' }), /gives away/);
  assert.throws(() => validate({ pinyin: 'bǎobèi' }), /preserve the recorded reading/);
  assert.throws(() => validate({ explanation: '' }), /complete typed recall/);
});

test('the demo gives two different clozes for a fixture word and declines unsupported senses or exhausted scenes', () => {
  const wordVariant = { form: '分心', gloss: 'Get distracted.', original: { prompt: 'My attention drifted.', explanation: '分心 describes attention drifting.' }, previousPrompts: [] as string[] };
  const request = { ...ctx, wordVariant };
  const first = validateTurn('wordVariant', demoTutor(request), request).recall;
  wordVariant.previousPrompts.push(first.prompt);
  const second = validateTurn('wordVariant', demoTutor(request), request).recall;
  assert.notEqual(second.prompt, first.prompt);
  wordVariant.previousPrompts.push(second.prompt);
  assert.throws(() => demoTutor(request), /No fresh offline/);
  for (const form of ['挪', '行', '笼罩']) {
    assert.throws(() => demoTutor({ ...ctx, wordVariant: { ...target, form } }), /No fresh offline/);
  }
  assert.throws(() => demoTutor({ ...ctx, wordVariant: { ...target, form: '只是', gloss: 'But, however.' } }), /No fresh offline/);
});
