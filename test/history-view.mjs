import { historyPage } from '../src/reading/history-page.ts';

export function historyView(state, path = '/api/state') {
  const zone = state.settings.timeZone;
  const { saved, activity, historyWords, historyExchanges, ...rooms } = state;
  const { pathname, searchParams } = new URL(path, 'http://localhost');
  const query = Object.fromEntries(searchParams);
  if (query.note) return { note: saved.find(note => note.id === query.note) ?? null };
  const history = { ...historyPage(state, { zone, ...query }), revision: 1 };
  if (pathname !== '/api/history') return { ...rooms, savedSelections: saved.filter(item => item.message || item.practice), history };
  if (query.progress === undefined) return history;
  const { wordIntakes, tutor, tutorParents, chatParents, board } = state;
  const watch = query.watch ? query.watch.split(',').map(Number) : [];
  const changes = wordIntakes.flatMap((item, i) => i >= Number(query.words) || watch.includes(i) ? [[i, item]] : []);
  return { ...history, wordIntakes: changes, tutor: tutor.slice(Number(query.turns)),
    tutorParents, chatParents, board };
}
