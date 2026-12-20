// Paid comparison and writing. Replay only this trial's three synthetic asks.
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { setImmediate as turn } from 'node:timers/promises';
const load = file => import(new URL(file, pathToFileURL(process.cwd() + '/')));
const { openJournal } = await load('journal.ts');
const { demoTutor } = await load('practice.ts');
const { tutorTurn } = await load('tutor.ts');
const { curate, decisions, version } = await load('curation-report.ts');
const { promptVersions } = await load('situations/index.ts');
const rows = readFileSync(new URL('after.jsonl', import.meta.url), 'utf8').trim().split('\n').map(line => JSON.parse(line));
const asks = new Map(rows.slice(0, 3).map(row => {
  const { message, source } = JSON.parse(row.calls[0].input.find(i => i.role === 'user').content);
  return [message, { source, result: row.result, id: row.id }];
}));
const send = globalThis.fetch;
let request;
globalThis.fetch = async (url, init) => {
  request = JSON.parse(init.body);
  return send(url, init);
};
const journal = openJournal(':memory:', {
  mode: 'demo', friend: async () => '',
  async tutor(ctx) {
    if (ctx.trigger === 'ask') return asks.get(ctx.message).result;
    if (ctx.trigger !== 'practice') return demoTutor(ctx);
    const result = await tutorTurn(ctx);
    console.log(JSON.stringify({ version: promptVersions.practiceGen, request, result }));
    return result;
  },
  async compare(input) {
    const { raw } = await curate(input);
    console.log(JSON.stringify({ version, request, raw }));
    return decisions(input, raw);
  },
});
try {
  while (journal.busy()) await turn();
  for (const [message, { source, id }] of asks)
    await journal.act({ type: 'tutor', surface: 'home', source, id, message });
  while (journal.busy()) await turn();
  await journal.curate();
  console.log(JSON.stringify({ activity: journal.reconcileAndGet().activity.map(a => a.text) }));
} finally {
  journal.close();
}
