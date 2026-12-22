// Run from each revision's spikes/mandarin-journal. Paid SDK requests, no journal.
import { pathToFileURL } from 'node:url';

if (!process.env.OPENAI_API_KEY) throw new Error('Set OPENAI_API_KEY for this paid trial');
const load = file => import(new URL(file, pathToFileURL(process.cwd() + '/')));
const { tutorTurn } = await load('tutor.ts');
const { validateTurn, promptVersions, situationFor } = await load('situations/index.ts');

function miss(prompt, hint, expected, message, explanation, target = expected) {
  return {
    trigger: 'miss', message, retryTarget: expected, callbackAvailable: true, partsAvailable: true,
    previousPrompts: [prompt],
    source: JSON.stringify({ kind: 'recall', prompt, hint, expected, accepted: [], targets: [target], explanation, source: '' }),
  };
}
const upgrade = answer => miss('厂家把这次改动称为____。', 'a complete upgrade you can’t see from the outside',
  '一次从外看不出来的全面升级', answer, '称为 introduces a description of the change.');
const request = sentence => ({
  trigger: 'practice', exerciseForms: ['recall'], source: '',
  message: 'Write one exercise for the practice the learner asked for. Preserve their intended sense and task.',
  learnerRequests: [{ title: '话外音', detail: 'Use this exact sentence with 话外音 blanked out.',
    message: 'Help me practise 话外音 in this sentence: ' + sentence }],
});
const cases = {
  upgrade: upgrade('升级了'),
  'scope-right': upgrade('一次全面升级'),
  awkward: upgrade('一次不能看出外面的全面升级'),
  collocation: miss('事情闹大了，他终于肯____了。', 'admit his mistake and apologize to everyone',
    '承认错误并向大家道歉', '承担错误并向大家道歉', 'Explain what he is finally prepared to do.'),
  two: miss('出了问题，我们就应该____。', 'admit mistakes and take responsibility',
    '承认错误并承担责任', '承担错误并承认责任', 'Name both things we should do.'),
  short: miss('我们把会议____了两天。', 'postponed', '推迟', '提前', '推迟 moves the meeting later.'),
  credit: miss('孩子该不该用手机？我觉得不能____，还得看孩子多大。', 'take too absolute a view of this issue',
    '把这个问题看得太绝对', '把事情看得太绝对', 'Use 把…看得太绝对 for an overly absolute judgment.', '把…看得太绝对'),
  name: request('小雨一开口，我就听出了话外音。'),
  'name-again': request('小林只说了一句，我就听出了其中的话外音。'),
  marked: request('我听出了她的话外音。'),
};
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

for (const [id, fields] of Object.entries(cases)) {
  if (process.argv[2] && id !== process.argv[2]) continue;
  calls = [];
  const input = { surface: 'practice', tutorHistory: [], chatHistory: [], saved: [], ...fields };
  const writer = situationFor(input.trigger);
  const row = { id, version: promptVersions[writer], calls };
  try {
    row.result = validateTurn(writer, await tutorTurn(input), input);
  } catch (error) {
    if (!calls.length || error.status) {
      console.error(id, error.name, error.status, error.code);
      process.exitCode = 1;
      break;
    }
    row.invalid = error.message;
  }
  console.log(JSON.stringify(row));
}
