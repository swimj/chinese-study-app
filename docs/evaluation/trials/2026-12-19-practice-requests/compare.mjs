// Run from spikes/mandarin-journal in either revision. Paid, synthetic asks only.
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
const load = file => import(new URL(file, pathToFileURL(process.cwd() + '/')));
const { tutorTurn } = await load('tutor.ts');
const { validateTurn, promptVersions } = await load('situations/index.ts');
if (!process.env.OPENAI_API_KEY) throw new Error('Requires OPENAI_API_KEY');
const cases = {
  word: ['Please give me practice on 挪 in this sense.', '把椅子挪一下。'],
  contrast: ['Give me something on 级别 vs 档次 to practise next time.'],
  pattern: ['Can I practise the sentence pattern 被认为是?'],
  explain: ['What does 挪 mean here?', '把椅子挪一下。'],
  waiting: ['Is there already an exercise for 围巾?'],
  active: ['Is there already an exercise for 修复?'],
  requested: ['Is there already an exercise for 分心?'],
  absent: ['Is there already an exercise for 烛芯剪?'],
};
const practiceStatus = {
  pending: [{ title: '围巾', prompt: 'Scarf.' }],
  active: [{ title: '修复', prompt: 'Restore damaged footage.' }],
};
const lookupPractice = () => ({ ...practiceStatus, requests: [{ title: '分心', detail: 'Say I get distracted.' }] });
const send = globalThis.fetch;
let calls, settings;
globalThis.fetch = async (url, init) => {
  const { input, ...config } = JSON.parse(init.body);
  settings ??= config;
  assert.deepEqual(config, settings);
  const response = await send(url, init);
  const { output } = await response.clone().json();
  calls.push({ input: input.filter(item => item.type !== 'reasoning'), output: output?.filter(item => item.type !== 'reasoning') });
  return response;
};
for (const [id, [message, source = '']] of Object.entries(cases)) {
  calls = [];
  const input = { trigger: 'ask', surface: 'home', message, source, tutorHistory: [], chatHistory: [], saved: [],
    practiceStatus, lookupPractice };
  try {
    const result = validateTurn('ask', await tutorTurn(input), input);
    console.log(JSON.stringify({ id, version: promptVersions.ask, ...(id === 'word' && { settings }), calls, result }));
  } catch (error) {
    console.error(id, error.name, error.status, error.code);
    process.exitCode = 1;
    if (!calls.length || error.status) break;
    console.log(JSON.stringify({ id, version: promptVersions.ask, ...(id === 'word' && { settings }), calls, invalid: true }));
  }
}
