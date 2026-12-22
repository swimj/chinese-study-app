// Run from spikes/mandarin-journal. Only --live sends the synthetic cases.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const live = process.argv.includes('--live');
if (live && !process.env.OPENAI_API_KEY) throw new Error('Set OPENAI_API_KEY for the paid comparison');
if (!live) process.env.OPENAI_API_KEY = 'offline';
const baseline = 'a5e27a9823fe5ff0d10aa91a5e9adadd3566614d';
const opinion = { prompt: '我____这个办法不错。', hint: 'think', expected: '觉得', targets: ['觉得'] };
const phone = { prompt: '孩子该不该用手机？我觉得不能____，还得看孩子多大。', hint: 'take too absolute a view of the issue',
  expected: '把这个问题看得太绝对', accepted: ['把这事看得太绝对'], targets: ['把…看得太绝对'] };
const cases = [
  ['opinion', opinion, '感觉'],
  ['paraphrase', phone, '一概而论'],
  ['transfer', phone, '把事情看得太绝对'],
  ['explicit', { ...phone, hint: 'use 把…看得太绝对 to mean taking too absolute a view' }, '一概而论'],
  ['broken', phone, '把事情看太绝对'],
  ['mixed', { prompt: 'Say you think we should postpone the meeting.', expected: '我觉得我们应该推迟会议',
    targets: ['觉得', '推迟'] }, '我感觉我们应该推迟会议'],
  ['slip', { prompt: 'Use 之所以…是因为… to explain the meeting was moved because some colleagues could not attend.',
    expected: '会议之所以改期，是因为几位同事来不了', targets: ['之所以…是因为…'] }, '之所以改期开会是因为几位同时来不了'],
  ['direction', { prompt: '我们把会议____了两天。', hint: 'postponed', expected: '推迟', targets: ['推迟'] }, '提前'],
];

// Retain each exact configuration once and only the provider's answer messages.
const configurations = new Set();
function evidence(row) {
  for (const call of row.calls) {
    const { input, ...settings } = call.request;
    const key = JSON.stringify(settings);
    call.request = { input, settings: configurations.has(key) ? undefined : settings };
    configurations.add(key);
    if (call.response) {
      const { model, output, usage, status } = call.response;
      call.response = { model, status, output: output?.filter(item => item.type === 'message'), usage };
    }
  }
  return row;
}

const send = globalThis.fetch;
let calls;
globalThis.fetch = async (url, init) => {
  const call = { request: JSON.parse(init.body) };
  calls.push(call);
  if (!live) return Response.json({ error: { message: 'Offline request captured' } }, { status: 400 });
  const response = await send(url, init);
  const body = await response.clone().text();
  // Keep the exact terminal response instead of thousands of streaming deltas.
  const terminal = body.split('\n').find(line => line.startsWith('data: ') && line.includes('"type":"response.completed"'));
  call.response = terminal ? JSON.parse(terminal.slice(6)).response : JSON.parse(body);
  return response;
};
async function sample(arm, id, version, run) {
  calls = [];
  let result, failure;
  try { result = await run(); } catch (error) {
    if (live || !calls.length) {
      failure = error.message;
      process.exitCode = 1;
    }
  }
  console.log(JSON.stringify(evidence({ arm, id, version, calls, result, failure })));
}

async function compare(dir, arm) {
  const load = file => import(pathToFileURL(join(dir, file)));
  const { tutorTurn } = await load('tutor.ts');
  const { promptVersions, validateTurn } = await load('situations/index.ts');
  for (const [id, card, message] of cases) {
    const input = { trigger: 'miss', surface: 'practice', tutorHistory: [], chatHistory: [], saved: [], message,
      source: JSON.stringify({ kind: 'recall', accepted: [], ...card, explanation: 'Express the idea naturally.', source: '' }),
      retryTarget: card.expected, callbackAvailable: true, previousPrompts: [card.prompt] };
    await sample(arm, id, promptVersions.feedback, async () => validateTurn('feedback', await tutorTurn(input), input));
  }
}

const temp = mkdtempSync(join(tmpdir(), 'untested-baseline-'));
try {
  const archive = execFileSync('git', ['-C', '../..', 'archive', baseline, 'spikes/mandarin-journal', 'src/lib'], { maxBuffer: 128 * 1024 * 1024 });
  execFileSync('tar', ['-x', '-C', temp], { input: archive });
  const original = join(temp, 'spikes', 'mandarin-journal');  symlinkSync(resolve('node_modules'), join(original, 'node_modules'));
  await compare(original, 'before');
  await compare(process.cwd(), 'after');
} finally {
  rmSync(temp, { recursive: true, force: true });
}
