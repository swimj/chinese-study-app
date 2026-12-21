// The offline importer reads only saved-piece visibility from this pure projection.
import type { State } from '../journal.ts';
import type { readingSummary } from '../reading.ts';

export function buildScrapbook(state: Pick<State, 'board' | 'threads' | 'activeThreadId' | 'reflections' |
  'annotationThreads' | 'tutor' | 'saved'> & {
    chat: State['threads'][number]['turns'];
    reading: State['reading'] & { documents: ReturnType<typeof readingSummary>[] };
  }, options: { media?: undefined }): { scraps: { kind: string; id: string }[] }[];
