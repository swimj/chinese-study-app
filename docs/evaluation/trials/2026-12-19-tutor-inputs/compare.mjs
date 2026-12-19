// Run from either checkout's spikes/mandarin-journal. Only synthetic data leaves this process.
import { pathToFileURL } from 'node:url';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';

if (!process.env.OPENAI_API_KEY) throw new Error('Set OPENAI_API_KEY for this paid comparison');
const load = file => import(new URL(file, pathToFileURL(process.cwd() + '/')));
const { openJournal } = await load('journal.ts');
const { demoTutor } = await load('practice.ts');
const { tutorTurn } = await load('tutor.ts');
const { situationFor, validateTurn, promptVersions } = await load('situations/index.ts');
const { materialPrompt } = await load('situations/practice.ts');

async function margin() {
  let notice;
  const journal = openJournal(':memory:', {
    mode: 'demo', friend: async () => '好。',
    async tutor(input) {
      if (input.trigger === 'ask') return { reply: 'Yes, 我只是看了一眼 sounds natural. You could also say 我就瞄了一眼。', action: null };
      if (input.trigger === 'notice') notice = input.notice;
      return demoTutor(input);
    },
  });
  try {
    const quote = '她匆匆扫了一眼。';
    const { chat: [line] } = await journal.act({ id: randomUUID(), type: 'chat', message: quote, source: '' });
    await journal.act({ id: randomUUID(), type: 'annotationPost', askTutor: true,
      message: 'Can I say 我只是看了一眼 for “I only glanced at it”?',
      anchor: { surface: 'chat', ownerId: 'first', startId: line.id, endId: line.id,
        startOffset: 0, endOffset: quote.length, quote } });
    for (let i = 0; !notice && i < 100; i++) await delay(20);
    if (!notice) throw new Error('Missing margin notice');
    return notice;
  } finally {
    journal.close();
  }
}

const word = (context, history) => ({ trigger: 'wordIntake', surface: 'Add word', message: '行', source: context,
  wordIntake: { text: '行', context, history, localWords: [] } });
const cases = {
  practice: { trigger: 'practice', message: 'Prepare a fresh recall.', source: '把桌子挪一下。', exerciseForms: ['recall'],
    practiceWord: { title: '挪', pinyin: 'nuó', meaning: 'move something a little', example: '把桌子挪一下。', translation: 'Move the table a bit.' } },
  material: { trigger: 'practice', message: 'Invite open writing about the library.', exerciseForms: ['open'],
    source: '图书馆里很安静。我总是坐在窗边看书。', openWriting: { material: 'fresh', reading: true,
      recentPrompts: ['你喜欢读什么书？'], preferences: [] } },
  feedback: { trigger: 'miss', message: '毫无关系', source: JSON.stringify({ kind: 'recall', prompt: '两份报告____。',
    hint: 'completely unrelated', expected: '毫不相关', accepted: [], targets: [],
    explanation: 'Say that the reports have no connection at all.', source: 'Comparing reports' }) },
  reveal: { trigger: 'reveal', reveal: { prompt: 'Restore damaged footage.', expected: '修复',
    explanation: 'Restore something damaged.', targets: ['修复'], encounter: 'Reading about restoring an old film.' } },
  intake: word('她在这行干了十年。', []),
  clarification: word('On a flashcard', [{ question: 'Which reading?', suggestions: ['háng (profession)', 'xíng (OK)'], reply: 'the second one' }]),
  margin: { trigger: 'notice', notice: await margin() },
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
for (const [id, task] of Object.entries(cases)) {
  if (process.argv.length > 2 && !process.argv.slice(2).includes(id)) continue;
  calls = [];
  const input = { surface: 'practice', message: '', source: '', saved: [], topic: 'Balcony birds',
    tutorHistory: [{ role: 'user', text: 'What is birdseed in Mandarin?' }, { role: 'assistant', text: '鸟食。' }],
    chatHistory: [{ role: 'user', text: '阳台上来了几只麻雀。' }], ...task };
  const name = situationFor(input.trigger);
  const version = input.openWriting ? materialPrompt : promptVersions[name];
  try {
    const result = validateTurn(name, await tutorTurn(input), input);
    console.log(JSON.stringify({ id, version, calls, result }));
  } catch (error) {
    console.error(id, error.name, error.status, error.code);
    process.exitCode = 1;
    if (!calls.length || error.status) break;
    console.log(JSON.stringify({ id, version, calls, invalid: true }));
  }
}
