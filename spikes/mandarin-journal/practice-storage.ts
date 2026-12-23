import type { DatabaseSync } from 'node:sqlite';
import { JournalConflict } from './annotations.ts';
import type { State } from './journal.ts';

type Attempt = State['attempts'][number];
const practiceFields = ['practice', 'pending', 'practiceTime', 'notice', 'attempts'] as const;
type PracticeSlice = Pick<State, typeof practiceFields[number]>;
const practiceKeys = new Set<keyof State>(practiceFields);
type JournalBody = Omit<State, keyof PracticeSlice>;

export function serializeJournal(s: State) {
  // Select keys before accessing values. The attempt history loads on first access.
  const body: Record<string, unknown> = {};
  for (const key of Object.keys(s) as (keyof State)[]) {
    if (!practiceKeys.has(key)) body[key] = s[key];
  }
  return JSON.stringify(body);
}

// Every callback is synchronous. Callers doing model work take a snapshot, await
// outside SQLite, then open a fresh write transaction to commit their decision.
export function transaction<T>(db: DatabaseSync, begin: 'BEGIN' | 'BEGIN IMMEDIATE', work: () => T): T {
  if (db.isTransaction) return work();
  db.exec(begin);
  try {
    const value = work();
    db.exec('COMMIT');
    return value;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

export function initializePractice(db: DatabaseSync, initial: () => State, upgrade: (body: string) => State) {
  transaction(db, 'BEGIN IMMEDIATE', () => {
    db.exec(`CREATE TABLE IF NOT EXISTS practice_state(
        id INTEGER PRIMARY KEY CHECK(id=1), revision INTEGER NOT NULL,
        practice TEXT NOT NULL, pending TEXT NOT NULL, practice_time TEXT NOT NULL, notice TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS practice_attempts(position INTEGER PRIMARY KEY, id TEXT NOT NULL UNIQUE, body TEXT NOT NULL);`);
    if (db.prepare('SELECT 1 FROM practice_state WHERE id=1').get()) return;
    const row = db.prepare('SELECT body FROM journal WHERE id=1').get();
    const s = row ? upgrade(String(row.body)) : initial();
    const body = serializeJournal(s);
    if (row) db.prepare('UPDATE journal SET body=? WHERE id=1').run(body);
    else db.prepare('INSERT INTO journal VALUES(1,0,?)').run(body);
    db.prepare('INSERT INTO practice_state VALUES(1,0,?,?,?,?)')
      .run(JSON.stringify(s.practice), JSON.stringify(s.pending), JSON.stringify(s.practiceTime), s.notice);
    const insert = db.prepare('INSERT INTO practice_attempts(id,body) VALUES(?,?)');
    for (const attempt of s.attempts) insert.run(attempt.id, JSON.stringify(attempt));
  });
}

export function hasPracticeSlice(db: DatabaseSync) {
  return !!db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='practice_state'").get();
}

// Some visible practice controls depend on admission and target evidence even
// when the stored deck stays put. Advance the same poll token in that commit.
export function invalidatePractice(db: DatabaseSync) {
  db.exec('UPDATE practice_state SET revision=revision+1 WHERE id=1');
}

// Practice borrows source material on demand. Reading a time zone or a tutor
// observation does not deserialize Talk, reading documents, or the board.
export function practiceContext(db: DatabaseSync): JournalBody {
  const select = db.prepare('SELECT body -> ? AS value FROM journal WHERE id=1');
  function field<K extends keyof JournalBody>(key: K): JournalBody[K] {
    const raw = select.get('$.' + key)!.value;
    const value = raw == null ? undefined : JSON.parse(String(raw));
    Object.defineProperty(context, key, { value, enumerable: true });
    return value;
  }
  const context: JournalBody = {
    get board() { return field('board'); },
    get wordIntakes() { return field('wordIntakes'); },
    get tutor() { return field('tutor'); },
    get activeThreadId() { return field('activeThreadId'); },
    get threads() { return field('threads'); },
    get reflections() { return field('reflections'); },
    get annotationThreads() { return field('annotationThreads'); },
    get activity() { return field('activity'); },
    get reading() { return field('reading'); },
    get saved() { return field('saved'); },
    get learning() { return field('learning'); },
    get media() { return field('media'); },
    get mediaJobs() { return field('mediaJobs'); },
    get mediaDecisions() { return field('mediaDecisions'); },
    get settings() { return field('settings'); },
  };
  return context;
}

export function readAttempts(db: DatabaseSync): Attempt[] {
  return db.prepare('SELECT body FROM practice_attempts ORDER BY position').all().map(row => JSON.parse(String(row.body)));
}

export function readPracticeStorage(db: DatabaseSync, context: JournalBody) {
  const row = db.prepare(`SELECT p.revision, p.practice, p.pending, p.practice_time, p.notice,
    j.revision AS journal_revision FROM practice_state p JOIN journal j USING(id) WHERE p.id=1`).get()!;
  const added: Attempt[] = [];
  const edited: Attempt[] = [];
  let history: Attempt[] | undefined;
  const slice: PracticeSlice = {
    practice: JSON.parse(String(row.practice)),
    pending: JSON.parse(String(row.pending)),
    practiceTime: JSON.parse(String(row.practice_time)),
    notice: String(row.notice),
    // The deck reconciliation and unchanged poll usually need no answer history.
    get attempts() {
      return history ??= [...readAttempts(db), ...added];
    },
  };
  const s: State = Object.defineProperties(context, Object.getOwnPropertyDescriptors(slice)) as State;
  const changes = {
    added, edited,
    append(attempt: Attempt) {
      added.push(attempt);
      history?.push(attempt);
    },
  };
  return { s, changes, practiceRevision: Number(row.revision), journalRevision: Number(row.journal_revision),
    stored: { practice: String(row.practice), pending: String(row.pending), practice_time: String(row.practice_time), notice: String(row.notice) } };
}
export type StorageSnapshot = ReturnType<typeof readPracticeStorage>;

// Only the touched attempt is inserted or updated. The position preserves the
// original submission order across feedback edits, flags, and migration.
export function writePractice(db: DatabaseSync, snapshot: StorageSnapshot, invalidate = false) {
  const { s, stored, changes } = snapshot;
  const next = { practice: JSON.stringify(s.practice), pending: JSON.stringify(s.pending),
    practice_time: JSON.stringify(s.practiceTime), notice: s.notice };
  const keys = (Object.keys(next) as (keyof typeof next)[]).filter(key => next[key] !== stored[key]);
  if (!keys.length && !changes.added.length && !changes.edited.length && !invalidate) return;
  transaction(db, 'BEGIN IMMEDIATE', () => {
    // A clock checkpoint may have committed while the action awaited a
    // grade. It doesn't change the revision. Keep its total on a deck write.
    const session = s.practice.session;
    if (keys.includes('practice') && session) {
      const row = db.prepare(`SELECT practice ->> '$.session.spent' AS spent FROM practice_state
        WHERE id=1 AND practice ->> '$.session.id' = ?`).get(session.id);
      if (row && Number(row.spent) > session.spent) {
        session.spent = Number(row.spent);
        next.practice = JSON.stringify(s.practice);
      }
    }
    const set = [...keys.map(key => key + '=?'), 'revision=revision+1'].join(',');
    const result = db.prepare('UPDATE practice_state SET ' + set + ' WHERE id=1 AND revision=?')
      .run(...keys.map(key => next[key]), snapshot.practiceRevision);
    if (!result.changes) throw new JournalConflict('Practice changed. Refresh the session.');
    for (const attempt of changes.added)
      db.prepare('INSERT INTO practice_attempts(id,body) VALUES(?,?)').run(attempt.id, JSON.stringify(attempt));
    for (const attempt of changes.edited) {
      const update = db.prepare('UPDATE practice_attempts SET body=? WHERE id=?').run(JSON.stringify(attempt), attempt.id);
      if (!update.changes) throw new Error('Missing stored attempt for feedback or flag');
    }
  });
  changes.added.length = 0;
  changes.edited.length = 0;
  snapshot.practiceRevision++;
  snapshot.stored = next;
}
