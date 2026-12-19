// Run from spikes/mandarin-journal in each checkout. All cases are synthetic.
import { pathToFileURL } from 'node:url';
if (!process.env.OPENAI_API_KEY) throw new Error('Set OPENAI_API_KEY for the paid comparison');
const load = file => import(new URL(file, pathToFileURL(process.cwd() + '/')));
const { tutorTurn } = await load('tutor.ts');
const { validateTurn, promptVersions } = await load('situations/index.ts');
const previousPrompts = ['我可不可以明天再交吗？', '我们恐怕____最后一场讲解了。', '那个小院____很亲切。'];
const recall = (prompt, hint, expected, explanation, targets = [expected]) =>
  ({ kind: 'recall', prompt, hint, expected, explanation, targets, accepted: [] });
const permission = { kind: 'open', format: 'express', prompt: 'Politely ask to explain in English first.',
  expected: '我可以先用英文解释一下吗？', explanation: 'Ask permission to use English.' };
const cases = {
  alternative: [recall('两份报告____。', 'completely unrelated', '毫不相关', 'Say the reports have no connection at all.', []), '毫无关系'],
  miss: [recall('我想跟你____一本书，明天就还。', 'borrow', '借', 'Borrow a book.'), '买'],
  contrast: [recall('空荡荡的车站____有点不安。', 'makes you feel', '让人觉得', 'Describe the impression the station makes on people in general.'), '让我感觉'],
  lands: [permission, '能不能让我先用英语说一下？'],
  correction: [permission, '我可不可以先用英文说吗？'],
  revision: [{ kind: 'revision', prompt: '我可不可以周五再来吗？', instruction: 'Make this request sound natural.',
    expected: '我可不可以周五再来？', accepted: ['我可以周五再来吗？'], explanation: '可不可以 already marks the question, so drop 吗.' }, '我周五再来行不行？'],
  expression: [{ kind: 'open', format: 'express', prompt: 'Tell your friend you are afraid you won’t make the last train in time.',
    expected: '我怕赶不上末班车了。', explanation: 'Say you may miss the last train.' }, '我怕来不及末班车了。'],
};
const send = globalThis.fetch;
let calls;
globalThis.fetch = async (url, init) => {
  const request = JSON.parse(init.body);
  const response = await send(url, init);
  const { output } = await response.clone().json();
  calls.push({ request, output: output?.filter(item => item.type !== 'reasoning') });
  return response;
};
const baseline = promptVersions.feedback === 'feedback-v11';
for (const [id, [card, message]] of Object.entries(cases)) {
  if (process.argv.length > 2 && !process.argv.slice(2).includes(id)) continue;
  const callbackAvailable = card.kind !== 'revision';
  const input = { trigger: card.kind === 'open' ? 'answer' : 'miss', surface: 'practice', message,
    source: JSON.stringify({ ...card, source: '' }), saved: [], tutorHistory: [], chatHistory: [], callbackAvailable,
    ...(card.kind === 'recall' && { retryTarget: card.expected }), ...(baseline && callbackAvailable && { previousPrompts }) };
  calls = [];
  const row = { id, version: promptVersions.feedback, calls };
  try {
    const result = row.feedback = validateTurn('feedback', await tutorTurn(input), input);
    if (result.followUp) {
      const writer = { trigger: 'followUp', surface: 'practice', message, source: input.source,
        saved: [], tutorHistory: [], chatHistory: [], previousPrompts,
        followUp: { request: result.followUp, reply: result.reply, contrast: result.retry?.choice === 'contrast' } };
      row.writer = promptVersions.followUp;
      row.exercise = validateTurn('followUp', await tutorTurn(writer), writer);
    }
  } catch (error) {
    console.error(id, error.name, error.status, error.code);
    process.exitCode = 1;
    if (!calls.length || error.status) break;
    row.invalid = true;
  }
  console.log(JSON.stringify(row));
}
