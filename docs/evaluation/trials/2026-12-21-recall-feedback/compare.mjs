// Run from spikes/mandarin-journal at each revision. No journal or saved history.
import { pathToFileURL } from 'node:url';

if (!process.env.OPENAI_API_KEY) throw new Error('Set OPENAI_API_KEY for this paid trial');
const load = file => import(new URL(file, pathToFileURL(process.cwd() + '/')));
const { tutorTurn } = await load('tutor.ts');
const { validateTurn, promptVersions } = await load('situations/index.ts');

const cafeteria = {
  prompt: '食堂刚调整了菜单，____。', hint: 'the cafeteria manager described the change as an upgrade',
  expected: '食堂经理把这次调整说成是一次从外看不出来的全面升级',
  targets: ['全面升级'], explanation: '全面升级 describes a comprehensive upgrade.',
};
const submission = '食堂的主管把它说成升级了';
const reports = {
  prompt: '这两份报告____。', hint: 'completely unrelated',
  expected: '毫不相关', targets: ['毫不相关'], explanation: '毫不相关 rules out any connection at all.',
};
const phone = {
  prompt: '孩子该不该用手机？我觉得不能____，还得看孩子多大。', hint: 'take too absolute a view of this issue',
  expected: '把这个问题看得太绝对', targets: ['把…看得太绝对'], accepted: ['把这事看得太绝对'],
  explanation: 'Use 把…看得太绝对 to describe an overly absolute judgment.',
};
const cases = [
  ['cafeteria', cafeteria, submission, false],
  ['opened', { ...cafeteria, translation: 'The cafeteria just changed the menu, and the cafeteria manager described the change as a comprehensive upgrade you couldn’t see from the outside.' }, submission, false],
  ['tracked', reports, '毫无关系', false],
  ['meaning-only', { ...reports, targets: [], explanation: 'Say that there is no connection at all.' }, '毫无关系', true],
  ['word-order', {
    prompt: '我____这首歌。', hint: 'really like', expected: '很喜欢', targets: ['很喜欢'],
    explanation: '很 modifies 喜欢.',
  }, '喜欢很', false],
  ['direction', {
    prompt: '我们把会议____了两天。', hint: 'postponed', expected: '推迟', targets: ['推迟'],
    explanation: '推迟 moves something to a later time.',
  }, '提前', false],
  ['misuse', {
    prompt: '他____很有耐心。', hint: 'with the children', expected: '对孩子们', targets: ['对'],
    explanation: '对 introduces the people he is patient with.',
  }, '孩子们对', false],
  ['pattern', {
    prompt: 'Use the 之所以…是因为… pattern to explain that we changed the date because it was raining.',
    expected: '我们之所以改期，是因为下雨了', targets: ['之所以…是因为…'],
    explanation: 'Use the paired construction to give a reason.',
  }, '我们改期是因为下雨了', false],
  ['transfer', phone, '把事情看得太绝对', true],
  ['paraphrase', phone, '一概而论', false],
];

// Retain the SDK request and provider messages. Reuse identical settings across rows.
const send = globalThis.fetch;
let calls, previousSettings;
globalThis.fetch = async (url, init) => {
  const { input, ...settings } = JSON.parse(init.body);
  const response = await send(url, init);
  const { output, model } = await response.clone().json();
  const serialized = JSON.stringify(settings);
  calls.push({ settings: serialized === previousSettings ? undefined : settings, input, model,
    output: output?.filter(item => item.type === 'message') });
  previousSettings = serialized;
  return response;
};

for (const [id, card, message, expectCredit] of cases) {
  calls = [];
  const input = {
    trigger: 'miss', surface: 'practice', tutorHistory: [], chatHistory: [], saved: [], message,
    source: JSON.stringify({ kind: 'recall', accepted: [], ...card, source: '' }),
    retryTarget: card.expected, callbackAvailable: true, previousPrompts: [card.prompt],
  };
  const result = validateTurn('feedback', await tutorTurn(input), input);
  console.log(JSON.stringify({ id, version: promptVersions.feedback, expectCredit, calls, result }));
}
