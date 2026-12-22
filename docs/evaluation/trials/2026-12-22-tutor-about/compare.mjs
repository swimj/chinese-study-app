import { TUTOR_MODEL, tutorTurn } from '../../../../spikes/mandarin-journal/tutor.ts';
import { validateTurn } from '../../../../spikes/mandarin-journal/situations/index.ts';

if (!process.env.OPENAI_API_KEY) throw new Error('Set OPENAI_API_KEY for this paid comparison.');

const question = 'How do I use 透透气?';
const answer = '我出去透透气 means “I’ll step outside for some air.”';
const subject = question + '\nTutor: ' + answer;
const start = [
  { role: 'user', text: question, captureKind: 'question', source: '' },
  { role: 'assistant', text: answer, source: '' },
  { role: 'user', text: 'Does it work indoors?', source: subject, sourceLabel: question },
  { role: 'assistant', text: 'Yes. You can step into the hallway to 透透气 even if the air in the room is fine.', source: subject },
];

for (const second of ['Why?', 'Can a meeting 散场?']) {
  for (const attached of [false, true]) {
    const source = attached ? subject : 'Journal';
    const tutorHistory = [...start];
    const turns = [];
    for (const message of [second, 'Can we practise that?']) {
      const input = {
        trigger: 'ask', surface: 'home', source, message, tutorHistory, chatHistory: [], saved: [],
        lookupPractice: () => ({ pending: [], active: [], requests: [] }),
      };
      const result = validateTurn('ask', await tutorTurn(input), input);
      turns.push({ message, ...result });
      tutorHistory.push({ role: 'user', text: message, source, sourceLabel: attached ? question : undefined },
        { role: 'assistant', text: result.reply, source });
    }
    console.log(JSON.stringify({ model: TUTOR_MODEL, attached, turns }));
  }
}
