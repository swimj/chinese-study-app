import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { endianness, tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { checked, requireSource } from './errors.ts';
import { inside, parts, type Files } from './manifest.ts';

// SQLite can silently ignore a mismatched/torn WAL. Force a fresh index from
// the duplicate WAL, then compare the committed frame, page count, checksums
// and salts with the two native-endian WalIndexHdr copies from the stopped set.
function recover(path: string, wal: Buffer, shm: Buffer) {
  requireSource(shm.length >= 32768 && shm.length % 32768 === 0 &&
    shm.subarray(0, 48).equals(shm.subarray(48, 96)) && shm[12] === 1, 'Invalid SQLite SHM header');
  const word = (offset: number) => endianness() === 'LE' ? shm.readUInt32LE(offset) : shm.readUInt32BE(offset);
  let a = 0, b = 0;
  for (let i = 0; i < 40; i += 8) {
    a = (a + word(i) + b) >>> 0;
    b = (b + word(i + 4) + a) >>> 0;
  }
  requireSource(word(0) === 3007000 && word(40) === a && word(44) === b, 'Invalid SQLite SHM checksum or version');
  // TRUNCATE leaves the old salts and last frame checksum in SHM.
  if (!wal.length) {
    requireSource(word(16) === 0, 'Empty WAL with outstanding commits');
    return;
  }
  writeFileSync(path + '-wal', wal);
  const db = new DatabaseSync(path);
  try {
    db.prepare('SELECT count(*) FROM sqlite_schema').get();
    const rebuilt = readFileSync(path + '-shm');
    requireSource(shm.subarray(16, 40).equals(rebuilt.subarray(16, 40)) &&
      wal.length >= 32 && wal.subarray(16, 24).equals(shm.subarray(32, 40)),
    'WAL and SHM do not match recovered SQLite commits');
    const status = db.prepare('PRAGMA wal_checkpoint(TRUNCATE)').get();
    requireSource(status?.busy === 0 && status.log === 0, 'SQLite WAL checkpoint failed');
  } finally { db.close(); }
}

export function readDatabase<T>(root: string, files: Files, read: (db: DatabaseSync) => T) {
  return checked('SQLite recovery or integrity check failed', () => {
    const temp = realpathSync(tmpdir());
    requireSource(!inside(temp, root), 'Temporary directory must be outside the copy');
    const work = mkdtempSync(join(temp, 'journal-source-'));
    try {
      const path = join(work, 'duplicate.sqlite');
      writeFileSync(path, files.get(parts.database[0])!, { mode: 0o600 });
      const wal = files.get(parts.wal[0]);
      if (wal) recover(path, wal, files.get(parts.shm[0])!);
      const db = new DatabaseSync(path, { readOnly: true });
      try {
        db.exec('PRAGMA trusted_schema=OFF');
        const integrity = db.prepare('PRAGMA integrity_check').all();
        requireSource(integrity.length === 1 && integrity[0].integrity_check === 'ok', 'SQLite integrity check failed');
        requireSource(!db.prepare('PRAGMA foreign_key_check').get(), 'Broken SQLite foreign key');
        return read(db);
      } finally { db.close(); }
    } finally { rmSync(work, { recursive: true, force: true }); }
  });
}
