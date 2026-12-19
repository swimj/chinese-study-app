// Run from spikes/mandarin-journal. All inputs are synthetic. No journal is opened.
import { pathToFileURL } from 'node:url';
const here = pathToFileURL(process.cwd() + '/');
const { demoTutor } = await import(new URL('practice.ts', here));
const { validateTurn, promptVersions } = await import(new URL('situations/index.ts', here));
const live = process.argv.includes('--live');
if (live && !process.env.OPENAI_API_KEY) throw new Error('Set OPENAI_API_KEY for --live');
const { runSituation, TUTOR_MODEL } = await import(new URL('tutor.ts', here));
const targets = ['被认为是', '有所', '把…看得太绝对', '毫不相关', '毫无关系', '让人觉得'];
for (const target of targets) {
  const input = {
    trigger: 'ask', surface: 'home', source: '', tutorHistory: [], chatHistory: [], saved: [],
    practiceStatus: { pending: [], active: [] },
    message: 'Queue practice for ' + target + ' using a typed Mandarin fill-in-the-blank sentence.',
  };
  const run = { target, model: live ? TUTOR_MODEL : 'demo', promptVersion: promptVersions.ask };
  try {
    const result = live ? await runSituation('ask', input) : demoTutor(input);
    const exercise = validateTurn('ask', result, input).action?.exercise;
    console.log(JSON.stringify({ ...run, exercise: exercise ?? null }));
  } catch (error) {
    console.log(JSON.stringify({ ...run, error: error.message }));
    process.exitCode = 1;
  }
}
