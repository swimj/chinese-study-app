// Run from spikes/mandarin-journal after compare.mjs. These requests are hand-authored.
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
if (!process.env.OPENAI_API_KEY) throw new Error('Set OPENAI_API_KEY for the paid probes');
const load = file => import(new URL(file, pathToFileURL(process.cwd() + '/')));
const { tutorTurn } = await load('tutor.ts');
const { validateTurn, promptVersions } = await load('situations/index.ts');
const rows = readFileSync(new URL('results.jsonl', import.meta.url), 'utf8').trim().split('\n').map(line => JSON.parse(line));
const send = globalThis.fetch;
for (const [id, request] of Object.entries({
  correction: { kind: 'revision', point: '可不可以 already makes it a yes/no question, so you don’t need 吗.', reason: 'Practise using one question form in a request.' },
  expression: { kind: 'recall', form: '赶不上', reason: 'The learner needs a way to express arriving too late for something.' },
})) {
  const row = rows.find(row => row.id === id && row.version === 'feedback-v12');
  const { message, source } = JSON.parse(row.calls[0].input[0].content);
  const { previousPrompts } = JSON.parse(rows.find(row => row.id === id && row.version === 'feedback-v11').calls[0].input[0].content);
  const writer = { trigger: 'followUp', surface: 'practice', message, source, saved: [], tutorHistory: [], chatHistory: [],
    previousPrompts, followUp: { request, reply: row.feedback.reply, contrast: false } };
  const calls = [];
  globalThis.fetch = async (url, init) => {
    const request = JSON.parse(init.body);
    const response = await send(url, init);
    const { output } = await response.clone().json();
    calls.push({ request, output: output?.filter(item => item.type !== 'reasoning') });
    return response;
  };
  const result = await tutorTurn(writer);
  const probe = { id, version: promptVersions.followUp, calls };
  try { probe.exercise = validateTurn('followUp', result, writer); }
  catch { probe.invalid = true; }
  console.log(JSON.stringify(probe));
}
