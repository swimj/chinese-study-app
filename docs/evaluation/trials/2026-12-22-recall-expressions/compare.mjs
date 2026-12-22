// Run from each revision's spikes/mandarin-journal. Paid SDK calls, no journal.
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';

if (!process.env.OPENAI_API_KEY) throw new Error('Set OPENAI_API_KEY for this paid trial');
process.env.JOURNAL_OPEN_WRITING = '0';
const load = file => import(new URL(file, pathToFileURL(process.cwd() + '/')));
const { tutorTurn, situationPrompt } = await load('tutor.ts');
const { validateTurn, situationFor } = await load('situations/index.ts');

function practice(title, meaning, detail) {
  return {
    trigger: 'practice', exerciseForms: ['recall'],
    practiceWord: { title, meaning, pinyin: '', example: '', translation: '' },
    message: 'Write one exercise for the practice the learner asked for. Preserve their intended sense and task.',
    learnerRequests: [{ title, detail, message: 'Give me a fill-in-the-blank for ' + title + '. ' + detail }],
  };
}

const cases = {
  outside: practice('从外看', 'looking from the outside', 'Describe how a renovation looks when the exterior barely changed.'),
  childhood: practice('从小', 'since childhood', 'Talk about growing up in the same neighborhood and a habit that started early.'),
  train: practice('赶不上', 'be unable to catch in time', 'Let me type the whole phrase for “can’t catch the last train”, including the train.'),
  name: practice('景德镇', 'Jingdezhen, the city famous for porcelain', 'I want to recall the city name in a travel conversation.'),
  optimism: practice('往好处想', 'look on the bright side', 'Encourage a worried friend.'),
  talent: { trigger: 'wordVariant', wordVariant: {
    form: '才能', gloss: 'talent, ability', pinyin: 'cái néng', previousPrompts: [],
    original: { prompt: '她很早就展现出了音乐____。', explanation: 'A gift for music.' },
  } },
  judgment: { trigger: 'correctionLesson', correctionLesson: {
    form: '把…看得太绝对', relatedForms: ['看待'], line: '一次考试的成绩不能看待得那么绝对。',
    flawedForm: '看待得那么绝对', note: 'Leave room for nuance about one test score.', previousPrompts: [],
  } },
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
  const { output, model } = await response.clone().json();
  record.calls.push({ input, model, output: output?.filter(item => item.type === 'message') });
  return response;
};
for (const [id, fields] of Object.entries(cases)) {
  if (process.argv[2] && id !== process.argv[2]) continue;
  const input = { surface: 'Daily mix', source: '', message: '', tutorHistory: [], chatHistory: [], saved: [], ...fields };
  const writer = situationFor(input.trigger);
  record = { id, writer, version: situationPrompt(writer, input), calls: [] };
  try {
    const draft = await tutorTurn(input);
    const result = validateTurn(writer, draft, input);
    record.card = result.action?.exercise ?? result.recall ?? null;
    if (record.card?.prompt.includes("____"))
      record.completed = record.card.prompt.replace("____", record.card.answer ?? input.wordVariant.form);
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
