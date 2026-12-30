import type { State } from '../src/journal.ts';

export function saveHref(key: string): string;
export function attachmentUrl(id?: string): string | undefined;
export function readingVisibility(board: State['board']): (id: string) => { shelf: string; inHistory: boolean };
export function visibleAnnotations(state: Pick<State, 'annotationThreads' | 'reflections'>):
  (State['annotationThreads'][number] & { firstMessageIndex?: number })[];
