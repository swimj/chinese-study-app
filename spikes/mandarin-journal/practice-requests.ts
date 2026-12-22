// A request belongs to the learner's message. Its preparation, including
// whether it has been served or failed, lives only in the curation worker.
import type { DatabaseSync } from 'node:sqlite';
import type { TutorAction } from './situations/core.ts';

export type PracticeRequest = Omit<Extract<TutorAction, { kind: 'practice' }>, 'kind'> & {
  eventId: string;
  encounter: string;
};

export function initializeRequests(db: DatabaseSync) {
  db.exec(`CREATE TABLE IF NOT EXISTS practice_requests(
    event TEXT PRIMARY KEY REFERENCES events(id), title TEXT NOT NULL, detail TEXT NOT NULL,
    forms TEXT NOT NULL, encounter TEXT NOT NULL, decision TEXT REFERENCES curation_preparations(decision));
    CREATE INDEX IF NOT EXISTS practice_request_decision ON practice_requests(decision)`);
}

export function recordRequest(db: DatabaseSync, request: PracticeRequest) {
  const { eventId, title, detail, forms, encounter } = request;
  db.prepare('INSERT INTO practice_requests(event,title,detail,forms,encounter) VALUES (?,?,?,?,?)')
    .run(eventId, title, detail, JSON.stringify(forms), encounter);
}

export function requestsForCuration(db: DatabaseSync) {
  const requestedEvents = new Set<string>();
  const unplanned: PracticeRequest[] = [];
  const reserved = new Set<string>();
  // A private preview may open an older snapshot read-only.
  if (db.prepare("SELECT 1 FROM sqlite_schema WHERE name='practice_requests'").get()) {
    for (const row of db.prepare('SELECT * FROM practice_requests ORDER BY rowid').all()) {
      const eventId = String(row.event);
      requestedEvents.add(eventId);
      if (!row.decision) unplanned.push({ eventId, title: String(row.title), detail: String(row.detail),
        forms: JSON.parse(String(row.forms)), encounter: String(row.encounter) });
    }
    // Keep a grouped companion out of a second comparison until this opening is dealt.
    for (const row of db.prepare(`SELECT m.key FROM practice_requests r
      JOIN curation_preparations p ON p.decision=r.decision
      JOIN curation_members m ON m.decision=p.decision WHERE p.status IN ('selected','ready')`).all())
      reserved.add(String(row.key));
  }
  return { requestedEvents, unplanned, reserved };
}

export function awaitingPreparation(db: DatabaseSync) {
  return db.prepare(`SELECT r.title,r.detail FROM practice_requests r
    LEFT JOIN curation_preparations p ON p.decision=r.decision
    WHERE r.decision IS NULL OR p.status='selected' ORDER BY r.rowid`).all()
    .map(row => ({ title: String(row.title), detail: String(row.detail) }));
}

/** Include served requests. A request with no named forms matches nothing. */
export function practiceRequestFor(db: DatabaseSync, form: string) {
  const row = db.prepare(`SELECT event FROM practice_requests r, json_each(r.forms) f
    WHERE f.value=? ORDER BY r.rowid DESC LIMIT 1`).get(form);
  return row && String(row.event);
}
