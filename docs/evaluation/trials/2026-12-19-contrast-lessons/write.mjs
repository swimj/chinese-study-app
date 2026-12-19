import { readFileSync } from 'node:fs';
import { runSituation, TEACH_MODEL } from '../../../../spikes/mandarin-journal/tutor.ts';
import { promptVersions, validateTurn } from '../../../../spikes/mandarin-journal/situations/index.ts';

const read = file => readFileSync(new URL(file, import.meta.url), 'utf8').trim().split('\n').map(line => JSON.parse(line));
const rows = [...read('results.jsonl'), read('alternatives.jsonl').find(row => row.selected.length)];
for (const { name, input, raw } of rows) {
  if (process.argv[2] && name !== process.argv[2]) continue;
  for (const id of raw.order) {
    const { introduction, pair, focus } = raw.assessments[id];
    if (introduction !== 'contrastLesson') continue;
    const encounter = pair.map(f => input.candidates.find(c => c.label === f)?.lookups[0].sentence).filter(Boolean).join('\n');
    const onlyFirstMet = !input.candidates.some(c => c.label === pair[1]);
    const contrastLesson = { forms: pair, onlyFirstMet, focus, encounter, previousPrompts: [] };
    const ctx = { trigger: 'contrastLesson', contrastLesson };
    for (let i = 0; i < 2; i++) {
      const result = await runSituation('contrastLesson', ctx);
      const row = { name, version: promptVersions.contrastLesson, model: TEACH_MODEL, ...ctx, result };
      try {
        validateTurn('contrastLesson', result, ctx);
        console.log(JSON.stringify(row));
        break;
      } catch (error) {
        console.log(JSON.stringify({ ...row, rejected: error.message }));
        ctx.preparationRetry = { step: 'contrastLesson', rejectedDraft: result, reason: error.message };
      }
    }
  }
}
