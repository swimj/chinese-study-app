// Run from each revision's spikes/mandarin-journal. Synthetic inputs only.
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';

if (!process.env.OPENAI_API_KEY) throw new Error('Set OPENAI_API_KEY for this paid comparison');
const load = file => import(new URL(file, pathToFileURL(process.cwd() + '/')));
const { purposeMessage } = await load('journal.ts');
const { tutorTurn } = await load('tutor.ts');
const { situationFor, validateTurn, promptVersions } = await load('situations/index.ts');
const { materialPrompt } = await load('situations/practice.ts');
const before = promptVersions.practiceGen === 'practiceGen-v6';
const practice = (purpose, exerciseForms, source, focus, extra = {}) => ({
  trigger: 'practice', exerciseForms, message: purposeMessage(purpose, exerciseForms), previousPrompts: [],
  source: before ? source + '\nTeaching intention: ' + focus : source, writer: { focus }, ...extra,
});
const word = (title, pinyin, meaning) => ({ title, pinyin, meaning, example: '', translation: '' });
const target = w => before ? 'Target: ' + w.title + ' (' + w.pinyin + ') · ' + w.meaning : '';
function recall(w, focus, encounter, sentence) {
  const task = practice('settle', ['recall'], before ? target(w) : encounter, focus, { practiceWord: w });
  if (before) task.source += '\nTaught with these sentences; recall it in a different situation and sentence: ' + sentence;
  else task.taughtWith = [sentence];
  return task;
}

const repair = word('修复', 'xiūfù', 'restore');
const comparison = practice('review', ['recall', 'choice'], target(repair), 'Restoring damaged data',
  { practiceWord: repair, choiceContrast: { target: '修复', confusedForms: ['修理'] } });
comparison.writer.earlierTeaching = '修理 is common for a broken appliance.';
if (before) comparison.source += '\nPreviously shown: ' + comparison.writer.earlierTeaching +
  '\nMake the decisive detail change what fits. Explain the contrast and accept genuine overlap.\nCompare 修复 / 修理';
else comparison.compareForms = ['修复', '修理'];

const encounter = '有客人过夜，请提前向物业报备。';
const focus = 'Giving advance notice under a rule';
const report = word('报备', 'bàobèi', 'notify for the record');
const refreshFocus = 'A line of work';
const fix = 'Mark a repeated event that already happened';
const cases = {
  recall: recall(word('挪', 'nuó', 'move something a little'), 'A slight shift', '', '把桌子往左挪一下。'),
  contrast: comparison,
  reading: practice('material', ['open'], '这个设计还没定型。', 'Update a colleague on whether plans have taken shape', {
    message: 'Invite open writing on the supplied teaching intention. Give a concrete reason to use the expression and a natural example in the reference answer. Accept other natural ways to express the same idea.',
    openWriting: { material: 'fresh', reading: true, recentPrompts: [], preferences: [] },
    ...(!before && { practiceWord: word('定型', '', '') }),
  }),
  lesson: { trigger: 'teach', writer: { focus }, teach: { form: report.title, pinyin: report.pinyin, gloss: report.meaning,
    encounter: before ? encounter + '\nTeaching intention: ' + focus : encounter } },
  first: recall(report, focus, encounter, encounter),
  refresh: { trigger: 'refresh', writer: { focus: refreshFocus }, refresh: { form: '行', pinyin: 'háng', gloss: 'profession',
    encounter: 'Your reading\n他当老师十年了，很喜欢这一行。' + (before ? '\n' + refreshFocus : ''),
    taughtWith: ['我家三代都干厨师这一行。'], previousPrompts: [] } },
  correction: { trigger: 'correctionLesson', writer: { focus: fix }, correctionLesson: { form: '又', relatedForms: ['再'],
    line: '昨天再下雨了。', flawedForm: '再', note: 'Yesterday’s rain had returned.' + (before ? '\n' + fix : ''), previousPrompts: [] } },
};

const send = globalThis.fetch;
let call;
globalThis.fetch = async (url, init) => {
  const request = JSON.parse(init.body);
  const response = await send(url, init);
  const { output } = await response.clone().json();
  call = { hash: createHash('sha256').update(init.body).digest('hex'), model: request.model, reasoning: request.reasoning,
    input: request.input, output: output?.filter(item => item.type === 'message') };
  if (process.env.FULL_REQUEST) call.request = request;
  return response;
};
for (const [id, task] of Object.entries(cases)) {
  if (process.argv.length > 2 && !process.argv.slice(2).includes(id)) continue;
  const input = { surface: 'Daily mix', message: '', source: '', saved: [], tutorHistory: [], chatHistory: [], ...task };
  const name = situationFor(input.trigger);
  const version = input.openWriting ? materialPrompt : promptVersions[name];
  call = undefined;
  let invalid;
  try {
    validateTurn(name, await tutorTurn(input), input);
  } catch (error) {
    if (!call?.output) { console.error(id, error.name, error.status, error.code); process.exitCode = 1; break; }
    invalid = error.message;
  }
  console.log(JSON.stringify({ id, version, ...call, invalid }));
}
