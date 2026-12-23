import type { DatabaseSync } from 'node:sqlite';

// A local journal has a filesystem base name. A worker owns a private,
// disposable query projection of the learner's PostgreSQL rows. There are
// no paths to resolve or sidecar files to share between hosted journals.
export type Projection = { db: DatabaseSync; lookupRevision: bigint };
export type JournalStorage = string | Projection;
