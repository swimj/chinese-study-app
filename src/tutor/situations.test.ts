import '../../test/enable-open-writing.ts';
import { refreshTargetRanges } from './situations/refresh.ts';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { openJournal } from '../journal.ts';
import { catalogue, demoFriend, demoTutor } from '../practice/practice.ts';
import { clozeEnglish, constructionBoundary, plainEnglish, recallFraming } from './situations/core.ts';
import { recallCueError } from './situations/recall.ts';
import { instructionsFor, promptVersions, situationFor, situations, validateTurn, type SituationName } from './situations/index.ts';
import type { TurnContext, TutorResult } from './tutor.ts';

const base: TurnContext = {
  trigger: 'ask',
  message: '只是 and 只 — what is the difference?',
  surface: 'home',
  source: '',
  tutorHistory: [],
  chatHistory: [],
  saved: [],
  lookupPractice: () => ({ pending: [], active: [], requests: [] }),
};
const open = {
  kind: 'open' as const,
  format: 'express' as const,
  prompt: 'Tell a friend you are just waiting.',
  accepted: [], choices: [],
  answer: '我只是在等。',
  explanation: '只是 frames waiting as all you are doing.',
};
const situationInput = (name: 'practiceGen', ctx: TurnContext) => situations[name].buildInput(ctx) as { allowedForms?: string[] };
const practice = { kind: 'practice' as const, title: 'Just waiting', detail: 'Scope of 只.', exercise: open };

test('saved-expression writing names the selection and leaves its sentence off the card', () => {
  const ctx: TurnContext = { ...base, trigger: 'practice', source: '做网站以前，最好先了解目标受众的需求。',
    practiceWord: { title: '受众', pinyin: '', meaning: '', example: '', translation: '' },
    openWriting: { readingRole: 'savedExpression', material: 'fresh', recentPrompts: [], preferences: [] } };
  const write = (prompt: string) => validateTurn('practiceGen', { reply: '', action: { ...practice,
    exercise: { ...open, prompt, answer: '这张海报的目标受众是附近的居民。' } } }, ctx);
  assert.throws(() => write('你想把海报给谁看？'), /Name the saved expression/);
  const task = '想想你最近看到的一张海报。它的目标受众是谁？';
  assert.throws(() => write('“' + ctx.source + '” ' + task), /Leave the saved sentence/);
  assert.throws(() => write('“' + ctx.source.slice(0, -1) + '” ' + task), /Leave the saved sentence/);
  assert.equal(write(task).action?.exercise.prompt, task);
});

test('ask requires a reply and a complete action, and owns no other effect', () => {
  const ask = { ...base };
  const request = { kind: 'practice' as const, title: '只是', detail: 'Explain scope', forms: ['只是'] };
  assert.deepEqual(validateTurn('ask', { reply: 'Noted.', action: request }, ask).action, request);
  const withForms = (forms: string[]) => validateTurn('ask', { reply: 'Noted.', action: { ...request, forms } }, ask);
  assert.deepEqual(withForms([' 只是 ', '只是']).action, request);
  assert.throws(() => withForms([' ']), /empty practice form/);
  assert.throws(() => validateTurn('ask', { reply: ' ', action: null }, ask), /no reply/);
  assert.throws(() => validateTurn('ask', { reply: 'Saved.', action: practice }, ask), /cannot include an exercise/);
  assert.equal(situations.ask.schema.safeParse({ reply: 'Ready.', action: practice }).success, false);
  assert.throws(() => validateTurn('ask', { reply: 'Saved.', action: { ...request, title: ' ' } }, ask), /incomplete action/);
  const writer = { ...base, trigger: 'practice' as const };
  assert.throws(
    () => validateTurn('practiceGen', { reply: '', action: { ...practice, exercise: { ...open, choices: ['等'] } } }, writer),
    /cannot include choices/,
  );
  const choice = { ...open, kind: 'choice' as const, accepted: [], choices: ['只', '只是', '只'], answer: '只是' };
  assert.throws(
    () => validateTurn('practiceGen', { reply: '', action: { ...practice, exercise: choice } }, writer),
    /invalid contrast/,
  );
  assert.throws(() => validateTurn('ask', { reply: 'Hi.', action: null, observation: 'x' }, ask), /Only exercise feedback/);
  assert.throws(
    () => validateTurn('ask', { reply: 'Hi.', action: null, reflection: { overview: 'x', takeaways: [] } }, ask),
    /Only reflection/,
  );
  assert.throws(
    () => validateTurn('ask', { reply: 'Hi.', wordDecision: { kind: 'clarify', question: '?', suggestions: [] } }, ask),
    /Unexpected word intake/,
  );
  assert.throws(() => validateTurn('feedback', { reply: 'Hi.' }, ask), /does not belong/);
});

test('a guided answer requires a reply and cannot produce an effect', () => {
  const ctx: TurnContext = { ...base, trigger: 'guidedAsk', captureTask: { intent: 'explain' } };
  assert.throws(() => situations.ask.buildInput({ ...ctx, trigger: 'ask' }), /Use guidedAsk/);
  assert.deepEqual(validateTurn('guidedAsk', { reply: 'Here.' }, ctx), { reply: 'Here.' });
  assert.throws(() => validateTurn('guidedAsk', { reply: ' ' }, ctx), /no reply/);
  assert.throws(() => validateTurn('guidedAsk', { reply: 'Queued.', action: practice }, ctx), /cannot change/);
});

test('a photo can introduce a word absent from the picture without authorizing any action', () => {
  const ctx: TurnContext = { ...base, trigger: 'photoExplore', image: Buffer.from('fixture'), message: '' };
  const imageEvidence = { transcription: '', description: 'A red coat in a shop window.' };
  const word = { form: '橱窗', pinyin: 'chúchuāng', meaning: 'display window', example: '看橱窗里那件大衣。',
    translation: 'Look at that coat in the window.' };
  const result = { reply: 'The shop window with the red coat is called a 橱窗.', imageEvidence, word,
    suggestion: 'How would I say “window shopping”?' };
  const validate = (turn: TutorResult) => validateTurn('photoExplore', turn, ctx);
  assert.deepEqual(validate(result), result);
  for (const bad of [{ form: '衣服' }, { example: '那件大衣很好看。' }, { meaning: ' ' }])
    assert.equal(validate({ ...result, word: { ...word, ...bad } }).word, undefined);
  const uncertain = { reply: 'I can see the bottle but can’t read the grape variety.',
    imageEvidence: { transcription: '', description: 'A bottle with a blurry label.' } };
  assert.deepEqual(validate({ ...uncertain, word: null, suggestion: null }), uncertain);
  assert.throws(() => validate({ ...result, action: practice }), /cannot change/);
  assert.throws(() => validate({ ...result, imageEvidence: undefined }));
  assert.throws(() => validate({ ...result, reply: ' ' }), /Incomplete/);
  assert.throws(() => validateTurn('ask', result, base), /Unexpected photo/);
  assert.throws(() => situations.photoExplore.buildInput(base), /requires an image/);
});

test('the offline photo example opens a word and answers a follow-up without requiring a new photo', () => {
  const ctx: TurnContext = { ...base, trigger: 'photoExplore', image: Buffer.from('fixture'), message: '' };
  const first = validateTurn('photoExplore', demoTutor(ctx), ctx);
  assert.equal(first.word?.form, '预算');
  assert.equal(first.imageEvidence.transcription, '本月预算');
  assert.ok(first.suggestion);
  const follow = { ...ctx, message: first.suggestion };
  assert.match(validateTurn('photoExplore', demoTutor(follow), follow).reply, /超过预算/);
});

test('screenshot words are grounded in the note or transcribed characters, including after clarification', () => {
  const ctx: TurnContext = { ...base, trigger: 'capture', image: Buffer.from('fixture'), message: '', source: '存款' };
  const imageEvidence = { transcription: '本月预算', description: 'A heading for 存款.' };
  const route = { kind: 'word' as const, intent: 'ask' as const, target: '预算', imageEvidence };
  assert.deepEqual(validateTurn('capture', { capture: route }, ctx), route);
  assert.deepEqual(validateTurn('capture', { capture: { ...route, intent: 'save' } }, ctx), route);
  const save = { ...route, target: '收入', intent: 'save' as const };
  assert.deepEqual(validateTurn('capture', { capture: save }, { ...ctx, message: 'Save 收入' }), save);
  assert.deepEqual(validateTurn('capture', { capture: save }, {
    ...ctx, message: 'The second one', captureFollowUp: { text: 'Save 支出 or 收入', question: 'Which one?' },
  }), save);
  const invalidTarget = { ...route, target: '存款' };
  const clarified = validateTurn('capture', { capture: invalidTarget }, { ...ctx, message: 'Save the highlighted word.' });
  assert.equal(clarified.kind, 'clarify');
  assert.deepEqual(clarified.imageEvidence, imageEvidence);
  for (const capture of [invalidTarget, { kind: 'clarify' as const, question: '', imageEvidence }])
    assert.deepEqual(validateTurn('capture', { capture }, ctx), { kind: 'tutor', imageEvidence });
  assert.equal(validateTurn('capture', { capture: route }, { ...ctx, image: undefined }).kind, 'clarify');
  assert.throws(() => validateTurn('capture', { capture: { kind: 'tutor' } }, ctx), /imageEvidence/);
  assert.throws(() => validateTurn('ask', { reply: 'Queued.', action: practice }, { ...ctx, trigger: 'ask' }), /cannot change the journal/);
});

test('feedback may be silent, may carry one nonempty observation, and rejects queue actions', () => {
  const miss = { ...base, trigger: 'miss' as const };
  assert.deepEqual(validateTurn('feedback', { reply: '', action: null }, miss), {
    reply: '', observation: null, landed: null, callback: null, retry: null, valid_alternative: null, ambiguous_cue: null,
  });
  const answer = { ...base, trigger: 'answer' as const };
  assert.equal(validateTurn('feedback', { reply: 'Clear.', observation: 'Scope.', landed: true }, answer).observation, 'Scope.');
  assert.throws(() => validateTurn('feedback', { reply: 'Clear.', observation: ' ', landed: true }, answer), /empty observation/);
  assert.throws(() => validateTurn('feedback', { reply: 'Clear.', action: practice, landed: true }, answer), /cannot change the journal/);
});

test('feedback keeps content judgments beside the exercise and can save a Mandarin distinction', () => {
  const instructions = instructionsFor('feedback');
  assert.match(instructions, /completeness, logic, persuasiveness.*reply alone/);
  const ctx: TurnContext = { ...base, trigger: 'answer', surface: 'practice',
    source: JSON.stringify({ kind: 'open', prompt: 'Describe a service and who it helps.' }),
    message: '我们提供上门维修服务。' };
  const incomplete = validateTurn('feedback', { reply: 'Who would benefit from this service?',
    landed: false, observation: null }, ctx);
  assert.ok(incomplete.reply);
  assert.equal(incomplete.observation, null);
  const wording = { ...ctx, source: JSON.stringify({ kind: 'open', prompt: 'Say you are only waiting.' }),
    message: '我只在等朋友。' };
  assert.match(validateTurn('feedback', demoTutor(wording), wording).observation!, /只是在等/);
});

test('open feedback explains a redundant question marker and edits only that marker', () => {
  const ctx: TurnContext = { ...base, trigger: 'answer', surface: 'practice',
    source: JSON.stringify({ kind: 'open', format: 'express', prompt: 'Ask to explain your idea in English first.',
      expected: '我可以先用英文说吗？' }),
    message: '我可不可以先用英文说吗？' };
  const result = validateTurn('feedback', demoTutor(ctx), ctx);
  assert.equal(result.landed, true);
  assert.match(result.reply, /可不可以 already asks a yes\/no question, so the final 吗 is redundant/);
  assert.ok(result.reply.endsWith('我可不可以先用英文说吗？ → 我可不可以先用英文说？'));

  const apt = { ...ctx, message: '我能先用英语讲一遍吗？' };
  const clean = validateTurn('feedback', demoTutor(apt), apt);
  assert.equal(clean.landed, true);
  assert.equal(clean.reply, 'Thanks for your answer.');
});

test('a callback is optional and must recall an expression the correction actually supplied', () => {
  const ctx: TurnContext = { ...base, trigger: 'answer', surface: 'practice', callbackAvailable: true,
    source: JSON.stringify({ prompt: '朋友：“你一直盯着阳台干什么呢？”', expected: '我在等麻雀过来吃鸟食。' }),
    message: '我在等鸟来喂。' };
  const corrected = { ...demoTutor(ctx), observation: 'The birds come to eat the food.' };
  assert.match(corrected.reply!, /我在等鸟来喂。 → 我在等鸟来吃。/);
  const callback = validateTurn('feedback', corrected, ctx).callback!;
  assert.ok('recall' in callback);
  assert.equal(callback.form, '过来吃');
  assert.ok('hint' in callback.recall);
  assert.equal(callback.recall.hint, 'come over and eat');
  assert.equal(callback.recall.translation, 'Dinner’s ready. Come over and eat!');
  const standalone = { ...corrected, callback: null };
  assert.equal(validateTurn('feedback', standalone, ctx).callback, null);
  const apt = { ...ctx, message: '我在等麻雀过来吃鸟食。' };
  assert.equal(validateTurn('feedback', demoTutor(apt), apt).callback, null);
  const validate = (changes: Partial<typeof callback>) => validateTurn('feedback', {
    ...corrected, callback: { ...callback, ...changes },
  }, ctx);
  const feedbackOnly = validateTurn('feedback', standalone, ctx);
  assert.deepEqual(validate({ form: '分心' }), feedbackOnly);
  assert.deepEqual(validate({ reason: ' ' }), feedbackOnly);
  assert.deepEqual(validate({ recall: { ...callback.recall, prompt: 'Dinner is ready. 过来吃！' } }), feedbackOnly);
  const copy = { ...callback.recall, prompt: '鸟____鸟食。' };
  assert.equal(validate({ recall: copy }).callback, null, 'blanking the feedback is the same scene');
  const seen = validateTurn('feedback', corrected, { ...ctx, previousPrompts: [callback.recall.prompt] });
  assert.deepEqual(seen, validateTurn('feedback', standalone, ctx), 'an already served cue leaves the feedback intact');
  assert.throws(() => validateTurn('ask', corrected, { ...ctx, trigger: 'ask' }), /Only exercise feedback/);
});

function demoRecallMiss(expected: string, answer: string, targets: string[] = []): TurnContext {
  const queued = demoTutor({ ...base, trigger: 'practice', source: expected });
  const card = queued.action?.exercise;
  assert.ok(card?.kind === 'recall' && card.answer === expected);
  return { ...base, trigger: 'miss', message: answer, retryTarget: expected, callbackAvailable: true,
    source: JSON.stringify({ kind: card.kind, prompt: card.prompt, expected, accepted: card.accepted,
      explanation: card.explanation, source: queued.action?.detail, targets }) };
}

test('offline typed recall accepts a paraphrase unless the cue asks for the pattern', () => {
  const ctx = demoRecallMiss('把这个问题看得太绝对', ' 把事情看得太绝对 ', ['把…看得太绝对']);
  assert.deepEqual(JSON.parse(ctx.source).accepted, ['把这事看得太绝对']);
  assert.equal(JSON.parse(ctx.source).prompt, '孩子该不该用手机？我觉得不能____，还得看孩子多大。');
  const valid = validateTurn('feedback', demoTutor(ctx), ctx);
  assert.equal(valid.valid_alternative?.answer, ctx.message);
  assert.match(valid.valid_alternative!.reason, /把…看得太绝对/);
  assert.equal(valid.retry, null);

  const paraphrase = { ...ctx, message: '一概而论' };
  const accepted = validateTurn('feedback', demoTutor(paraphrase), paraphrase);
  assert.equal(accepted.valid_alternative?.answer, paraphrase.message);
  assert.equal(accepted.retry, null);
  const required = { ...paraphrase, source: JSON.stringify({ ...JSON.parse(ctx.source), hint: 'Use 把…看得太绝对.' }) };
  assert.equal(validateTurn('feedback', demoTutor(required), required).valid_alternative, null);
});

test('a typed recall verdict must echo the submitted wording and never credits a choice or open answer', () => {
  const ctx = demoRecallMiss('把这个问题看得太绝对', ' 把事情看得太绝对 ', ['把…看得太绝对']);
  const proposal = demoTutor(ctx);
  assert.ok(proposal.valid_alternative);
  const edited = { ...proposal, valid_alternative: { ...proposal.valid_alternative, answer: ctx.message.trim() } };
  assert.throws(() => validateTurn('feedback', edited, ctx), /did not echo the typed recall answer/);
  const malformed = { ...proposal, valid_alternative: { answer: ctx.message, reason: ' ' } };
  assert.throws(() => validateTurn('feedback', malformed, ctx));
  assert.equal(validateTurn('feedback', { ...proposal, valid_alternative: null }, ctx).valid_alternative, null);
  const choice = { ...ctx, source: JSON.stringify({ ...JSON.parse(ctx.source), kind: 'choice' }) };
  assert.equal(validateTurn('feedback', edited, choice).valid_alternative, null);
  const open = { ...ctx, trigger: 'answer' as const };
  assert.equal(validateTurn('feedback', { ...malformed, landed: true }, open).valid_alternative, null);
});

test('an unscripted offline recall miss points back to the expression', () => {
  const ctx: TurnContext = { ...base, trigger: 'miss', message: '烘干',
    source: JSON.stringify({ kind: 'recall', prompt: 'Air-dry the laundry.', expected: '晾干',
      accepted: [], explanation: '晾干 dries something by exposing it to the air.', source: '', targets: ['晾干'] }) };
  const result = validateTurn('feedback', demoTutor(ctx), ctx);
  assert.equal(result.valid_alternative, null);
  assert.match(result.reply, /recalling “晾干”/);
  const choice = { ...ctx, source: JSON.stringify({ ...JSON.parse(ctx.source), kind: 'choice' }) };
  assert.equal(validateTurn('feedback', demoTutor(choice), choice).reply, '');
});

test('offline feedback credits equivalent wording or practises the difference in a new situation', () => {
  const equivalent = demoRecallMiss('毫无关系', '毫不相关');
  const credited = validateTurn('feedback', demoTutor(equivalent), equivalent);
  assert.equal(credited.valid_alternative?.answer, equivalent.message);
  assert.equal(credited.retry, null);
  assert.equal(credited.callback, null);

  const tracked = demoRecallMiss('毫无关系', '毫不相关', ['毫无关系']);
  assert.equal(validateTurn('feedback', demoTutor(tracked), tracked).valid_alternative?.answer, tracked.message);

  const ambiguous = demoRecallMiss('让人觉得', '让我感觉');
  const contrast = validateTurn('feedback', demoTutor(ambiguous), ambiguous);
  assert.equal(contrast.ambiguous_cue?.answer, ambiguous.message);
  assert.equal(contrast.retry?.choice, 'contrast');
  assert.ok(contrast.callback && 'recall' in contrast.callback);
  assert.equal(contrast.callback.form, ambiguous.retryTarget);
  assert.match(contrast.callback!.recall.prompt, /听去过的人说/);

  const changed = { ...ambiguous, message: '不知道' };
  assert.equal(validateTurn('feedback', demoTutor(changed), changed).retry, null);
});

test('a proposed contrast needs a usable fresh cue for the original target', () => {
  const ctx = demoRecallMiss('让人觉得', '让我感觉');
  const proposal = demoTutor(ctx);
  const callback = proposal.callback!;
  assert.ok('recall' in callback);
  for (const invalid of [
    null, { ...callback, reason: ' ' }, { ...callback, form: '让我感觉' },
    { ...callback, recall: { ...callback.recall, prompt: '让人觉得轻松。 A relaxing sight.' } },
    { ...callback, recall: { ...callback.recall, accepted: [ctx.message] } },
  ]) {
    const feedback = validateTurn('feedback', { ...proposal, callback: invalid }, ctx);
    assert.deepEqual(feedback.retry, proposal.retry, 'preserve the requested choice for the record');
    assert.equal(feedback.callback, null, 'the caller will keep the plain retry');
  }
  assert.equal(validateTurn('feedback', proposal, { ...ctx, previousPrompts: [callback.recall.prompt] }).callback, null);
  const keep = { choice: 'keep', reason: 'This cue already brings out the distinction.' } as const;
  assert.throws(() => validateTurn('feedback', { retry: keep }, ctx), /miss needs tutor feedback/);
  assert.deepEqual(validateTurn('feedback', { reply: proposal.reply, retry: keep }, ctx).retry, keep);
  assert.equal(validateTurn('feedback', { retry: keep }, { ...ctx, retryTarget: undefined }).retry, null);
  assert.equal(validateTurn('feedback', { retry: keep, landed: true }, { ...ctx, trigger: 'answer' }).retry, null);
});

test('reveals require one short hook and reject a grade, an observation, or a journal action', () => {
  const ctx: TurnContext = { ...base, trigger: 'reveal', reveal: {
    prompt: 'Grow old together: 白头____老。', expected: '偕', explanation: 'Together.', targets: ['偕'], encounter: '',
  } };
  const hook = validateTurn('reveal', demoTutor(ctx), ctx);
  assert.match(hook.reply, /white-haired/);
  assert.equal(situationFor(ctx.trigger), 'reveal');
  for (const invalid of [{}, { reply: ' ' }, { reply: 'a'.repeat(401) }])
    assert.throws(() => validateTurn('reveal', invalid, ctx), /short memory hook/);
  for (const effect of [{ landed: false }, { observation: 'Note.' }, { action: practice }])
    assert.throws(() => validateTurn('reveal', { ...hook, ...effect }, ctx));
});

test('the offline tutor has memory hooks for graded catalogue cards including caption and gloss choices', () => {
  for (const card of catalogue.filter(card => card.kind !== 'open')) {
    const ctx: TurnContext = { ...base, trigger: 'reveal', reveal: {
      prompt: card.prompt, expected: card.answer, explanation: card.explanation, targets: [], encounter: card.source,
    } };
    const { reply } = validateTurn('reveal', demoTutor(ctx), ctx);
    assert.notEqual(reply, card.answer);
    assert.notEqual(reply, card.explanation);
  }
});

test('feedback on an open answer judges whether it landed; a miss is not judged that way', () => {
  const answer = { ...base, trigger: 'answer' as const };
  assert.equal(validateTurn('feedback', { reply: 'That works.', landed: true }, answer).landed, true);
  assert.equal(validateTurn('feedback', { reply: 'A listener would hear…', landed: false }, answer).landed, false);
  assert.throws(() => validateTurn('feedback', { reply: 'Clear.' }, answer), /judges whether it landed/);
  const miss = { ...base, trigger: 'miss' as const };
  assert.throws(() => validateTurn('feedback', { reply: '', landed: false }, miss), /Only an open answer/);
  assert.throws(() => validateTurn('ask', { reply: 'Hi.', action: null, landed: true }, base), /Only exercise feedback can judge/);
});

test('recall writers share construction boundaries while only flexible formats offer standalone English', () => {
  for (const name of ['practiceGen', 'feedback', 'refresh', 'wordVariant', 'correctionLesson'] as const) {
    const instructions = instructionsFor(name);
    assert.equal(instructions.split(constructionBoundary).length, 2, name);
    assert.equal(instructions.split(clozeEnglish).length, 2, name);
    assert.match(instructions, /its own expression in the intended sense, even inside a longer answer/, name);
    assert.match(instructions, /从外看，这栋楼很普通。.*从外看不出来.*看 belongs to 看不出来/, name);
    assert.match(instructions, /one expression, never a list of answers/);
    assert.match(instructions, /blank one complete part/);
    assert.match(instructions, /把这件事看得太绝对/);
    assert.match(instructions, /weave an idiom/);
    if (name === 'correctionLesson') assert.match(instructions, /Keep both sides of a single phrase/);
    assert.doesNotMatch(instructions, /elicit the complete construction|blank out the whole pattern/);
    assert.equal(instructions.includes('producing a whole structure'), name === 'practiceGen', name);
    assert.equal(instructions.includes(recallFraming), name !== 'wordVariant' && name !== 'correctionLesson', name);
  }
});

test('recall checks individual answers without splitting punctuation in the cue or a single thought', () => {
  const cue = { prompt: 'Mild nausea; a tiny crack.', explanation: 'Degree and size.', accepted: [] };
  assert.match(recallCueError('注册、备案', cue) ?? '', /one expression/);
  assert.match(recallCueError('登记', { ...cue, accepted: ['注册、备案'] }) ?? '', /one expression/);
  assert.equal(recallCueError('登记', { ...cue, accepted: ['注册', '备案'] }), undefined);
  assert.equal(recallCueError('把姓名、地址都写清楚', cue), undefined);
  assert.equal(recallCueError('衣、食、住、行', cue), undefined);
  for (const separator of ['；', '; ', '\n']) {
    const list = '轻微的恶心感' + separator + '微小的裂纹';
    assert.match(recallCueError(list, cue) ?? '', /one expression/);
    assert.match(recallCueError('轻微', { ...cue, accepted: [list] }) ?? '', /one expression/);
  }
  for (const [form, prompt] of [
    ['锚点', 'Anchor point (figurative).'], ['围巾', 'Scarf.'], ['烛芯剪', 'Wick trimmer.'],
    ['慢慢来，别着急', 'Take your time; no rush.'],
  ]) assert.equal(recallCueError(form, { ...cue, prompt }), undefined);
  assert.equal(recallCueError('把这件事看得太绝对', { ...cue, prompt: '别____。', hint: 'take too absolute a view of this',
    translation: 'Don’t take too absolute a view of this.', accepted: ['把这事看得太绝对', '把這件事看得太絕對'] }), undefined);
});

test('typed comparisons need a cloze even when the answer is a single word', () => {
  const ctx: TurnContext = { ...base, trigger: 'practice', compareForms: ['轻微', '微小'] };
  const exercise = { kind: 'recall' as const, prompt: 'Mild.', answer: '轻微', accepted: [], choices: [],
    explanation: '轻微 describes degree.' };
  assert.throws(() => validateTurn('practiceGen', { action: { ...practice, exercise } }, ctx), /comparison recall/);
});

test('scheduled and requested demo recalls keep the construction together and concrete nouns concise', () => {
  for (const [title, meaning, prompt, hint, translation] of [
    ['被认为是', 'To be considered a …', '这部电影____中国电影史上的一部经典之作。', 'is considered', 'This film is considered a classic of Chinese cinema.'],
    ['有所', 'To some extent', '这个月的菜价____下降。', 'somewhat', 'Vegetable prices have fallen somewhat this month.'],
    ['烛芯剪', 'A tool for trimming wicks', 'Wick trimmer.'],
  ]) {
    const ask = { ...base, message: 'Queue practice for ' + title };
    const ctx: TurnContext = { ...base, trigger: 'practice', message: '', exerciseForms: ['recall'],
      practiceWord: { title, meaning, pinyin: '', example: '', translation: '' } };
    const exercise = validateTurn('practiceGen', demoTutor(ctx), ctx).action?.exercise;
    assert.equal(exercise?.kind, 'recall');
    assert.deepEqual(situations.practiceGen.schema.parse(demoTutor(ctx)).action?.exercise, exercise);
    assert.equal(exercise?.prompt, prompt);
    assert.equal('hint' in exercise ? exercise.hint : undefined, hint);
    assert.equal('translation' in exercise ? exercise.translation : undefined, translation);
    assert.equal(exercise?.answer, title);
    if (title === '被认为是') assert.deepEqual(exercise.accepted, ['被認為是', '被视为', '被視為']);
    const request = validateTurn('ask', demoTutor(ask), ask).action;
    assert.ok(request?.kind === 'practice' && request.forms.includes(title));
    const repeated = { ...ctx, previousPrompts: [prompt] };
    assert.equal(validateTurn('practiceGen', demoTutor(repeated), repeated).action, null);
  }
});

test('a shorter written alternative can fit the whole blank', () => {
  const ctx: TurnContext = { ...base, trigger: 'wordVariant', wordVariant: {
    form: '只是', gloss: 'Merely', original: { prompt: 'Just waiting.', explanation: 'Merely waiting.' }, previousPrompts: [],
  } };
  const { recall } = validateTurn('wordVariant', demoTutor(ctx), ctx);
  assert.deepEqual(recall.accepted, ['只']);
});

test('a known target cannot straddle the blank and its visible context', () => {
  const ctx: TurnContext = { ...base, trigger: 'practice', exerciseForms: ['recall'],
    practiceWord: { title: '被认为是', meaning: 'be considered', pinyin: '', example: '', translation: '' } };
  const check = (prompt: string, answer: string, accepted: string[] = []) =>
    validateTurn('practiceGen', { action: { ...practice, exercise: { kind: 'recall', choices: [],
      prompt, hint: 'is considered', translation: 'This film is considered a classic.', answer, accepted, explanation: 'Link the film to its status as a classic.' } } }, ctx);
  assert.throws(() => check('这部电影____是一部经典。', '被认为'), /outside the blank/);
  assert.throws(() => check('这部电影被____一部经典。', '认为是'), /outside the blank/);
  assert.throws(() => check('这部电影____是一部经典。', '被认为是', ['被认为']), /outside the blank/);
  check('这部电影____一部经典。', '被认为是', ['被認為是']);
});

test('writers receive the plan separately from the encounter, slip note and examples to avoid', () => {
  const writer = { focus: 'An event happened again', earlierTeaching: 'Use 又 for a completed repeat.' };
  const previousPrompts = ['他今天____迟到了。'];
  const taughtWith = ['我们又见面了。'];
  const target = { form: '又', pinyin: 'yòu', gloss: 'again', encounter: '外面又下雨了。' };
  const ctx = { ...base, writer, previousPrompts, taughtWith, source: 'unused context' };
  assert.deepEqual(situations.teach.buildInput({ ...ctx, trigger: 'teach', teach: target }),
    { trigger: 'teach', target, ...writer });
  const refresh = { ...target, previousPrompts, taughtWith };
  assert.deepEqual(situations.refresh.buildInput({ ...ctx, trigger: 'refresh', refresh }), { target: refresh, ...writer });
  const slip = { form: target.form, relatedForms: ['再'], line: '昨天再下雨了。', flawedForm: '再',
    note: 'Talking about yesterday.', previousPrompts };
  assert.deepEqual(situations.correctionLesson.buildInput({ ...ctx, trigger: 'correctionLesson', correctionLesson: slip }),
    { target: slip, ...writer });
  const exercise = situations.practiceGen.buildInput({ ...ctx, trigger: 'practice', source: target.encounter,
    practiceWord: { title: target.form, pinyin: target.pinyin, meaning: target.gloss, example: '', translation: '' } });
  assert.equal(exercise.encounter, target.encounter);
  assert.equal(exercise.focus, writer.focus);
  assert.equal(exercise.earlierTeaching, writer.earlierTeaching);
  assert.deepEqual(exercise.taughtWith, taughtWith);
  assert.deepEqual(exercise.previousPrompts, previousPrompts);
});

test('practice generation keeps to the forms its purpose allows', () => {
  const recallOnly = { ...base, trigger: 'practice' as const, exerciseForms: ['recall' as const] };
  const recall = { ...open, kind: 'recall' as const, prompt: 'Just; merely.', answer: '只是' };
  assert.equal(validateTurn('practiceGen', { reply: '', action: { ...practice, exercise: recall } }, recallOnly).action?.exercise?.kind, 'recall');
  assert.throws(() => validateTurn('practiceGen', { reply: '', action: practice }, recallOnly), /cannot take the open form/);
  const choice = { ...open, kind: 'choice' as const, prompt: '我＿＿在等人。', choices: ['只是', '才刚'], answer: '只是' };
  assert.throws(() => validateTurn('practiceGen', { reply: '', action: { ...practice, exercise: choice } }, recallOnly), /cannot take the choice form/);
  const confused = { ...recallOnly, exerciseForms: ['recall' as const, 'choice' as const] };
  assert.equal(validateTurn('practiceGen', { reply: '', action: { ...practice, exercise: choice } }, confused).action?.exercise?.kind, 'choice');
  assert.equal(JSON.stringify(situationInput('practiceGen', confused).allowedForms), '["recall","choice"]');
});

test('a new open card needs a known format, chosen freely unless the comparison requests one', () => {
  const ctx: TurnContext = { ...base, trigger: 'practice', exerciseForms: ['open'] };
  for (const format of ['question', 'express', 'revise'] as const) {
    const action = { ...practice, exercise: { ...open, format } };
    const result = { action, reply: '' };
    assert.deepEqual(validateTurn('practiceGen', situations.practiceGen.schema.parse(result), ctx).action, action);
    const comparison = { ...ctx, requestedOpenFormat: format };
    assert.equal(situations.practiceGen.buildInput(comparison).requestedOpenFormat, format);
    assert.deepEqual(validateTurn('practiceGen', result, comparison).action, action);
  }
  for (const format of [undefined, null, 'translate']) {
    const action = { ...practice, exercise: { ...open, format } };
    assert.equal(situations.practiceGen.schema.safeParse({ action, reply: '' }).success, false);
  }
  assert.throws(() => validateTurn('practiceGen', { action: practice }, { ...ctx, requestedOpenFormat: 'revise' }), /revise/);
});

test('each situation with learner-facing English gets the rule once and a version in Model activity', () => {
  const internal = new Set<SituationName>(['admit', 'topicPreference']);
  for (const name of Object.keys(situations) as SituationName[]) {
    const copies = instructionsFor(name).split(plainEnglish).length - 1;
    assert.equal(copies, internal.has(name) ? 0 : 1, name);
    if (!internal.has(name)) assert.match(promptVersions[name], /-v\d+$/, name);
  }
});

test('graded card explanations and miss feedback keep comparisons in the current encounter', () => {
  for (const name of ['practiceGen', 'refresh'] as const) {
    const instructions = instructionsFor(name);
    assert.match(instructions, /expected form or an accepted form fits this card's cue/);
    assert.match(instructions, /leave comparisons with possible wrong answers to feedback on the actual attempt/);
    assert.match(instructions, /explicit callback naming that moment.*Last time you tried/);
  }
  const onMiss = instructionsFor('feedback').split('On answer')[0]!;
  assert.match(onMiss, /this card's cue, its expected and accepted forms, and the learner's current answer/);
  assert.match(onMiss, /Only contrast an alternative the learner actually typed or chose on this card/);
  assert.match(onMiss, /explicit callback naming that moment.*Last time you tried/);
});

test('offline miss feedback distinguishes this answer from alternatives in the card’s history', () => {
  const miss: TurnContext = { ...base, trigger: 'miss', message: '修理', source: JSON.stringify({
    prompt: 'Restore damaged data.', expected: '修复', source: 'In earlier practice you tried 分心.',
  }) };
  assert.match(demoTutor(miss).reply!, /修理电脑/);
  assert.doesNotMatch(demoTutor({ ...miss, message: '不知道' }).reply!, /修理|分心/);
  assert.equal(demoTutor({ ...miss, source: JSON.stringify({
    prompt: 'An exclamation of surprise.', expected: '我勒个去', source: 'You once tried 修理.',
  }) }).reply, '');
});

test('practice generation returns at most one complete practice action', () => {
  const ctx = { ...base, trigger: 'practice' as const };
  assert.deepEqual(validateTurn('practiceGen', { reply: '', action: null }, ctx), { reply: '', action: null });
  assert.equal(validateTurn('practiceGen', { reply: '', action: practice }, ctx).action, practice);
  assert.throws(
    () => validateTurn('practiceGen', { reply: '', action: { kind: 'stash', title: '只', detail: 'only' } }, ctx),
    /no practice/,
  );
  assert.throws(
    () => validateTurn('practiceGen', { reply: '', action: { ...practice, exercise: { ...open, explanation: '' } } }, ctx),
    /incomplete exercise/,
  );
});

test('a reflection must anchor each takeaway to an exact quote from a learner line', () => {
  const ctx = {
    ...base,
    trigger: 'reflect' as const,
    reflectionTurns: [
      { id: 'a', role: 'user' as const, text: '我在等着鸟来喂。' },
      { id: 'b', role: 'assistant' as const, text: '鸟来吃鸟食吗？' },
    ],
  };
  const anchored = { overview: 'Birds.', takeaways: [{ messageId: 'a', quote: '鸟来喂', text: 'Who feeds whom?' }] };
  assert.deepEqual(validateTurn('reflect', { reply: 'Birds.', action: null, reflection: anchored }, ctx), {
    reflection: anchored,
  });
  for (const takeaway of [
    { messageId: 'b', quote: '鸟食', text: 'Partner line.' },
    { messageId: 'a', quote: '鸟来吃', text: 'Not a quote.' },
    { messageId: 'a', quote: '鸟来喂', text: ' ' },
  ])
    assert.throws(
      () => validateTurn('reflect', { reflection: { overview: 'Birds.', takeaways: [takeaway] } }, ctx),
      /anchored/,
    );
  assert.throws(() => validateTurn('reflect', { reflection: { overview: ' ', takeaways: [] } }, ctx), /overview/);
  assert.throws(() => validateTurn('reflect', { reply: 'Birds.' }, ctx), /overview/);
});

test('word intake returns exactly one decision for the domain validator', () => {
  const ctx = { ...base, trigger: 'wordIntake' as const };
  const wordDecision = { kind: 'clarify' as const, question: 'Study 蜘蛛?', suggestions: ['蜘蛛'] };
  assert.deepEqual(validateTurn('wordIntake', { reply: '', action: null, wordDecision }, ctx), { wordDecision });
  assert.throws(() => validateTurn('wordIntake', { reply: '' }, ctx), /one word intake decision/);
  assert.throws(() => validateTurn('wordIntake', { wordDecision, action: practice }, ctx), /cannot change the journal/);
});

test('the offline demo tutor satisfies each situation it answers', () => {
  const reflectionTurns = [
    { id: 'one', role: 'user' as const, text: '我在等着鸟来喂。' },
    { id: 'two', role: 'assistant' as const, text: '在家容易分心吗？' },
    { id: 'three', role: 'user' as const, text: '只在等，好像有点儿不对？' },
  ];
  const inputs: TurnContext[] = [
    { ...base },
    { ...base, message: 'Please save 只是 for study.' },
    { ...base, message: 'Note to self: listen for 只是.' },
    { ...base, message: 'Can you queue an exercise about 只是?' },
    { ...base, message: 'Did you queue the exercise about 只是?' },
    { ...base, message: 'Something without an offline example' },
    { ...base, trigger: 'reflect', reflectionTurns },
    { ...base, trigger: 'practice', source: '等着鸟来喂', surface: 'Daily mix' },
    { ...base, trigger: 'practice', surface: 'Daily mix' },
    { ...base, trigger: 'answer', source: 'Expressing only', message: '我只在等' },
    { ...base, trigger: 'miss', source: JSON.stringify({ expected: '修复' }), message: '修理' },
    { ...base, trigger: 'miss', source: JSON.stringify({ expected: '只是' }), message: '不知道' },
  ];
  for (const input of inputs) validateTurn(situationFor(input.trigger), demoTutor(input), input);
});

test('demo and live results pass the same validation before the journal applies anything', async () => {
  let reply: TutorResult = { reply: '', action: null };
  const j = openJournal(':memory:', {
    mode: 'demo',
    tutor: async (ctx) => ctx.trigger === 'practice' ? { action: practice } : (ctx.trigger === 'ask' || ctx.trigger === 'answer' ? reply : demoTutor(ctx)),
    friend: async (ctx) => demoFriend(ctx),
  });
  try {
    const ask = { type: 'tutor' as const, surface: 'home', source: '', message: 'What does 只是 mean?' };
    // An empty reply no longer leaves an unanswered learner message.
    await assert.rejects(j.act({ ...ask, id: randomUUID() }), /no reply/);
    assert.equal(j.get().tutor.length, 0);
    reply = { reply: 'It frames the activity.', action: { ...practice, exercise: { ...open, prompt: ' ' } } };
    await assert.rejects(j.act({ ...ask, id: randomUUID() }), /cannot include an exercise/);
    assert.deepEqual([j.get().tutor.length, j.get().activity.length], [0, 0]);
    reply = { reply: 'Noted.', action: { kind: 'practice', title: 'Waiting', detail: 'Explain waiting', forms: [] } };
    await j.act({ ...ask, id: randomUUID() });
    assert.equal(j.get().tutor.length, 2);
    await j.curate();
    // A feedback turn that tries to queue practice is refused; the attempt still records.
    reply = { reply: 'Nice.', action: { ...practice, exercise: { ...open, prompt: 'Another prompt' } } };
    const started = await j.act({ id: randomUUID(), type: 'practice', mode: 'Daily mix' });
    const cardId = started.practice.card!.id;
    const answered = await j.act({ id: randomUUID(), type: 'answer', cardId, answer: '我只是在等。' });
    assert.match(answered.notice, /feedback is unavailable/);
    assert.equal(answered.attempts.length, 1);
    assert.equal(answered.activity.filter((row) => row.text.startsWith('Requested')).length, 1);
  } finally {
    j.close();
  }
});

test('teaching opens with a scene, returns 1–8 unique beats, keeps the first Chinese sentence apart from its translation, and owns no other effect', () => {
  const teach: TurnContext = { ...base, trigger: 'teach', teach: { form: '分心', pinyin: 'fēnxīn', gloss: 'Be distracted.' } };
  const sentence = { kind: 'chinese' as const, text: '手机一响，我就容易分心。', pinyin: 'Shǒujī yì xiǎng, wǒ jiù róngyì fēnxīn.' };
  const translation = { kind: 'translation' as const, text: 'I get distracted easily when my phone rings.', pinyin: null };
  const beats = [
    { id: 'a', parts: [{ kind: 'text' as const, text: 'Your phone lights up on the desk.', pinyin: 'fēnxīn' }] },
    { id: 'b', parts: [sentence] },
    { id: 'c', parts: [translation, { kind: 'chinese' as const, text: '我又分心了。', pinyin: ' ' }, { ...translation, text: 'I got distracted again.' }] },
  ];
  assert.deepEqual(validateTurn('teach', { beats }, teach).beats, [
    { id: 'a', parts: [{ kind: 'text', text: 'Your phone lights up on the desk.' }] },
    { id: 'b', parts: [sentence] },
    { id: 'c', parts: [{ kind: 'translation', text: translation.text }, { kind: 'chinese', text: '我又分心了。' }, { kind: 'translation', text: 'I got distracted again.' }] },
  ]);
  assert.throws(() => validateTurn('teach', { beats: [] }, teach), /1–8 beats/);
  const definitionFirst = { id: 'n', parts: [{ kind: 'note' as const, text: '分心 is attention pulled away.', pinyin: null }] };
  assert.throws(() => validateTurn('teach', { beats: [definitionFirst, ...beats.slice(1)] }, teach), /opens with a scene/);
  const many = Array.from({ length: 9 }, (_, i) => ({ id: 'b' + i, parts: [{ kind: 'text' as const, text: 'More.' }] }));
  assert.throws(() => validateTurn('teach', { beats: many }, teach), /1–8 beats/);
  assert.throws(() => validateTurn('teach', { beats: [beats[0], { ...beats[1], id: 'a' }] }, teach), /unique/);
  assert.throws(() => validateTurn('teach', { beats: [{ id: 'a', parts: [] }] }, teach), /no parts/);
  assert.throws(() => validateTurn('teach', { beats: [{ id: 'a', parts: [{ kind: 'text', text: ' ' }] }] }, teach), /empty/);
  assert.throws(() => validateTurn('teach', { beats: [{ id: 'a', parts: [sentence, translation] }] }, teach), /separate beats/);
  assert.throws(() => validateTurn('teach', { beats: [{ id: 'a', parts: [translation] }] }, teach), /Chinese sentence before/);
  assert.throws(() => validateTurn('teach', { beats, reply: 'Here is the word.' }, teach), /only through its beats/);
  assert.throws(() => validateTurn('teach', { beats, action: practice }, teach), /cannot change/);
  assert.throws(() => validateTurn('feedback', { reply: 'Ok.', beats }, { ...base, trigger: 'answer' }), /Only teaching/);
  assert.equal(situationFor('teach'), 'teach');
});

test('offline teaching opens with a scene for the fixture words and falls back to a generic introduction', () => {
  const forms: [string, string | null, string | null][] = [
    ['透透气', 'tòu tou qì', 'Get some air.'],
    ['报备', 'bàobèi', 'Notify someone for the record.'],
    ['分心', 'fēnxīn', 'Be distracted.'],
    ['鸟食', 'niǎoshí', 'Bird food.'],
    ['蜘蛛', null, null],
  ];
  for (const [form, pinyin, gloss] of forms) {
    const ctx: TurnContext = { ...base, trigger: 'teach', teach: { form, pinyin, gloss } };
    const { beats } = validateTurn('teach', demoTutor(ctx), ctx);
    assert.ok(beats.some((b) => b.parts.some((p) => p.text.includes(form))), form + ' is named');
    assert.equal(beats[0].parts[0].kind, 'text', form + ' opens with a scene');
  }
  const ctx: TurnContext = {
    ...base,
    trigger: 'teach',
    teach: { form: '蜘蛛', pinyin: 'zhīzhū', gloss: 'Spider.', savedExample: { text: '墙上有一只蜘蛛。', translation: 'There is a spider on the wall.' } },
  };
  const { beats } = validateTurn('teach', demoTutor(ctx), ctx);
  assert.deepEqual(beats.map((b) => b.parts[0].kind), ['text', 'chinese', 'translation', 'note']);
  // The saved example has no sentence reading. The headword's pinyin belongs to the word alone.
  assert.deepEqual(beats[1].parts[0], { kind: 'chinese', text: '墙上有一只蜘蛛。' });
});

test('a correction cloze must leave the missed 是 for the learner to supply', () => {
  const ctx: TurnContext = { ...base, trigger: 'correctionLesson', correctionLesson: {
    form: '被认为是', line: '会被认为荣誉', flawedForm: '被认为荣誉', relatedForms: [], note: 'An honor.', previousPrompts: [],
  } };
  const lesson = { quote: '会被认为荣誉', meaning: 'It would be an honor.', change: 'Use 是 before the noun phrase.',
    corrected: '这会被认为是一种荣誉。', contrast: null };
  const recall = { prompt: '这部电影____是一部经典。', hint: 'is considered', translation: 'This film is considered a classic.', answer: '被认为',
    accepted: [], explanation: 'The film is regarded as a classic.' };
  assert.throws(() => validateTurn('correctionLesson', { correctionLesson: { ...lesson, recall } }, ctx), /outside the blank/);
});

test('a correction can teach the simpler verb or show a separable expression in context', () => {
  const line = '公司又有了五千元的欠钱。';
  const ctx: TurnContext = { ...base, trigger: 'correctionLesson', correctionLesson: {
    line, flawedForm: '有了五千元的欠钱', form: '欠钱', relatedForms: ['欠'], note: 'Use a verb.', previousPrompts: [],
  } };
  assert.match(instructionsFor('correctionLesson'), /name and explain the wording actually used in corrected/);
  for (const [change, corrected] of [
    ['Use 欠 before the amount.', '公司又欠了五千元。'],
    ['Use 欠钱 as a verb. Put 了 after 欠.', '公司又欠了钱，这次是五千元。'],
  ]) {
    const { beats } = validateTurn('correctionLesson', { correctionLesson: {
      quote: line, meaning: 'You mean the company owes another five thousand yuan.', change, corrected, contrast: null,
      recall: { prompt: '他到处借款，现在还____。', hint: 'owes money', translation: 'He borrowed widely and still owes money.',
        answer: '欠钱', accepted: [], explanation: '欠钱 means to owe money.' },
    } }, ctx);
    assert.deepEqual(beats[1].parts, [{ kind: 'text', text: change }, { kind: 'chinese', text: corrected }]);
  }
});

test('a correction recall can leave one clause visible while testing the missed connector', () => {
  const ctx: TurnContext = { ...base, trigger: 'correctionLesson', correctionLesson: {
    form: '之所以…是因为…', line: '我之所以没来，所以我病了。', flawedForm: '所以我病了',
    relatedForms: [], note: 'Introduce the reason.', previousPrompts: [],
  } };
  const check = (prompt: string, answer: string) => validateTurn('correctionLesson', { correctionLesson: {
    quote: ctx.correctionLesson!.line, meaning: 'You were sick.', change: 'Introduce the reason with 是因为.',
    corrected: '我之所以没来，是因为我病了。', contrast: null,
    recall: { prompt, answer, hint: 'is because', translation: 'We moved because the rent went up.',
      accepted: [], explanation: 'The second clause gives the reason.' },
  } }, ctx);
  assert.equal(check('我们之所以搬家，____房租涨了。', '是因为').recall.answer, '是因为');
  assert.throws(() => check('我们之所以____，是因为房租涨了。', '搬家'), /noticed construction/);
  assert.throws(() => check('我们之所以搬家，是____房租涨了。', '因为'), /noticed construction/);
  assert.throws(() => check('我们搬家，____房租涨了。', '是因为'), /noticed construction/);
});

test('correction teaching quotes the actual slip and checks the concrete phrase in a different situation', () => {
  const target = {
    form: '把…看得太绝对', relatedForms: ['看待'], line: '下乡这个事情并不能看待得那么绝对。',
    flawedForm: '看待得那么绝对', note: 'The speaker wanted room for nuance.', previousPrompts: [],
  };
  const ctx: TurnContext = { ...base, trigger: 'correctionLesson', correctionLesson: target };
  assert.deepEqual(situations.correctionLesson.buildInput(ctx), { target });
  const pair = demoTutor(ctx).correctionLesson!;
  const validate = (changes: Partial<typeof pair>) =>
    validateTurn('correctionLesson', { correctionLesson: { ...pair, ...changes } }, ctx);
  const { beats, recall } = validate({});
  assert.ok(beats[0].parts.some(part => part.text.includes(target.flawedForm)));
  assert.deepEqual(beats.slice(1), [
    { id: 'the-change', parts: [
      { kind: 'text', text: pair.change },
      { kind: 'chinese', text: '我觉得不能把下乡这件事看得太绝对。' },
    ] },
    { id: 'contrast', parts: [
      { kind: 'text', text: pair.contrast!.role },
      { kind: 'chinese', text: '你怎么看待下乡这件事？' },
      { kind: 'translation', text: pair.contrast!.meaning },
    ] },
  ]);
  assert.deepEqual(validate({ contrast: null }).beats, beats.slice(0, 2));
  assert.throws(() => validate({ contrast: { ...pair.contrast!, role: ' ' } }), /role/);
  const unframed = { sentence: pair.contrast!.sentence, meaning: pair.contrast!.meaning };
  assert.equal(situations.correctionLesson.schema.safeParse({ correctionLesson: { ...pair, contrast: unframed } }).success, false);
  assert.equal(recall.answer, '把这件事看得太绝对');
  assert.match(recall.prompt, /孩子/);
  assert.equal(recall.hint, 'take too absolute a view of this issue');
  assert.match(recall.translation, /Should children use phones/);
  for (const quote of ['下乡这件事不能看待得那么绝对', '下乡这个事情'])
    assert.throws(() => validate({ quote }), /must quote/);
  assert.throws(() => validate({ recall: { ...recall, answer: target.form } }), /actual words/);
  assert.throws(() => validate({ recall: { ...recall, prompt: 'What would you tell the parents?' } }), /Mandarin cloze/);
  const copied = { ...recall, answer: '把下乡这件事看得太绝对', prompt: '我觉得不能____。' };
  assert.throws(() => validate({ recall: copied }), /fresh situation/);
  const short = { ...recall, prompt: '你____？' };
  assert.equal(validate({ recall: short }).recall.prompt, short.prompt);
  const comparison = { ...recall, prompt: '你怎么____下乡这件事？' };
  assert.throws(() => validate({ recall: comparison }), /fresh situation/);
  assert.throws(() => validateTurn('ask', { reply: 'OK', correctionLesson: pair }, base), /Only correction teaching/);
});

test('a correction recall avoids the comparison even when the blank hides the contrasting word', () => {
  const ctx: TurnContext = { ...base, trigger: 'correctionLesson', correctionLesson: {
    form: '又', relatedForms: ['再'], line: '昨天再下雨了。', flawedForm: '再',
    note: 'The rain had already returned.', previousPrompts: [],
  } };
  const pair = demoTutor(ctx).correctionLesson!;
  const validate = (prompt: string) => validateTurn('correctionLesson', {
    correctionLesson: { ...pair, recall: { ...pair.recall, prompt } },
  }, ctx);
  assert.equal(validate(pair.recall.prompt).recall.answer, '又');
  for (const prompt of [
    '要是明天再下雨，我们就待在家里。今天它____坏了。',
    '要是明天____下雨，我们就待在家里。',
    '先看看天气预报。要是明天____下雨，我们就待在家里。',
  ]) assert.throws(() => validate(prompt), /fresh situation/);

  const instructions = instructionsFor('correctionLesson');
  assert.match(instructions, /Avoid the contrast’s scenario and register/);
  assert.match(instructions, /If the contrast would also be a natural response, change the situation/);
});

test('refresh generates a self-contained pair, passes only its target material and owns no other effects', () => {
  const target = {
    form: '分心', pinyin: 'fēn xīn', gloss: 'Get distracted.', encounter: '今天我去图书馆学习，可是我老是 get distracted。',
    savedExample: { text: '我在家容易分心。', translation: 'I get distracted easily at home.' },
    taughtWith: ['手机一响，我就容易分心。'], previousPrompts: ['Get distracted in class.'],
  };
  const ctx: TurnContext = { ...base, trigger: 'refresh', refresh: target };
  assert.equal(situationFor(ctx.trigger), 'refresh');
  assert.deepEqual(situations.refresh.buildInput(ctx), { target });
  const pair = validateTurn('refresh', demoTutor(ctx), ctx).refresh;
  assert.ok('hint' in pair.recall);
  assert.equal(pair.recall.hint, 'get distracted');
  assert.equal(pair.recall.translation, 'Don’t tell me jokes while I’m driving. I’ll get distracted.');
  assert.match(pair.sentence, /分心/);
  assert.match(pair.note, /^分心 \(fēnxīn\)/);
  assert.throws(() => validateTurn('refresh', { refresh: pair, reply: 'Hi' }, ctx), /only through/);
  assert.throws(() => validateTurn('refresh', { refresh: pair, action: practice }, ctx), /cannot change the journal/);
  assert.throws(() => validateTurn('ask', { reply: 'Yes.', refresh: pair }, base), /Only a refresh/);
  const validate = (changes: Partial<typeof pair>) => validateTurn('refresh', { refresh: { ...pair, ...changes } }, ctx);
  for (const sentence of ['分心。', '我在开车。', pair.sentence + ' 他忘了台词。', 'This performance made me 分心.'])
    assert.throws(() => validate({ sentence }), /one Mandarin sentence/);
  for (const sentence of [target.taughtWith[0], target.savedExample.text])
    assert.throws(() => validate({ sentence }), /fresh situations/);
  for (const note of ['Just an explanation.', '分心 (fēnxīn)', '分心 means to lose focus.', '分心 (fēnxīn) means to lose focus.\nMore teaching.'])
    assert.throws(() => validate({ note }), /brief note/);
  assert.throws(() => validate({ note: '分心 (fēnxīng) means to lose focus.' }), /saved reading/);
  for (const hint of ['The verb is 分心.', 'Lose focus (fēn xīn).', 'Get distracted (fenxin).'])
    assert.throws(() => validate({ recall: { ...pair.recall, hint } }), /gives away/);
  for (const prompt of ['开车时会__。', '____ … ____: lose focus.'])
    assert.throws(() => validate({ recall: { ...pair.recall, prompt } }), /one blank/);
  for (const prompt of [pair.sentence.replace('分心', '____'), target.savedExample.text.replace('分心', '____')])
    assert.throws(() => validate({ recall: { ...pair.recall, prompt } }), /fresh situations/);
  for (const field of ['hint', 'translation'])
    assert.throws(() => validate({ recall: { ...pair.recall, [field]: target.previousPrompts[0] } }), /fresh situations/);
});

test('a refresh highlights each written use, including a separated verb after a supplementary character', () => {
  const sentence = '𠮷说见面容易，见了面才知道。';
  assert.deepEqual(refreshTargetRanges(sentence, '见面'), [{ start: 3, end: 5 }, { start: 8, end: 11 }]);
});

test('an opening can show the saved expression in a naturally separated use', () => {
  const ctx: TurnContext = { ...base, trigger: 'refresh', refresh: {
    form: '见面', pinyin: 'jiàn miàn', gloss: 'Meet in person.', taughtWith: [], previousPrompts: [],
  } };
  const pair = { sentence: '我们昨天终于见了面。', note: '见面 (jiànmiàn) means to meet in person.',
    recall: { prompt: '我们改天____聊吧。', hint: 'meet up', translation: 'Let’s meet up to talk another day.', accepted: ['見面'], explanation: '见面聊 means to meet up and talk.' } };
  assert.deepEqual(validateTurn('refresh', { refresh: pair }, ctx).refresh, pair);
  const prompt = pair.recall.prompt + ' Also written 見面.';
  assert.throws(() => validateTurn('refresh', { refresh: { ...pair, recall: { ...pair.recall, prompt } } }, ctx), /gives away/);
});

test('offline refresh pairs cover the fixture senses and leave repeated or unsupported content unavailable', () => {
  for (const [form, gloss] of [
    ['分心', 'Be distracted.'], ['鸟食', 'Bird food.'], ['透透气', 'Get some air.'],
    ['报备', 'Notify someone for the record.'], ['挪', 'Move something to another spot.'],
  ]) {
    const target = { form, gloss, pinyin: null, taughtWith: [], previousPrompts: [] };
    const ctx: TurnContext = { ...base, trigger: 'refresh', refresh: target };
    const pair = validateTurn('refresh', demoTutor(ctx), ctx).refresh;
    for (const prior of [{ taughtWith: [pair.sentence] }, { previousPrompts: [pair.recall.prompt] }, { encounter: 'They wrote: ' + pair.sentence }])
      assert.throws(() => demoTutor({ ...ctx, refresh: { ...target, ...prior } }), /No fresh offline pair/);
  }
  for (const [form, gloss] of [['行', 'A line of work.'], ['挪', 'Misappropriate funds.']])
    assert.throws(() => demoTutor({ ...base, trigger: 'refresh', refresh: { form, gloss, pinyin: null, taughtWith: [], previousPrompts: [] } }), /No fresh offline pair/);
});

test('new clozes require both English fields and protect the answer, its reading and accepted forms', () => {
  const exercise = {
    kind: 'recall' as const, prompt: '这部电影____一部经典。', hint: 'is considered',
    translation: 'This film is considered a classic.', answer: '被认为是',
    accepted: ['被视为'], explanation: '是 connects the description to the film.', choices: [],
  };
  const check = (patch: Partial<typeof exercise>) =>
    validateTurn('practiceGen', { reply: '', action: { ...practice, exercise: { ...exercise, ...patch } } }, { ...base, trigger: 'practice' });
  check({});
  assert.throws(() => check({ hint: undefined, translation: undefined, prompt: exercise.prompt + ' A classic.' }), /separate/);
  for (const field of ['hint', 'translation']) {
    for (const leak of ['被认为是', '被视为', 'bèi rèn wéi shì', 'bei ren wei shi', 'beirenweishi', 'bei4 shi4 wei2', 'bèi shì wéi'])
      assert.throws(() => check({ [field]: 'is considered (' + leak + ')' }), /gives away/);
    for (const value of ['', '   ', '____ once']) assert.throws(() => check({ [field]: value }), /separate/);
  }
  assert.throws(() => check({ prompt: '这部电影____一部经典，另一部也被视为经典。' }), /gives away/);
  assert.throws(() => check({ prompt: '我____看看。', answer: '只是', accepted: ['只'], hint: 'just (zhǐ)' }), /reading/);
});

test('English words spelled like a single pinyin syllable pass unless the cue supplies a tone', () => {
  for (const { form, marked, numbered, ...cue } of [
    { form: '有', marked: 'yǒu', numbered: 'you3', prompt: '你____时间吗？', hint: 'you have', translation: 'Do you have time?' },
    { form: '和', marked: 'hé', numbered: 'he2', prompt: '他____我都去。', hint: 'he and I', translation: 'He and I are both going.' },
    { form: '安', marked: 'ān', numbered: 'an1', prompt: '我想____个门铃。', hint: 'install an electric doorbell', translation: 'I want to install an electric doorbell.' },
  ]) {
    const recall = { ...cue, accepted: [], explanation: cue.hint };
    assert.equal(recallCueError(form, recall), undefined);
    assert.equal(recallCueError(form, recall, form, marked), undefined);
    for (const field of ['hint', 'translation'] as const) {
      for (const leak of [marked, numbered])
        assert.match(recallCueError(form, { ...recall, [field]: cue[field] + ' (' + leak + ')' }) ?? '', /reading/);
    }
  }
});

test('whitespace around an accepted answer does not turn an English word into a reading', () => {
  const recall = { prompt: '我想____个门铃。', hint: 'install an electric doorbell', translation: 'I want to install an electric doorbell.',
    accepted: [' 安 '], explanation: '安 and 装 both work here.' };
  assert.equal(recallCueError('装', recall), undefined);
  assert.match(recallCueError('装', { ...recall, hint: 'install (ān)' }) ?? '', /reading/);
});

test('adjacent English words can coincide with a complete reading', () => {
  const recall = { prompt: '我给你找了一间____的屋子。', hint: 'dimly lit', translation: 'I found you an unusually dark room.',
    accepted: [], explanation: '幽暗 describes the dim light.' };
  assert.equal(recallCueError('幽暗', recall), undefined);
  for (const leak of ['yōu àn', 'you1 an4', 'youan', 'you’an'])
    assert.match(recallCueError('幽暗', { ...recall, translation: recall.translation + ' (' + leak + ')' }) ?? '', /reading/);
});

test('recall and choice reject a copied clause inside one cue, allowing ordinary repetition', () => {
  const prompt = '你能替我上明天的晚班吗？你能替我上明天的晚班吗？不帮就是不够朋友。这是在____。';
  const cue = { prompt, hint: 'guilt-tripping', translation: 'This is guilt-tripping.', explanation: 'Pressure.', accepted: [] };
  assert.match(recallCueError('道德绑架', cue) ?? '', /repeats a passage/);
  assert.throws(() => validateTurn('practiceGen', { action: { kind: 'practice', title: 'Pressure', detail: 'Pick one.',
    exercise: { ...cue, kind: 'choice', choices: ['请求', '道德绑架'], answer: '道德绑架' } } },
  { ...base, trigger: 'practice' }), /repeats a passage/);
  for (const natural of ['小明想试一试，小明说他会越来越____。', '试一试，再试一试，总会____的。'])
    assert.equal(recallCueError('熟练', { ...cue, prompt: natural }), undefined);
});
