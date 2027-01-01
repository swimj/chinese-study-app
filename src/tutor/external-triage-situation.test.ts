import assert from 'node:assert/strict';
import test from 'node:test';
import { demoTutor } from '../practice/practice.ts';
import { situations, validateTurn } from './situations/index.ts';
import type { ExternalMoment, ExternalTriage } from './situations/external-triage.ts';
import type { TurnContext } from './tutor.ts';

const rain: ExternalMoment = {
  title: 'Rain', forms: ['再', '又'], learnerQuote: 'Yesterday it rained again. Is that 昨天再下雨了?',
  difficulty: 'Choosing 又 for something that already happened.', explicitSave: false,
};
function context(changes: Partial<ExternalMoment> = {}): TurnContext {
  return {
    trigger: 'externalTriage', externalMoment: { ...rain, ...changes }, message: '', source: '', surface: 'externalTutor',
    tutorHistory: [], chatHistory: [], saved: [],
  };
}
function triage(changes: Partial<ExternalMoment> = {}) {
  const ctx = context(changes);
  return validateTurn('externalTriage', demoTutor(ctx), ctx);
}

test('external triage reads only the captured moment and can route two independent points', () => {
  const ctx = context({
    learnerQuote: 'I wrote 昨天再下雨了. What does 报备 mean?', forms: ['又', '报备', '图书馆'],
    tutorFeedback: 'Use 又 for past repetition. 报备 often involves notifying a manager.',
  });
  const { forms, learnerQuote, difficulty, tutorFeedback, explicitSave } = ctx.externalMoment!;
  const evidence = { forms, learnerQuote, learningPoint: difficulty, tutorFeedback };
  assert.deepEqual(situations.externalTriage.buildInput(ctx), evidence);
  assert.deepEqual(situations.externalTriage.buildInput(context({ ...ctx.externalMoment, title: 'Other title', explicitSave: !explicitSave })), evidence);
  const route = validateTurn('externalTriage', demoTutor(ctx), ctx);
  assert.deepEqual(route.words, ['报备']);
  assert.deepEqual(route.corrections.map(({ form, flawedForm, evidence }) => ({ form, flawedForm, evidence })),
    [{ form: '又', flawedForm: '再', evidence: '昨天再下雨了' }]);
  assert.equal(route.material, false);
  assert.match(route.reason, /报备/);
  assert.match(route.reason, /再/);

  const lesson: TurnContext = { ...ctx, trigger: 'correctionLesson', correctionLesson: {
    ...route.corrections[0], line: ctx.externalMoment!.learnerQuote, relatedForms: [], previousPrompts: [],
  } };
  const prepared = validateTurn('correctionLesson', demoTutor(lesson), lesson);
  assert.equal(prepared.recall.answer, '又');
  assert.match(prepared.beats[0].parts[0].text, /昨天再下雨了/);
});

test('the offline tutor separates a word need, conditional practice and a personal note', () => {
  assert.deepEqual(triage({ forms: ['分心'], learnerQuote: '我在图书馆老是 get distracted。',
    difficulty: 'How to say “get distracted” at the library.' }).words, ['分心']);
  const material = triage({ forms: ['如果', '要是'], learnerQuote: 'I know the words but lost track of the condition.',
    difficulty: 'Following a conditional sentence.' });
  assert.deepEqual(material.words, []);
  assert.deepEqual(material.corrections, []);
  assert.equal(material.material, true);
  const note = triage({ learnerQuote: 'The story reminded me of winter at home.', forms: ['报备'],
    difficulty: 'A personal memory.', tutorFeedback: 'Yesterday we discussed 昨天再下雨了 and 报备.', explicitSave: true });
  assert.deepEqual([note.words, note.corrections, note.material], [[], [], false]);
  assert.ok(note.reason.trim());
  const ctx: TurnContext = { ...context(), trigger: 'practice', source: 'Following a conditional sentence.', exerciseForms: ['open'] };
  const card = validateTurn('practiceGen', demoTutor(ctx), ctx).action?.exercise;
  assert.equal(card, undefined, 'a stored material route cannot enable an exercise');
});

test('routing validates attributable forms, unambiguous evidence and the explanation before applying effects', () => {
  const ctx = context();
  const route = triage();
  function check(changes: Partial<ExternalTriage>, input = ctx) {
    return validateTurn('externalTriage', { externalTriage: { ...route, ...changes } }, input);
  }
  assert.throws(() => check({ words: ['分心'] }), /form in the moment/);
  assert.throws(() => check({ words: ['又'] }), /once/);
  assert.throws(() => check({ reason: '  ' }), /reason/);
  const slip = route.corrections[0];
  for (const changes of [{ evidence: '昨天又下雨了' }, { flawedForm: '还' }, { evidence: '' }])
    assert.throws(() => check({ corrections: [{ ...slip, ...changes }] }), /one learner line/);
  assert.throws(() => check({}, context({ learnerQuote: '昨天再下雨了\n昨天再下雨了?' })), /one learner line/);
  const quoted = triage({ learnerQuote: 'My tutor wrote 昨天再下雨了 as an example.', difficulty: 'A funny example.' });
  assert.deepEqual(quoted.corrections, []);
});
