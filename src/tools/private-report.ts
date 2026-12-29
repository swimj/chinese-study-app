// File boundary shared by reports that publish private evidence beside a snapshot.
import { randomUUID } from 'node:crypto';
import { lstatSync, realpathSync, renameSync, rmSync, statSync, writeFileSync, type Stats } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { livePath } from './src/storage/storage.ts';

function isLive(file: Stats) {
  // A profile override must not make the normal live journal a valid input.
  for (const path of new Set([livePath(), livePath({})])) {
    const live = statSync(path, { throwIfNoEntry: false });
    if (live && live.dev === file.dev && live.ino === file.ino) return true;
  }
  return false;
}

export function requireJournalCopy(db: string) {
  const journal = statSync(db, { throwIfNoEntry: false });
  if (!journal?.isFile()) throw new Error('Journal does not exist at ' + db);
  if (isLive(journal)) throw new Error('Use a copy of the live journal with its lookup and catalog sidecars.');
  return journal;
}

export function reportPath(db: string, kind: 'glosses' | 'curation', out?: string) {
  const journal = requireJournalCopy(db);
  const path = resolve(out ?? db + '.' + kind + '.json');
  const target = join(realpathSync(dirname(path)), basename(path));
  const existing = lstatSync(target, { throwIfNoEntry: false });
  const reserved = /\.sqlite$|-(wal|shm|journal)$|\.catalog\.json(\.bak)?$|\.(lookups|attachments|dev-notes)(\/|$)|\/language-assets\//iu;
  const otherReport = kind === 'curation' ? /\.glosses\.json$/iu : /\.curation\.json$/iu;
  if ((existing && (!existing.isFile() || existing.nlink !== 1 || isLive(existing) ||
        (existing.dev === journal.dev && existing.ino === journal.ino))) ||
      reserved.test(path) || reserved.test(target) || otherReport.test(target)) {
    throw new Error('Choose a separate report file outside the journal, its sidecars and the release.');
  }
  return target;
}

export function saveReport(path: string, report: unknown) {
  const temp = path + '.' + randomUUID() + '.tmp';
  try {
    writeFileSync(temp, JSON.stringify(report, null, 2) + '\n', { mode: 0o600, flag: 'wx', flush: true });
    renameSync(temp, path);
  } finally {
    rmSync(temp, { force: true });
  }
}
