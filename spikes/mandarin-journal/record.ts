// The record: an append-only log of what the learner did (events), separate
// interpretations of those events (judgments), and the things the learner is
// training (targets). The journal blob still holds pieces and interface state;
// these tables sit beside it in the same SQLite file and commit with it.
import type { DatabaseSync } from 'node:sqlite';
import { learningDay, practiceDay } from './day.ts';

/**
 * Kinds of journal activity. Production kinds carry the learner's own language.
 * callback: feedback on the answer in `ref` reserved a later recall or revision in the same session.
 * lesson: the learner stepped through a lesson card; its context keeps the sentences
 * taught and the graduation policy assigned then. flag: the learner marked the
 * exercise answered in event `ref` as bad, so it counts for nothing.
 */
export type EventKind = 'externalLearningMoment' | 'chat' | 'ask' | 'annotation' | 'answer' | 'addWord' | 'capture' | 'reflect' | 'lesson' | 'refresh' | 'reminder' | 'callback' | 'flag' | 'knownContrast' | 'skip' | 'admissionWithdrawn' | 'admissionWithdrawalUndone';
/**
 * Events the judgment reads: language the tutor has already responded to. Chat
 * lines are read through their reflection, which carries the learner's lines
 * from that stretch and the takeaways they were shown.
 */
export const productionKinds: readonly EventKind[] = ['reflect', 'ask', 'annotation', 'answer'];

export type NewEvent = {
  id: string;
  /** ISO time, or null for history converted from journals that kept no time. */
  at: string | null;
  kind: EventKind;
  surface: string;
  /** The piece, thread, card or original answer the event concerns. */
  ref?: string;
  /** The learner's words, verbatim. */
  text: string;
  /** What the learner was responding to: a prompt, a quoted passage, the partner's last line. */
  context?: Record<string, unknown>;
  /** Target forms the exercise intended, if any. */
  targets?: string[];
};
export type RecordedEvent = Required<Omit<NewEvent, 'ref'>> & { ref: string | null; seq: number };

export type TargetKind = 'word' | 'expression' | 'construction';
export type TargetOrigin = 'saved' | 'imported' | 'noticed' | 'lookup';
export type HostedSummary = {
  mode: string;
  inStash: boolean;
  dismissed: boolean;
  addedAt: string | null;
  lastPractisedAt: string | null;
  dueAt: string | null;
  intervalHours: number | null;
  /** Production recall answers in the hosted app. */
  attempts: number;
  incorrect: number;
  lastIncorrectAt: string | null;
  /** The learner's latest wrong answers, newest first: often a confusable word. */
  recentMistakes: string[];
};
/** One noticed slip, shared by the new targets it produced. form is the expression to recall. */
export type NoticedCorrection = {
  eventId: string;
  line: string;
  flawedForm: string;
  form: string;
  relatedForms: string[];
  note: string;
};
export type Target = {
  id: number;
  form: string;
  kind: TargetKind;
  gloss: string | null;
  pinyin: string | null;
  origin: TargetOrigin;
  createdAt: string;
  hosted: HostedSummary | null;
  correction?: NoticedCorrection;
};

export type JudgmentRecord = { id: string; eventId: string; at: string; source: string; body: unknown };

export function createRecordTables(db: DatabaseSync) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS record_meta(key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS events(
      seq INTEGER PRIMARY KEY AUTOINCREMENT,
      id TEXT NOT NULL UNIQUE,
      at TEXT,
      kind TEXT NOT NULL,
      surface TEXT NOT NULL,
      ref TEXT,
      text TEXT NOT NULL,
      context_json TEXT NOT NULL DEFAULT '{}',
      targets_json TEXT NOT NULL DEFAULT '[]'
    );
    CREATE TABLE IF NOT EXISTS judgments(
      id TEXT PRIMARY KEY,
      event_id TEXT NOT NULL REFERENCES events(id),
      at TEXT NOT NULL,
      source TEXT NOT NULL,
      body_json TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS judgments_event ON judgments(event_id, source);
    CREATE INDEX IF NOT EXISTS events_withdrawals ON events(seq)
      WHERE kind IN ('admissionWithdrawn','admissionWithdrawalUndone');
    CREATE INDEX IF NOT EXISTS events_external_moment_at ON events(at) WHERE kind='externalLearningMoment';
    CREATE INDEX IF NOT EXISTS events_skip_at ON events(at) WHERE kind='skip';
    CREATE TABLE IF NOT EXISTS targets(
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      form TEXT NOT NULL UNIQUE,
      kind TEXT NOT NULL,
      gloss TEXT,
      pinyin TEXT,
      origin TEXT NOT NULL,
      created_at TEXT NOT NULL,
      hosted_json TEXT,
      correction_json TEXT
    );`);
  if (!db.prepare('PRAGMA table_info(targets)').all().some(column => column.name === 'correction_json'))
    db.exec('ALTER TABLE targets ADD COLUMN correction_json TEXT');
}

/** Whether a database file has the record tables yet (readers must not create them). */
export function hasRecord(db: DatabaseSync) {
  return !!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='events'").get();
}

export function appendEvent(db: DatabaseSync, e: NewEvent) {
  db.prepare(
    'INSERT OR IGNORE INTO events(id,at,kind,surface,ref,text,context_json,targets_json) VALUES (?,?,?,?,?,?,?,?)',
  ).run(e.id, e.at, e.kind, e.surface, e.ref ?? null, e.text, JSON.stringify(e.context ?? {}), JSON.stringify(e.targets ?? []));
}

export function addJudgment(db: DatabaseSync, j: JudgmentRecord) {
  db.prepare('INSERT INTO judgments(id,event_id,at,source,body_json) VALUES (?,?,?,?,?)').run(
    j.id, j.eventId, j.at, j.source, JSON.stringify(j.body),
  );
}

function eventFrom(row: Record<string, unknown>): RecordedEvent {
  return {
    seq: Number(row.seq),
    id: String(row.id),
    at: row.at === null ? null : String(row.at),
    kind: String(row.kind) as EventKind,
    surface: String(row.surface),
    ref: row.ref === null ? null : String(row.ref),
    text: String(row.text),
    context: JSON.parse(String(row.context_json)),
    targets: JSON.parse(String(row.targets_json)),
  };
}

export function eventById(db: DatabaseSync, id: string): RecordedEvent | undefined {
  const row = db.prepare('SELECT * FROM events WHERE id=?').get(id);
  return row ? eventFrom(row) : undefined;
}

/** The same UTC instants are interpreted in the learner's current time zone, including across DST. */
export function skippedPracticeForms(db: DatabaseSync, now: Date, zone: string): Set<string> {
  const today = learningDay(now, zone);
  const wakingDay = practiceDay(now, zone);
  const forms = new Set<string>();
  for (const row of db.prepare("SELECT * FROM events WHERE kind='skip' AND at >= ?")
    .all(new Date(now.getTime() - 2 * 86_400_000).toISOString())) {
    const event = eventFrom(row);
    // Unanswered skips last through the practice day. Feedback and legacy skips expire at midnight.
    if (event.at && (event.context.skipExercise ? practiceDay(event.at, zone) === wakingDay : learningDay(event.at, zone) === today)) {
      for (const form of event.targets) forms.add(form);
      if (Array.isArray(event.context.forms)) {
        for (const form of event.context.forms) if (typeof form === 'string') forms.add(form);
      }
    }
  }
  return forms;
}

export function recentExternalMoments(db: DatabaseSync, since: string, until: string) {
  return db.prepare("SELECT * FROM events WHERE kind='externalLearningMoment' AND at BETWEEN ? AND ?")
    .all(since, until).map(eventFrom);
}

export function recentRefreshSentences(db: DatabaseSync, form: string): string[] {
  return db.prepare(`SELECT json_extract(context_json, '$.sentence') AS sentence FROM events
    WHERE kind = 'refresh' AND json_extract(targets_json, '$[0]') = ? ORDER BY seq DESC LIMIT 24`)
    .all(form).map(row => String(row.sentence));
}

export function events(db: DatabaseSync, scope: 'all' | 'withdrawals' = 'all'): RecordedEvent[] {
  const where = scope === 'withdrawals' ? "WHERE kind IN ('admissionWithdrawn','admissionWithdrawalUndone')" : '';
  return db.prepare(`SELECT * FROM events ${where} ORDER BY seq`).all().map(eventFrom);
}

/**
 * The newest production event since `since` without a judgment from any of `sources`.
 * Converted history predates `since` and is never sent to the model.
 */
export function nextUnjudged(db: DatabaseSync, sources: [string, ...string[]], since: string): RecordedEvent | undefined {
  const marks = productionKinds.map(() => '?').join(',');
  const sourceMarks = sources.map(() => '?').join(',');
  const row = db
    .prepare(
      `SELECT * FROM events e WHERE kind IN (${marks}) AND at >= ?
         AND NOT EXISTS (SELECT 1 FROM judgments j WHERE j.event_id = e.id AND j.source IN (${sourceMarks}))
         AND NOT (kind = 'ask' AND text = '' AND json_extract(context_json, '$.attachmentId') IS NOT NULL
                  AND json_extract(context_json, '$.imageEvidence') IS NULL)
         AND NOT (kind = 'answer' AND json_extract(context_json, '$.kind') IN ('choice', 'recall', 'read', 'revision'))
       ORDER BY seq DESC LIMIT 1`,
    )
    .get(...productionKinds, since, ...sources);
  return row ? eventFrom(row) : undefined;
}

export function judgments(db: DatabaseSync, scope: 'all' | 'admission' = 'all'): JudgmentRecord[] {
  const where = scope === 'admission' ? "WHERE source LIKE '%admit-v%'" : '';
  return db
    .prepare(`SELECT * FROM judgments ${where} ORDER BY at,rowid`)
    .all()
    .map((row) => ({
      id: String(row.id),
      eventId: String(row.event_id),
      at: String(row.at),
      source: String(row.source),
      body: JSON.parse(String(row.body_json)),
    }));
}

/**
 * Model notice judgments made on the learner's day (in zone), for the daily limit.
 * Admission judgments are not limited.
 */
export function judgedToday(db: DatabaseSync, zone: string, now = new Date()) {
  const today = learningDay(now, zone);
  // The learner's day began at most 25 hours ago (a DST day is 25 hours long).
  const since = new Date(now.getTime() - 27 * 3_600_000).toISOString();
  return db
    .prepare("SELECT at FROM judgments WHERE source LIKE 'model:%notice-v%' AND at >= ?")
    .all(since)
    .filter((row) => learningDay(String(row.at), zone) === today).length;
}

function targetFrom(row: Record<string, unknown>): Target {
  return {
    id: Number(row.id),
    form: String(row.form),
    kind: String(row.kind) as TargetKind,
    gloss: row.gloss === null ? null : String(row.gloss),
    pinyin: row.pinyin === null ? null : String(row.pinyin),
    origin: String(row.origin) as TargetOrigin,
    createdAt: String(row.created_at),
    ...(row.correction_json ? { correction: JSON.parse(String(row.correction_json)) as NoticedCorrection } : {}),
    hosted: row.hosted_json ? (JSON.parse(String(row.hosted_json)) as HostedSummary) : null,
  };
}

export function targets(db: DatabaseSync, ids?: readonly number[]): Target[] {
  if (!ids) return db.prepare('SELECT * FROM targets ORDER BY id').all().map(targetFrom);
  if (!ids.length) return [];
  return db.prepare('SELECT * FROM targets WHERE id IN (SELECT value FROM json_each(?)) ORDER BY id')
    .all(JSON.stringify(ids)).map(targetFrom);
}

export function targetByForm(db: DatabaseSync, form: string): Target | undefined {
  const row = db.prepare('SELECT * FROM targets WHERE form=?').get(form);
  return row && targetFrom(row);
}

/**
 * Adds a target, or fills in what an existing one with the same form lacks.
 * Identity is the exact form for now; the agent will own merging later.
 */
export function upsertTarget(
  db: DatabaseSync,
  t: { form: string; kind?: TargetKind; gloss?: string | null; pinyin?: string | null; origin: TargetOrigin; at: string; hosted?: HostedSummary; correction?: NoticedCorrection },
) {
  const form = t.form.trim();
  if (!form) throw new Error('A target needs a form');
  db.prepare(
    `INSERT INTO targets(form,kind,gloss,pinyin,origin,created_at,hosted_json,correction_json) VALUES (?,?,?,?,?,?,?,?)
     ON CONFLICT(form) DO UPDATE SET
       origin = CASE WHEN excluded.origin = 'saved' THEN 'saved' ELSE targets.origin END,
       gloss = CASE WHEN targets.origin='lookup' AND excluded.origin='saved' THEN coalesce(excluded.gloss, targets.gloss)
                    ELSE coalesce(targets.gloss, excluded.gloss) END,
       pinyin = CASE WHEN targets.origin='lookup' AND excluded.origin='saved' THEN coalesce(excluded.pinyin, targets.pinyin)
                     ELSE coalesce(targets.pinyin, excluded.pinyin) END,
       correction_json = coalesce(targets.correction_json, excluded.correction_json),
       hosted_json = coalesce(excluded.hosted_json, targets.hosted_json)`,
  ).run(form, t.kind ?? 'word', t.gloss ?? null, t.pinyin ?? null, t.origin, t.at, t.hosted ? JSON.stringify(t.hosted) : null,
    t.correction ? JSON.stringify(t.correction) : null);
}

/** Forms of known targets that occur in a text, longest first. Single characters are too ambiguous to match. */
export function formsIn(text: string, forms: Iterable<string>) {
  const found: string[] = [];
  for (const form of forms) if (form.length > 1 && text.includes(form)) found.push(form);
  return found.sort((a, b) => b.length - a.length).slice(0, 20);
}

export function meta(db: DatabaseSync, key: string) {
  const row = db.prepare('SELECT value FROM record_meta WHERE key=?').get(key);
  return row ? String(row.value) : undefined;
}
export function setMeta(db: DatabaseSync, key: string, value: string) {
  db.prepare('INSERT INTO record_meta VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(key, value);
}
