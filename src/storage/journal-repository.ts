// Journal snapshots, command receipts, and ownership of pending feedback.
// All operations are scoped to the supplied learner. The hosted worker
// persists the staged changes and reply together at a PostgreSQL checkpoint.
import { discardOldPictures } from './legacy-pictures.ts';
import { JournalConflict } from '../reading/annotations.ts';
import { latestEventSequence, meta, setMeta } from './evidence-storage.ts';
import type { State, TutorDelivery } from '../../journal.ts';
import type { JournalStorage } from './journal-storage.ts';
import { hasPracticeSlice, readPracticeStorage, serializeJournal, transaction } from './practice-storage.ts';
import { isUnit, openLocal, type Store, type JournalBody } from './unit.ts';

export function connect(path: JournalStorage, existing?: Store) {
  if (typeof path === 'string') {
    if (existing && isUnit(existing)) throw new Error('Local journal cannot share a hosted activity store');
    return { db: existing ?? openLocal(path), previews: undefined };
  }
  if (existing && existing !== path.db) throw new Error('Journal and activity store must have the same owner');
  return { db: path.db, previews: path.db };
}

export function lookupSource(db: Store): JournalStorage | null {
  return isUnit(db) ? { db, lookupRevision: 0n } : db.location();
}

export function consistentRead<T>(db: Store, work: () => T) {
  return transaction(db, 'BEGIN', work);
}

export function atomic<T>(db: Store, work: () => T) {
  return transaction(db, 'BEGIN IMMEDIATE', work);
}

export function createJournalTables(db: Store) {
  if (isUnit(db)) return;
  db.exec(`PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL;
    CREATE TABLE IF NOT EXISTS journal(id INTEGER PRIMARY KEY CHECK (id=1),revision INTEGER NOT NULL,body TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS receipts(id TEXT PRIMARY KEY, fingerprint TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS tutor_action_confirmations(
      id TEXT PRIMARY KEY REFERENCES receipts(id), kind TEXT NOT NULL, pending TEXT, confirmed_at TEXT,
      CHECK ((pending IS NULL) != (confirmed_at IS NULL))
    );
    CREATE INDEX IF NOT EXISTS pending_tutor_actions ON tutor_action_confirmations(id) WHERE pending IS NOT NULL;
    CREATE TABLE IF NOT EXISTS reading_import_receipts(action_id TEXT PRIMARY KEY REFERENCES receipts(id), document_id TEXT NOT NULL);`);
}

// Run inside the startup transaction before any worker can resume.
export function removeLegacyPictures(db: Store) {
  if (isUnit(db)) return;
  const body = readBody(db);
  if (discardOldPictures(body).changed) {
    db.prepare('UPDATE journal SET body=?,revision=revision+1 WHERE id=1').run(JSON.stringify(body));
  }
}

export function predatesCuration(db: Store) {
  return !isUnit(db) && !db.prepare("SELECT 1 FROM sqlite_master WHERE name='curation_worker'").get();
}

/** The learner's zone stored in a journal database's settings, if the browser has reported one. */
export function storedZone(db: Store): string | undefined {
  if (isUnit(db)) return db.journal.settings.timeZone;
  const row = db.prepare("SELECT json_extract(body, '$.settings.timeZone') zone FROM journal WHERE id=1").get();
  return row?.zone ? String(row.zone) : undefined;
}

export function readBody(db: Store): JournalBody {
  if (isUnit(db)) return structuredClone(db.journal);
  const row = db.prepare('SELECT body FROM journal WHERE id=1').get();
  if (!row) throw new Error('Missing journal state');
  return JSON.parse(String(row.body));
}

export function history(db: Store): State {
  const context = readBody(db);
  // Older files already include practice in the main record.
  return hasPracticeSlice(db) ? readPracticeStorage(db, context).s : context as State;
}

export function writeBody(db: Store, state: State, revision: number) {
  if (isUnit(db)) {
    if (db.journalRevision === revision) {
      // Select only Journal fields. Reading the lazy attempts collection
      // here would copy the complete grading history for every bookmark.
      const { board, wordIntakes, tutor, activeThreadId, threads, reflections, annotationThreads,
        activity, reading, saved, learning, settings } = state;
      db.journal = structuredClone({ board, wordIntakes, tutor, activeThreadId, threads, reflections,
        annotationThreads, activity, reading, saved, ...(learning && { learning }), settings });
      db.journalRevision++;
      db.dirty = true;
      return;
    }
  } else {
    const result = db.prepare('UPDATE journal SET body=?,revision=revision+1 WHERE id=1 AND revision=?')
      .run(serializeJournal(state), revision);
    if (result.changes) return;
  }
  throw new JournalConflict('Another session updated the journal. Please retry.');
}

export function appendTutorMessage(db: Store, message: State['tutor'][number]) {
  if (isUnit(db)) {
    db.append('tutor', message);
    db.dirty = true;
  } else db.prepare("UPDATE journal SET body=json_insert(body,'$.tutor[#]',json(?)),revision=revision+1 WHERE id=1")
    .run(JSON.stringify(message));
}

// Offline reports must also read pre-migration journals. The second
// argument supplies the same in-memory upgrade used during the first open.
export function inspectFile<T>(path: string, upgrade: (body: string) => State, upgradeFields: (state: State) => State,
  inspect: (db: Store, state: State) => T) {
  using db = openLocal(path, { readOnly: true });
  return consistentRead(db, () => {
    const row = db.prepare('SELECT body FROM journal WHERE id=1').get();
    if (!row) throw new Error('No journal in ' + path);
    const state = hasPracticeSlice(db)
      ? upgradeFields(readPracticeStorage(db, JSON.parse(String(row.body))).s)
      : upgrade(String(row.body));
    return inspect(db, state);
  });
}

export function historicalChoices(db: Store) {
  if (isUnit(db)) return db.attempts.flatMap(({ id, card }) => card.kind === 'choice'
    ? [{ id, cardId: card.id, answer: card.answer, choices: card.choices }] : []);
  const attempts = hasPracticeSlice(db) ? 'SELECT body FROM practice_attempts'
    : "SELECT value AS body FROM journal, json_each(body, '$.attempts') WHERE journal.id=1";
  return db.prepare(`SELECT body ->> '$.id' AS id, body ->> '$.card.id' AS cardId,
    body ->> '$.card.answer' AS answer, body -> '$.card.choices' AS choices
    FROM (${attempts}) WHERE body ->> '$.card.kind'='choice'`).all().map(row => ({
      id: String(row.id), cardId: row.cardId, answer: row.answer,
      choices: typeof row.choices === 'string' ? JSON.parse(row.choices) as string[] : undefined,
    }));
}

export function retryCallbacks(db: Store, retired: ReadonlySet<string>) {
  if (isUnit(db)) {
    const misses = new Set(db.rows.events.filter(e => e.kind === 'answer' && retired.has(e.text)).map(e => e.id));
    const byMiss = new Map<string, string[]>();
    for (const row of db.rows.judgments) {
      if (row.source !== 'tutor' || !misses.has(row.event_id)) continue;
      const history = byMiss.get(row.event_id);
      if (history) history.push(row.body_json);
      else byMiss.set(row.event_id, [row.body_json]);
    }
    return db.rows.events.flatMap(e => {
      if (e.kind !== 'callback' || !e.ref) return [];
      return (byMiss.get(e.ref) ?? []).map(judgment => ({
        form: JSON.parse(e.targets_json)[0] as string, prompt: JSON.parse(e.context_json).prompt as string,
        judgment: JSON.parse(judgment) as Record<string, unknown>,
      }));
    });
  }
  return db.prepare(`SELECT callback.targets_json ->> 0 AS form, callback.context_json ->> 'prompt' AS prompt, j.body_json
    FROM events callback JOIN events miss ON miss.id=callback.ref
    JOIN judgments j ON j.event_id=miss.id AND j.source='tutor'
    WHERE callback.kind='callback' AND miss.kind='answer' AND miss.text IN (SELECT value FROM json_each(?))`)
    .all(JSON.stringify([...retired])).map(row => ({ form: row.form, prompt: row.prompt,
      judgment: JSON.parse(String(row.body_json)) as Record<string, unknown> }));
}

export function flaggedAnswers(db: Store) {
  if (isUnit(db)) return new Set(db.rows.events.filter(e => e.kind === 'flag').map(e => e.ref));
  return new Set(db.prepare("SELECT ref FROM events WHERE kind='flag'").all().map(row => row.ref));
}

export function lastWithdrawals(db: Store) {
  if (isUnit(db)) {
    const result = new Map<string, number>();
    for (const event of db.rows.events) {
      if (event.kind !== 'admissionWithdrawn') continue;
      for (const form of JSON.parse(event.targets_json) as string[]) result.set(form, event.seq);
    }
    return result;
  }
  return new Map(db.prepare(`SELECT f.value AS form, max(e.seq) AS seq FROM events e, json_each(e.targets_json) f
    WHERE e.kind='admissionWithdrawn' GROUP BY f.value`).all().map(row => [String(row.form), Number(row.seq)]));
}

export function setInitialEventCursor(db: Store, key: string) {
  if (isUnit(db)) {
    if (!meta(db, key)) setMeta(db, key, String(latestEventSequence(db)));
  } else db.prepare('INSERT OR IGNORE INTO record_meta(key,value) SELECT ?, coalesce(max(seq),0) FROM events').run(key);
}

export function receiptPrecedes(db: Store, earlier: string, later: string) {
  if (isUnit(db)) {
    const first = db.rows.receipts.findIndex(r => r.id === earlier);
    return first >= 0 && first < db.rows.receipts.findIndex(r => r.id === later);
  }
  return !!db.prepare('SELECT 1 FROM receipts a, receipts b WHERE a.id=? AND b.id=? AND a.rowid < b.rowid').get(earlier, later);
}

export function receiptFor(db: Store, id: string) {
  return isUnit(db) ? db.rows.receipts.find(r => r.id === id)
    : db.prepare('SELECT fingerprint FROM receipts WHERE id=?').get(id);
}

export function recordReceipt(db: Store, id: string, fingerprint: string, delivery?: TutorDelivery) {
  if (isUnit(db)) {
    if (receiptFor(db, id)) throw new JournalConflict('This action ID already identifies a request.');
    db.rows.receipts.push({ id, fingerprint });
    db.dirty = true;
  } else db.prepare('INSERT INTO receipts VALUES (?,?)').run(id, fingerprint);
  if (!delivery) return;
  const kind = delivery.action.kind;
  const pending = JSON.stringify(delivery);
  if (isUnit(db)) db.rows.tutor_action_confirmations.push({ id, kind, pending, confirmed_at: null });
  else db.prepare('INSERT INTO tutor_action_confirmations(id,kind,pending) VALUES (?,?,?)').run(id, kind, pending);
}

export function undelivered(db: Store) {
  if (isUnit(db)) return db.rows.tutor_action_confirmations.filter(t => t.pending != null).map(t => t.id);
  return db.prepare('SELECT id FROM tutor_action_confirmations WHERE pending IS NOT NULL ORDER BY rowid')
    .all().map(row => String(row.id));
}

export function pendingDelivery(db: Store, id: string): TutorDelivery | undefined {
  const row = isUnit(db) ? db.rows.tutor_action_confirmations.find(t => t.id === id && t.pending)
    : db.prepare('SELECT pending FROM tutor_action_confirmations WHERE id=? AND pending IS NOT NULL').get(id);
  if (row) return JSON.parse(String(row.pending));
}

export function confirmDelivery(db: Store, id: string) {
  const at = new Date().toISOString();
  if (isUnit(db)) {
    const pending = db.rows.tutor_action_confirmations.find(t => t.id === id && t.pending);
    if (pending) {
      pending.pending = null;
      pending.confirmed_at = at;
      db.dirty = true;
      return;
    }
  } else {
    const confirmed = db.prepare('UPDATE tutor_action_confirmations SET confirmed_at=?,pending=NULL WHERE id=? AND pending IS NOT NULL')
      .run(at, id);
    if (confirmed.changes) return;
  }
  throw new JournalConflict('Tutor action was already delivered.');
}

export function importedDocument(db: Store, actionId: string) {
  const receipt = isUnit(db) ? db.rows.reading_import_receipts.find(r => r.action_id === actionId)
    : db.prepare('SELECT document_id FROM reading_import_receipts WHERE action_id=?').get(actionId);
  if (receipt) return String(receipt.document_id);
}

export function rememberImport(db: Store, actionId: string, documentId: string, preview?: string) {
  if (isUnit(db)) {
    db.rows.reading_import_receipts.push({ action_id: actionId, document_id: documentId });
    if (preview) db.previews.delete(preview);
    db.dirty = true;
  } else db.prepare('INSERT OR IGNORE INTO reading_import_receipts VALUES (?,?)').run(actionId, documentId);
}

export function savePracticeClock(db: Store, { practice, practiceTime }: State) {
  if (isUnit(db)) {
    db.practice = practice;
    db.practiceTime = practiceTime;
    db.dirty = true;
  } else db.prepare(`UPDATE practice_state SET practice=json_set(practice,'$.session.spent',?), practice_time=? WHERE id=1`)
    .run(practice.session!.spent, JSON.stringify(practiceTime));
}

// Hosted ownership is scoped to the current worker's unit. Independent
// local servers sharing a file additionally coordinate through a PID lease.
export function recallLease(db: Store) {
  let ownedRecall: string | undefined;
  function releaseRecallClaim() {
    if (!ownedRecall) return;
    if (isUnit(db)) {
      ownedRecall = undefined;
      return;
    }
    db.prepare(`UPDATE practice_state SET practice=json_remove(practice,'$.pendingRecall.grader'), revision=revision+1
      WHERE json_extract(practice,'$.pendingRecall.id')=? AND json_extract(practice,'$.pendingRecall.grader.pid')=?`)
      .run(ownedRecall, process.pid);
    ownedRecall = undefined;
  }
  function claimRecall({ id, grader }: NonNullable<State['practice']['pendingRecall']>) {
    if (isUnit(db)) {
      if (ownedRecall || db.practice.pendingRecall?.id !== id) return 'waiting';
      ownedRecall = id;
      return 'claimed';
    }
    if (grader) {
      try {
        process.kill(grader.pid, 0);
        // A restored snapshot can retain the PID of a server working on a
        // different copy. Allow the SDK's one-minute turn time plus commit time.
        return Date.now() > grader.until ? 'timed out' : 'waiting';
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code !== 'ESRCH') throw err;
      }
    }
    const claim = db.prepare(`UPDATE practice_state SET practice=json_set(practice,'$.pendingRecall.grader',json_object('pid',?,'until',?)), revision=revision+1
      WHERE json_extract(practice,'$.pendingRecall.id')=? AND json_extract(practice,'$.pendingRecall.grader.pid') IS ?`)
      .run(process.pid, Date.now() + 90_000, id, grader?.pid ?? null);
    if (claim.changes) ownedRecall = id;
    return claim.changes ? 'claimed' : 'waiting';
  }

  return {
    claim: claimRecall,
    release(id?: string) { if (!id || ownedRecall === id) releaseRecallClaim(); },
    complete(id: string) { if (ownedRecall === id) ownedRecall = undefined; },
  };
}
