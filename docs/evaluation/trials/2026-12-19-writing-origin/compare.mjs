// Run from spikes/mandarin-journal at each revision. No journal is opened.
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

const { values: { live } } = parseArgs({ options: { live: { type: 'boolean' } } });
if (live && !process.env.OPENAI_API_KEY) throw new Error('Set OPENAI_API_KEY for the paid comparison');
if (!live) process.env.OPENAI_API_KEY = 'offline';
process.env.OPENAI_AGENTS_DISABLE_TRACING = '1';
const load = file => import(new URL(file, pathToFileURL(process.cwd() + '/')));
const { purposeMessage } = await load('journal.ts');
const { tutorTurn } = await load('tutor.ts');
const { validateTurn } = await load('situations/index.ts');
const { materialPrompt } = await load('situations/practice.ts');
const baseline = materialPrompt === 'practiceGen-material-v11';
if (!baseline && materialPrompt !== 'practiceGen-material-v12') throw new Error('Expected material v11 or v12');

const website = '选好自己感兴趣的领域后，他开始给小商家做网站，也慢慢学会了怎样了解目标受众的需求。';
const cases = [
  { id: 'poster', form: '受众', source: website, focus: 'Identify who a poster for a community repair event is meant for.' },
  { id: 'design', form: '定型', source: '这个设计还没定型。', focus: 'Describe a plan taking shape.' },
  { id: 'passage', source: '门口的伞 · 下雨了。门口贴着一张纸，上面写着：“没带伞就拿一把。”我挑了一把蓝伞。',
    focus: 'Respond to the offer on the sign.' },
];

const send = globalThis.fetch;
let request, output;
globalThis.fetch = async (url, init) => {
  request = JSON.parse(init.body);
  if (!live) {
    // Exercise SDK serialization without sending the request or inventing a card.
    return Response.json({ id: 'resp_stub', object: 'response', status: 'completed', output: [{
      id: 'msg_stub', type: 'message', role: 'assistant', status: 'completed', content: [{
        type: 'output_text', annotations: [], text: JSON.stringify({ reply: '', action: null, everydayQuestion: false }),
      }],
    }] });
  }
  const response = await send(url, init);
  output = (await response.clone().json()).output;
  return response;
};

for (const { id, form, source, focus } of cases) {
  const input = {
    trigger: 'practice', surface: 'Daily mix', source, writer: { focus }, exerciseForms: ['open'],
    previousPrompts: [], saved: [], tutorHistory: [], chatHistory: [],
    message: form
      ? 'Invite open writing on the supplied teaching intention. Give a concrete reason to use the expression and a natural example in the reference answer. Accept other natural ways to express the same idea.'
      : purposeMessage('material', ['open']),
    practiceWord: form && { title: form, pinyin: '', meaning: '', example: '', translation: '' },
    openWriting: { material: 'fresh',
      ...(baseline ? { reading: true } : { readingRole: form ? 'savedExpression' : 'passage' }),
      recentPrompts: [], preferences: [] },
  };
  request = output = undefined;
  let invalid;
  try {
    validateTurn('practiceGen', await tutorTurn(input), input);
  } catch (error) {
    if (!output) throw error;
    invalid = error.message;
  }
  if (!request) throw new Error('No SDK request captured');
  console.log(JSON.stringify({ id, materialPrompt, live: !!live, request, output, invalid }));
}
