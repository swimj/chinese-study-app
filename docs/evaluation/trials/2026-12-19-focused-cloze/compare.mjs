// Run from either revision's spikes/mandarin-journal. Uses paid calls, no journal.
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
const load = file => import(new URL(file, pathToFileURL(process.cwd() + '/')));
const { tutorTurn } = await load('tutor.ts');
const { validateTurn, promptVersions, situationFor } = await load('situations/index.ts');
if (!process.env.OPENAI_API_KEY) throw new Error('Requires OPENAI_API_KEY');

const request = (title, detail) => ({
  trigger: 'practice', exerciseForms: ['recall', 'choice', 'open'],
  message: 'Write one exercise for the practice the learner asked for. Preserve their intended sense and task.',
  writer: { focus: title }, learnerRequests: [{ title, detail, message: 'Can I practise ' + title + '? ' + detail }],
});
const reason = '之所以…是因为…';
const cases = {
  impression: request('乍一看…往深了想…', 'Give me a fill-in-the-blank for moving from a first impression to a deeper explanation.'),
  reason: request(reason, 'I want a fill-in-the-blank for explaining why we made a decision.'),
  correction: { trigger: 'correctionLesson', correctionLesson: {
    form: '把…看得太绝对', relatedForms: ['看待'], line: '一次考试的成绩不能看待得那么绝对。',
    flawedForm: '看待得那么绝对', note: 'Leave room for nuance about one test score.', previousPrompts: [],
  } },
  advice: request('闭门造车', 'Practise recalling this idiom about ignoring what real users need.'),
  refresh: { trigger: 'refresh', refresh: {
    form: '画蛇添足', gloss: 'spoil something with an unnecessary addition',
    encounter: '结尾那句解释反倒有点画蛇添足。', taughtWith: [], previousPrompts: [],
  } },
  business: request('形成闭环', 'Give me a fill-in-the-blank for following up on a problem at work.'),
  word: { trigger: 'wordVariant', wordVariant: {
    form: '拧紧', gloss: 'tighten by turning', pinyin: 'nǐng jǐn',
    original: { prompt: '把瓶盖____。', explanation: 'Tighten the cap.' }, previousPrompts: [],
  } },
  link: request('被认为是', 'I keep dropping the last word. Help me recall it before a noun.'),
  feedback: { trigger: 'answer', source: JSON.stringify({ kind: 'open', prompt: 'Tell a friend you cannot make the last train in time.' }),
    message: '我怕我来不及末班车了。', callbackAvailable: true, previousPrompts: [] },
  whole: request(reason, 'I want to practise writing both halves of the whole structure myself to explain a decision.'),
};

// Capture the SDK request once per writer and the exact messages for every case.
const send = globalThis.fetch;
const settings = new Map();
let record;
globalThis.fetch = async (url, init) => {
  const { input, ...config } = JSON.parse(init.body);
  if (!settings.has(record.writer)) {
    settings.set(record.writer, config);
    record.settings = config;
  }
  assert.deepEqual(config, settings.get(record.writer));
  const response = await send(url, init);
  const { output } = await response.clone().json();
  record.calls.push({ input, output: output?.filter(item => item.type === 'message') });
  return response;
};
for (const [id, fields] of Object.entries(cases)) {
  if (process.argv[2] && id !== process.argv[2]) continue;
  const input = { surface: 'Daily mix', source: '', message: '', tutorHistory: [], chatHistory: [], saved: [], ...fields };
  const writer = situationFor(input.trigger);
  record = { id, writer, version: promptVersions[writer], calls: [] };
  try {
    const draft = await tutorTurn(input);
    const result = validateTurn(writer, draft, input);
    record.card = result.action?.exercise ?? result.refresh?.recall ?? result.recall ?? result.callback ?? null;
  } catch (error) {
    if (!record.calls.length || error.status) {
      console.error(id, error.name, error.status, error.code);
      process.exitCode = 1;
      break;
    }
    record.invalid = error.message;
  }
  console.log(JSON.stringify(record));
}
