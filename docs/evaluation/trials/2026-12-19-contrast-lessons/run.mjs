// Synthetic tutor inputs only. Run with OPENAI_API_KEY set. No journal is opened.
import { curate, decisions, version } from '../../../../spikes/mandarin-journal/curation-report.ts';
const asOf = '2026-12-19T16:00:00Z';
function lookup(label, sentence, gloss, count = 3) {
  return { label, forms: [label], sources: ['lookup'], events: [], lookups: [{
    count, readingCount: count, practiceCardCount: 0, messageCount: 0, documentId: 'article',
    firstAt: '2026-12-18T10:00:00Z', lastAt: '2026-12-18T14:00:00Z', sentence, gloss,
    contextStart: sentence.indexOf(label),
  }] };
}
const line = '我下班的时候顺路买了点水果。';
const passage = source => ({ label: 'Reading', forms: [], sources: ['material'], events: [], material: { source, reading: true } });
const limiting = '我只想听听你的意见。';
const reservation = '时间倒是有，只是路太远。';
const finallyDone = '经过十年的研究，他们终于找到了答案。';
const relief = '谢天谢地，车总算来了！';
const cases = {
  limit: [lookup('只', limiting, 'only'), lookup('只是', reservation, 'it’s just that')],
  relief: [lookup('终于', finallyDone, 'finally'), lookup('总算', relief, 'at long last')],
  location: [lookup('在', '书在桌子上。', 'located at', 1)],
  buying: [{ label: 'Learner line 1', forms: [], events: [1], sources: ['observation'], observation: { seq: 1, line } }],
  passage1: [passage(limiting + reservation)],
  passage2: [passage(finallyDone + relief)],
  reservation: [lookup('只是', reservation, 'it’s just that')],
  alternatives: [lookup('还是', '我们可以坐地铁或者打车。你想坐地铁还是打车？', 'or, when asking which')],
};
for (const [name, pool] of Object.entries(cases)) {
  if (process.argv[2] && name !== process.argv[2]) continue;
  const input = { asOf, today: asOf.slice(0, 10), excluded: [],
    candidates: pool.map((c, i) => ({ id: 'c' + (i + 1), ...c })),
    evidence: name === 'buying' ? [{ seq: 1, kind: 'chat', at: asOf, text: line, surface: 'talk' }] : [] };
  const result = await curate(input);
  const selected = decisions(input, result.raw).filter(g => g.decision === 'selected' && g.introduction === 'contrastLesson');
  console.log(JSON.stringify({ name, version, input, ...result, selected: selected.map(g => g.pair) }));
}
