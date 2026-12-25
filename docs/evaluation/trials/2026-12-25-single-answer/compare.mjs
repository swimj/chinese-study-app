// Run from each revision's spikes/mandarin-journal. Paid SDK calls, no journal.
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';

if (!process.env.OPENAI_API_KEY) throw new Error('Set OPENAI_API_KEY for this paid trial');
process.env.JOURNAL_OPEN_WRITING = '0';
const load = file => import(new URL(file, pathToFileURL(process.cwd() + '/')));
const { tutorTurn, situationPrompt } = await load('tutor.ts');
const { validateTurn, situationFor } = await load('situations/index.ts');

function practice(title, meaning, source = '') {
  return {
    trigger: 'practice', exerciseForms: ['recall'], source,
    practiceWord: { title, meaning, pinyin: '', example: '', translation: '' },
    message: 'Write a typed recall for this word with an English-only cue.',
  };
}

const cases = {
  compare: {
    trigger: 'practice', exerciseForms: ['recall'], compareForms: ['轻微', '微小'],
    writer: { focus: 'Distinguish degree of discomfort from physical size.' },
    learnerRequests: [{ title: '轻微 and 微小', detail: 'Practise the difference.',
      message: 'Help me practise 轻微 vs 微小. I saw them used for mild nausea and a tiny crack.' }],
    message: 'Write one exercise for the practice the learner asked for. Preserve their intended sense and task.',
  },
  anchor: practice('锚点', 'anchor point, a familiar reference point',
    '我把祖母当作锚点，才慢慢看懂了这张陌生的家谱。'),
  debt: { trigger: 'correctionLesson', correctionLesson: {
    form: '欠钱', relatedForms: ['欠'], line: '公司又有了五千元的欠钱。', flawedForm: '有了五千元的欠钱',
    note: 'Describe the company owing another five thousand yuan. Use a verb to express the debt.', previousPrompts: [],
  } },
  scarf: practice('围巾', 'scarf'),
  wick: practice('烛芯剪', 'wick trimmer'),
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
  const input = { surface: 'Daily mix', source: '', message: '', tutorHistory: [], chatHistory: [], saved: [], ...fields };
  const writer = situationFor(input.trigger);
  record = { id, writer, version: situationPrompt(writer, input), calls: [] };
  try {
    const draft = await tutorTurn(input);
    const result = validateTurn(writer, draft, input);
    record.card = result.action?.exercise ?? result.recall ?? null;
    if (record.card?.prompt.includes("____"))
      record.completed = record.card.prompt.replace("____", record.card.answer);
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
