// Run from spikes/mandarin-journal in each checkout, with the same JPEG.
import { createHash, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

if (!process.env.OPENAI_API_KEY) throw new Error('Set OPENAI_API_KEY for this paid trial');
const load = file => import(new URL(file, pathToFileURL(process.cwd() + '/')));
const { openJournal } = await load('journal.ts');
const { demoTutor } = await load('practice.ts');
const { tutorTurn } = await load('tutor.ts');
const { situationFor, validateTurn, promptVersions } = await load('situations/index.ts');

async function margin() {
  let turn;
  const journal = openJournal(':memory:', {
    mode: 'demo', friend: async () => '好。',
    async tutor(input) {
      if (input.trigger === 'ask') {
        turn = input;
        return { reply: 'Placeholder', action: null };
      }
      return demoTutor(input);
    },
  });
  try {
    const ownerId = 'riverside-kiosk', startId = 'umbrellas', quote = '有空了再还';
    const paragraph = journal.readingParagraphs(ownerId).find(p => p.id === startId);
    const startOffset = paragraph.text.indexOf(quote);
    await journal.act({ id: randomUUID(), type: 'annotationPost', askTutor: true,
      message: 'What does 再 mean here?', anchor: { surface: 'read', ownerId, startId,
        endId: startId, quote, startOffset, endOffset: startOffset + quote.length } });
    return turn;
  } finally {
    journal.close();
  }
}

const cases = {
  wording: { message: '我昨天有去超市。', captureTask: { intent: 'wording', response: 'I really DID go yesterday.' } },
  understanding: { message: '我差点儿没赶上火车。', captureTask: { intent: 'understanding', response: 'I missed the train.' } },
  custom: { message: '请帮我保存一下。', source: 'A colleague sent this with a file.',
    captureTask: { intent: 'custom', question: 'What does 一下 add here?' } },
  screenshot: { message: '', image: readFileSync(process.argv[2]), focus: { x: 0.53, y: 0.54, width: 0.39, height: 0.11 },
    captureTask: { intent: 'sense' } },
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
for (const [id, task] of Object.entries({ ...cases, margin: await margin() })) {
  calls = [];
  const input = id === 'margin' ? task : {
    trigger: promptVersions.guidedAsk ? 'guidedAsk' : 'ask', surface: 'home', source: '',
    topic: 'Gardening', chatHistory: [], tutorHistory: [], omitRecentTutorTurns: true, saved: [],
    practiceStatus: { pending: [{ title: 'Birds', prompt: 'A sparrow' }], active: [] }, ...task,
  };
  const name = situationFor(input.trigger);
  try {
    const result = validateTurn(name, await tutorTurn(input), input);
    console.log(JSON.stringify({ id, version: promptVersions[name], calls, result }, (key, value) => {
      if (key !== 'request' || process.env.FULL) return value;
      const { model, input, tools, text, store } = value;
      const content = input.find(item => item.role === 'user').content;
      return { model, store, sha256: createHash('sha256').update(JSON.stringify(value)).digest('hex'),
        payload: JSON.parse(typeof content === 'string' ? content : content[0].text),
        tools: tools?.map(tool => tool.name), required: text.format.schema.required };
    }));
  } catch (error) {
    console.error(id, error.name, error.status, error.code, error.cause?.code);
    process.exitCode = 1;
    break;
  }
}
