// Run this file from spikes/mandarin-journal in each checkout to compare the actual SDK calls.
import { pathToFileURL } from 'node:url';

if (!process.env.OPENAI_API_KEY) throw new Error('Set OPENAI_API_KEY for this paid trial');
const load = file => import(new URL(file, pathToFileURL(process.cwd() + '/')));
const { tutorTurn } = await load('tutor.ts');
const { validateTurn, promptVersions } = await load('situations/index.ts');

const meeting = {
  prompt: '我们____。',
  hint: "The reason we moved the meeting online is that a few coworkers couldn't make it to the office.",
  expected: '之所以把会议改到线上，是因为有几位同事没法来办公室',
  targets: ['之所以…是因为…'],
  explanation: 'Use 之所以…是因为… to explain the reason for a decision.',
};
const typed = '之所以把会议改成线上形式是因为某些同时来不了办公室';
const phone = {
  prompt: '孩子该不该用手机？我觉得不能____，还得看孩子多大。',
  hint: 'take too absolute a view of this issue',
  expected: '把这个问题看得太绝对', accepted: ['把这事看得太绝对'],
  targets: ['把…看得太绝对'], explanation: 'Use 把…看得太绝对 to describe an overly absolute judgment.',
};
const arrival = {
  prompt: '他____了。', hint: 'called me as soon as he got home',
  expected: '一回到家就给我打电话', targets: ['一…就…'],
  explanation: 'Use 一…就… for one action immediately following another.',
};
const cases = [
  ['coworkers', meeting, typed, true],
  ['extra-le', arrival, '一到家就给我打电话了', true],
  ['target-word', { ...meeting, targets: ['同事'], explanation: 'Use 同事 to refer to coworkers.' }, typed, false],
  ['missing-part', meeting, '把会议改成线上形式是因为某些同事来不了办公室', false],
  ['wrong-part', meeting, '之所以把会议改成线上形式是应为某些同事来不了办公室', false],
  ['target-extra-le', { ...arrival, targets: ['了'], explanation: 'Practice using sentence-final 了 just once. The frame already supplies it.' }, '一到家就给我打电话了', false],
  ['target-missing-le', { prompt: '她____三本书。', hint: 'finished reading', expected: '看完了',
    targets: ['了'], explanation: 'Mark the completed action with perfective 了 after the verb.' }, '读完', false],
  ['meaning', meeting, '之所以把会议改成线上形式是因为某些同事能来办公室', false],
  ['avoidance', phone, '一概而论', false],
  ['clean', phone, '把事情看得太绝对', true],
  ['unseen', { prompt: '她____。', hint: 'would rather take the subway than drive in a traffic jam',
    expected: '宁愿坐地铁也不愿开车堵在路上', targets: ['宁愿…也不愿…'],
    explanation: 'Use 宁愿…也不愿… to express a strong preference.' }, '宁愿搭地铁也不愿开车堵在路尚', true],
];

// Keep the shared instructions, schema and settings once per situation. Each row supplies its own input.
const send = globalThis.fetch;
const shared = new Map();
let calls;
globalThis.fetch = async (url, init) => {
  const { input, ...settings } = JSON.parse(init.body);
  const response = await send(url, init);
  const { output, model } = await response.clone().json();
  calls.push({ settings, input, model, output: output?.filter(item => item.type !== 'reasoning') });
  return response;
};
async function run(id, name, fields, expectCredit) {
  calls = [];
  const input = { surface: 'practice', tutorHistory: [], chatHistory: [], saved: [], message: '', source: '', ...fields };
  const result = validateTurn(name, await tutorTurn(input), input);
  for (const call of calls) {
    const settings = JSON.stringify(call.settings);
    if (shared.get(name) === settings) delete call.settings;
    else shared.set(name, settings);
  }
  console.log(JSON.stringify({ id, version: promptVersions[name], expectCredit, calls, result }));
  return result;
}

let creditedReply;
for (const [id, card, message, credit] of cases) {
  const result = await run(id, 'feedback', { trigger: 'miss', message,
    source: JSON.stringify({ kind: 'recall', accepted: [], ...card }),
    retryTarget: card.expected, callbackAvailable: true, previousPrompts: [card.prompt] }, credit);
  if (id === 'coworkers' && result.valid_alternative) creditedReply = result.reply;
}

// The queue excludes recall. Exercise notice directly with identical feedback on both versions.
for (const [id, tutorSaid] of [
  ...(creditedReply ? [['notice-generated', creditedReply]] : []),
  ['notice-slip', '同时 should be 同事 here.'],
  ['notice-confusion', 'You mixed up 同时 (at the same time) and 同事 (coworkers). Use 同事 for the people you work with.'],
]) {
  await run(id, 'notice', { trigger: 'notice', notice: {
    kind: 'answer', text: typed, tutorSaid: meeting.expected + '\n' + tutorSaid,
    exercise: { prompt: meeting.prompt, reference: meeting.expected, explanation: meeting.explanation },
    intended: meeting.targets, knownInText: ['同时'],
  } });
}
