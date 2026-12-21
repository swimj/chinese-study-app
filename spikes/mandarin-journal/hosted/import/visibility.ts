import type { State } from '../../journal.ts';
import { buildScrapbook } from '../../public/scrapbook.js';
import { documentsFor, readingFinishes, readingSummary } from '../../reading.ts';

// A source reference is not necessarily the piece's group. Use the local
// grouping rules on the sealed state, before discarding later areas. Keep
// only the visibility result, never persist a guessed provenance link.
export function hiddenByGroup(state: State) {
  const { board, saved, threads, activeThreadId, reading, tutor } = state;
  if (!board.archivedGroups.length && !board.deletedGroups.length) return new Set<string>();
  // Mirror the annotation filtering in publicState. Leave individual
  // saved deletions out of this calculation to preserve both dimensions.
  const hidden = new Set(board.deletedPieces.filter(p => p.kind === 'annotation').map(p => p.pieceId));
  const groups = buildScrapbook({
    board: { ...board, deletedPieces: [] }, saved, threads, activeThreadId, tutor,
    chat: threads.find(t => t.id === activeThreadId)!.turns,
    annotationThreads: state.annotationThreads.filter(t => !hidden.has(t.id)),
    reflections: state.reflections.map(r => ({ ...r, takeaways: r.takeaways.filter(t => !hidden.has(t.annotationId)) })),
    reading: { ...reading, finished: readingFinishes(reading),
      documents: documentsFor(reading).map(doc => readingSummary(doc, reading, saved)) },
  }, {});
  const visible = new Set(groups.flatMap(group => group.scraps
    .filter(s => s.kind === 'saved' || s.kind === 'word').map(s => s.id)));
  return new Set(saved.filter(item => !visible.has(item.id)).map(item => item.id));
}
