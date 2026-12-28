import type { Unit } from './unit.ts';
import type { Content } from '../server/content.ts';

export type Continuation = { calendar: string; day: string; quietAt?: number };

export type JournalStorage = string | JournalWorkspace;

export type JournalWorkspace = {
  db: Unit;
  lookupRevision: bigint;
  image?: Content['image'];
  continuation?: Continuation;
  park?: () => Continuation & { retryAt?: number };
};
