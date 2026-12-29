// Access to the learner's event history, target identities and delivery receipts.
// Queries return domain records. Both implementations operate within the
// caller's transaction and leave eligibility and scheduling to the caller.
import { isUnit, type Store, type Records } from './unit.ts';
import type { AdmissionBody } from '../intake/admission.ts';
import type { State } from '../journal.ts';
import type { EventKind, HostedSummary, JudgmentRecord, NewEvent, NoticedCorrection, RecordedEvent, Target,
  TargetKind, TargetOrigin } from './record.ts';

export function createRecordTables(db: Store) {
  if (isUnit(db)) return;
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
    CREATE INDEX IF NOT EXISTS events_reflections ON events(ref,seq) WHERE kind='reflect';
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
export function hasRecord(db: Store) {
  return isUnit(db) || !!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='events'").get();
}

export function appendEvent(db: Store, e: NewEvent) {
  const row = { id: e.id, at: e.at, kind: e.kind, surface: e.surface, ref: e.ref ?? null, text: e.text,
    context_json: JSON.stringify(e.context ?? {}), targets_json: JSON.stringify(e.targets ?? []) };
  if (isUnit(db)) {
    if (db.rows.events.some(event => event.id === e.id)) return;
    db.rows.events.push({ seq: db.next('events'), ...row });
    db.dirty = true;
  } else {
    db.prepare('INSERT OR IGNORE INTO events(id,at,kind,surface,ref,text,context_json,targets_json) VALUES (?,?,?,?,?,?,?,?)')
      .run(row.id, row.at, row.kind, row.surface, row.ref, row.text, row.context_json, row.targets_json);
  }
}

export function addJudgment(db: Store, j: JudgmentRecord) {
  const body = JSON.stringify(j.body);
  if (isUnit(db)) {
    db.rows.judgments.push({ id: j.id, event_id: j.eventId, at: j.at, source: j.source, body_json: body });
    db.dirty = true;
  } else {
    db.prepare('INSERT INTO judgments(id,event_id,at,source,body_json) VALUES (?,?,?,?,?)')
      .run(j.id, j.eventId, j.at, j.source, body);
  }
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

export function eventById(db: Store, id: string): RecordedEvent | undefined {
  const row = isUnit(db) ? db.rows.events.find(e => e.id === id) : db.prepare('SELECT * FROM events WHERE id=?').get(id);
  return row ? eventFrom(row) : undefined;
}

/** Home needs dates and the room of origin, without loading event bodies
 * or scanning the whole hosted ledger once per message. */
export function messageEvents(db: Store) {
  const events = new Map<string, { at: string | null; surface: string; seq: number }>();
  if (!hasRecord(db)) return events;
  const rows = isUnit(db) ? db.rows.events.filter(e => ['chat', 'ask', 'capture', 'addWord', 'annotation'].includes(e.kind))
    : db.prepare("SELECT id, at, surface, seq FROM events WHERE kind IN ('chat','ask','capture','addWord','annotation')").iterate();
  for (const row of rows) events.set(String(row.id), {
    at: row.at === null ? null : String(row.at), surface: String(row.surface), seq: Number(row.seq),
  });
  return events;
}

export function skipsSince(db: Store, since: string) {
  const rows = isUnit(db) ? db.rows.events.filter(e => e.kind === 'skip' && e.at && e.at >= since)
    : db.prepare("SELECT * FROM events WHERE kind='skip' AND at >= ?").all(since);
  return rows.map(eventFrom);
}

export function recentExternalMoments(db: Store, since: string, until: string) {
  if (isUnit(db)) return db.rows.events.filter(e => e.kind === 'externalLearningMoment' && e.at && e.at >= since && e.at <= until).map(eventFrom);
  return db.prepare("SELECT * FROM events WHERE kind='externalLearningMoment' AND at BETWEEN ? AND ?")
    .all(since, until).map(eventFrom);
}

export function recentRefreshSentences(db: Store, form: string): string[] {
  if (isUnit(db)) return db.rows.events.filter(e => e.kind === 'refresh' && JSON.parse(e.targets_json)[0] === form)
    .slice(-24).reverse().map(e => String(JSON.parse(e.context_json).sentence));
  return db.prepare(`SELECT json_extract(context_json, '$.sentence') AS sentence FROM events
    WHERE kind = 'refresh' AND json_extract(targets_json, '$[0]') = ? ORDER BY seq DESC LIMIT 24`)
    .all(form).map(row => String(row.sentence));
}

export function events(db: Store, scope: 'all' | 'withdrawals' = 'all'): RecordedEvent[] {
  if (isUnit(db)) return db.rows.events.filter(e => scope === 'all' || e.kind === 'admissionWithdrawn' || e.kind === 'admissionWithdrawalUndone').map(eventFrom);
  const where = scope === 'withdrawals' ? "WHERE kind IN ('admissionWithdrawn','admissionWithdrawalUndone')" : '';
  return db.prepare(`SELECT * FROM events ${where} ORDER BY seq`).all().map(eventFrom);
}

// Stream newest first. The caller usually needs just one eligible event.
export function* unjudgedEvents(db: Store, kinds: readonly EventKind[], sources: readonly string[], since: string) {
  if (isUnit(db)) {
    const judged = new Set(db.rows.judgments.filter(j => sources.includes(j.source)).map(j => j.event_id));
    for (let i = db.rows.events.length - 1; i >= 0; i--) {
      const row = db.rows.events[i];
      if (row.at && row.at >= since && kinds.includes(row.kind as EventKind) && !judged.has(row.id)) yield eventFrom(row);
    }
    return;
  }
  const rows = db.prepare(`SELECT * FROM events e WHERE at >= ? AND kind IN (${kinds.map(() => '?').join()})
    AND NOT EXISTS (SELECT 1 FROM judgments j WHERE j.event_id=e.id AND j.source IN (${sources.map(() => '?').join()}))
    ORDER BY seq DESC`);
  for (const row of rows.iterate(since, ...kinds, ...sources)) yield eventFrom(row);
}

export function judgments(db: Store, scope: 'all' | 'admission' = 'all'): JudgmentRecord[] {
  const where = scope === 'admission' ? "WHERE source LIKE '%admit-v%'" : '';
  return (isUnit(db) ? db.rows.judgments.filter(j => scope === 'all' || /admit-v/i.test(j.source))
    .sort((a, b) => a.at.localeCompare(b.at)) : db.prepare(`SELECT * FROM judgments ${where} ORDER BY at,rowid`).all())
    .map((row) => ({
      id: String(row.id),
      eventId: String(row.event_id),
      at: String(row.at),
      source: String(row.source),
      body: JSON.parse(String(row.body_json)),
    }));
}

export function noticeTimesSince(db: Store, since: string): string[] {
  const rows = isUnit(db) ? db.rows.judgments.filter(j => j.at >= since && /^model:.*notice-v/i.test(j.source) &&
      (JSON.parse(j.body_json).chatBatch ?? j.event_id) === j.event_id)
    : db.prepare(`SELECT at FROM judgments WHERE source LIKE 'model:%notice-v%' AND at >= ?
        AND (body_json ->> 'chatBatch' IS NULL OR body_json ->> 'chatBatch' = event_id)`).all(since);
  return rows.map(row => String(row.at));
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

export function targets(db: Store, ids?: readonly number[]): Target[] {
  if (isUnit(db)) {
    if (!ids) return db.rows.targets.map(targetFrom);
    const selected = new Set(ids);
    return db.rows.targets.filter(t => selected.has(t.id)).map(targetFrom);
  }
  if (!ids) return db.prepare('SELECT * FROM targets ORDER BY id').all().map(targetFrom);
  if (!ids.length) return [];
  return db.prepare('SELECT * FROM targets WHERE id IN (SELECT value FROM json_each(?)) ORDER BY id')
    .all(JSON.stringify(ids)).map(targetFrom);
}

export function targetByForm(db: Store, form: string): Target | undefined {
  const row = isUnit(db) ? db.rows.targets.find(t => t.form === form) : db.prepare('SELECT * FROM targets WHERE form=?').get(form);
  return row && targetFrom(row);
}

export function saveTarget(db: Store, next: Omit<Target, 'id'>, existingId?: number) {
  const { form, kind, gloss, pinyin, origin, createdAt, hosted, correction } = next;
  const row = { form, kind, gloss, pinyin, origin, created_at: createdAt,
    hosted_json: hosted ? JSON.stringify(hosted) : null, correction_json: correction ? JSON.stringify(correction) : null };
  if (isUnit(db)) {
    if (existingId !== undefined) Object.assign(db.rows.targets.find(r => r.id === existingId)!, row);
    else db.rows.targets.push({ id: db.next('targets'), ...row });
    db.dirty = true;
  } else db.prepare(`INSERT INTO targets(form,kind,gloss,pinyin,origin,created_at,hosted_json,correction_json) VALUES (?,?,?,?,?,?,?,?)
    ON CONFLICT(form) DO UPDATE SET origin=excluded.origin,gloss=excluded.gloss,pinyin=excluded.pinyin,
    correction_json=excluded.correction_json,hosted_json=excluded.hosted_json`)
    .run(form, kind, gloss, pinyin, origin, createdAt, row.hosted_json, row.correction_json);
}

export function meta(db: Store, key: string) {
  const row = isUnit(db) ? db.rows.record_meta.find(r => r.key === key) : db.prepare('SELECT value FROM record_meta WHERE key=?').get(key);
  return row ? String(row.value) : undefined;
}
export function setMeta(db: Store, key: string, value: string) {
  if (isUnit(db)) {
    const row = db.rows.record_meta.find(r => r.key === key);
    if (row) row.value = value;
    else db.rows.record_meta.push({ key, value });
    db.dirty = true;
    return;
  }
  db.prepare('INSERT INTO record_meta VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(key, value);
}

export function unflagged(db: Store, kind: EventKind, since = '') {
  if (isUnit(db)) {
    const flags = new Set(db.rows.events.filter(e => e.kind === 'flag').map(e => e.ref));
    return db.rows.events.filter(e => e.kind === kind && e.at && e.at >= since && !flags.has(e.id)).map(eventFrom);
  }
  return db.prepare(`SELECT * FROM events WHERE kind=? AND at>=?
    AND id NOT IN (SELECT ref FROM events WHERE kind='flag' AND ref IS NOT NULL) ORDER BY seq`)
    .all(kind, since).map(eventFrom);
}

export function lessonsSince(db: Store, since: string) {
  if (isUnit(db)) {
    const targets = new Map(db.rows.targets.map(t => [t.form, t]));
    return db.rows.events.filter(e => e.kind === 'lesson' && e.at && e.at >= since).reverse().flatMap(row => {
      const { context, targets: forms } = eventFrom(row);
      return forms.map(form => ({ at: row.at!, context, form,
        gloss: targets.get(form)?.gloss ?? null, pinyin: targets.get(form)?.pinyin ?? null }));
    });
  }
  return db.prepare(`SELECT e.at, e.context_json, word.value AS form, t.gloss, t.pinyin
    FROM events e, json_each(e.targets_json) word LEFT JOIN targets t ON t.form = word.value
    WHERE e.kind = 'lesson' AND e.at >= ? ORDER BY e.seq DESC`).all(since).map(row => ({
      at: String(row.at), context: JSON.parse(String(row.context_json)) as RecordedEvent['context'], form: String(row.form),
      gloss: row.gloss === null ? null : String(row.gloss), pinyin: row.pinyin === null ? null : String(row.pinyin),
    }));
}

export function lookupAdmissions(db: Store) {
  if (!isUnit(db) && !db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='lookup_admissions'").get()) return [];
  const rows = isUnit(db) ? db.rows.lookup_admissions
    : db.prepare('SELECT source, body_json, at FROM lookup_admissions ORDER BY rowid').all();
  return rows.map(row => ({ at: String(row.at), source: String(row.source), body: JSON.parse(String(row.body_json)) as AdmissionBody }));
}

export function appendLookupAdmission(db: Store, source: string, body: AdmissionBody, at: string) {
  const serialized = JSON.stringify(body);
  if (isUnit(db)) {
    db.rows.lookup_admissions.push({ at, source, body_json: serialized });
    db.dirty = true;
  } else {
    db.exec('CREATE TABLE IF NOT EXISTS lookup_admissions(at TEXT NOT NULL, source TEXT NOT NULL, body_json TEXT NOT NULL)');
    db.prepare('INSERT INTO lookup_admissions(at,source,body_json) VALUES (?,?,?)').run(at, source, serialized);
  }
}

export function createTeachingTables(db: Store) {
  if (isUnit(db)) return;
  db.exec(`
      CREATE TABLE IF NOT EXISTS practice_presentations(
        session_id TEXT NOT NULL, card_id TEXT NOT NULL, at TEXT NOT NULL, PRIMARY KEY(session_id,card_id));
      CREATE TABLE IF NOT EXISTS teaching_events(
        id INTEGER PRIMARY KEY, receipt TEXT NOT NULL UNIQUE,
        event_id TEXT REFERENCES events(id), card_id TEXT, kind TEXT NOT NULL,
        at TEXT NOT NULL, objective TEXT NOT NULL, excerpt TEXT NOT NULL, forms_json TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS teaching_card ON teaching_events(card_id);
      CREATE INDEX IF NOT EXISTS teaching_event ON teaching_events(event_id);`);
}

type TeachingRow = Records['teaching_events'][number];
export function insertTeaching(db: Store, teaching: {
  receipt: string; event?: string; card?: string; kind: string; objective: string; excerpt: string; forms?: string[];
}, at: string) {
  const { receipt, event, card, kind, objective, excerpt, forms = [] } = teaching;
  const row = { receipt, event_id: event ?? null, card_id: card ?? null, kind, at, objective, excerpt, forms_json: JSON.stringify(forms) };
  if (isUnit(db)) {
    if (db.rows.teaching_events.some(t => t.receipt === row.receipt)) return;
    const id = db.next('teaching_events');
    db.rows.teaching_events.push({ id, ...row });
    db.dirty = true;
    return id;
  }
  const inserted = db.prepare(`INSERT INTO teaching_events(receipt,event_id,card_id,kind,at,objective,excerpt,forms_json)
    VALUES (?,?,?,?,?,?,?,?) ON CONFLICT(receipt) DO NOTHING`)
    .run(row.receipt, row.event_id, row.card_id, row.kind, row.at, row.objective, row.excerpt, row.forms_json);
  if (inserted.changes) return Number(inserted.lastInsertRowid);
}

export function revisionForCard(db: Store, card: string) {
  if (isUnit(db)) {
    const serving = db.rows.curation_servings.filter(s => s.card === card && s.decision).sort((a, b) => a.at.localeCompare(b.at))[0];
    const plan = serving && db.rows.curation_preparations.find(p => p.decision === serving.decision);
    return plan && db.rows.curation_revisions.find(r => r.id === plan.revision);
  }
  if (!db.prepare("SELECT 1 FROM sqlite_schema WHERE name='opportunity_teaching'").get()) return;
  const row = db.prepare(`SELECT r.id, r.focus FROM curation_servings s JOIN curation_preparations p ON s.decision=p.decision
    JOIN curation_revisions r ON r.id=p.revision WHERE s.card=? ORDER BY s.at LIMIT 1`).get(card);
  return row && { id: String(row.id), focus: String(row.focus) };
}

export function linkTeaching(db: Store, revision: string, teachingId: number, objective: string) {
  if (isUnit(db)) {
    db.rows.opportunity_teaching.push({ revision, teaching_id: teachingId, objective });
    db.dirty = true;
  } else {
    db.prepare('INSERT INTO opportunity_teaching(revision,teaching_id,objective) VALUES (?,?,?)').run(revision, teachingId, objective);
  }
}

export function latestEventSequence(db: Store) {
  return isUnit(db) ? db.rows.events.at(-1)?.seq ?? 0 : Number(db.prepare('SELECT max(seq) AS n FROM events').get()!.n);
}

export function eventsAfter(db: Store, seq: number, kinds: readonly EventKind[]) {
  if (isUnit(db)) {
    const start = db.rows.events.findLastIndex(row => row.seq <= seq) + 1;
    return db.rows.events.slice(start).filter(row => kinds.includes(row.kind as EventKind)).map(eventFrom);
  }
  return db.prepare(`SELECT * FROM events WHERE seq>? AND kind IN (${kinds.map(() => '?').join()}) ORDER BY seq`)
    .all(seq, ...kinds).map(eventFrom);
}

export function attemptForDisplay(db: Store, id: string): State['attempts'][number] | undefined {
  if (isUnit(db)) return db.attempts.find(a => a.id === id);
  const row = db.prepare('SELECT body FROM practice_attempts WHERE id=?').get(id);
  return row && JSON.parse(String(row.body));
}

export function deckForDisplay(db: Store): State['practice'] {
  if (isUnit(db)) return db.practice;
  return JSON.parse(String(db.prepare('SELECT practice FROM practice_state WHERE id=1').get()!.practice));
}

export function insertPresentation(db: Store, session: string, card: string, at: string) {
  if (isUnit(db)) {
    const seen = db.rows.practice_presentations.some(p => p.session_id === session && p.card_id === card);
    if (!seen) {
      db.rows.practice_presentations.push({ session_id: session, card_id: card, at });
      db.dirty = true;
    }
  } else {
    db.prepare('INSERT OR IGNORE INTO practice_presentations(session_id,card_id,at) VALUES (?,?,?)').run(session, card, at);
  }
}

export function deliveryEventId(db: Store, teachingId: number) {
  const row = isUnit(db) ? db.rows.teaching_events.find(t => t.id === teachingId)
    : db.prepare('SELECT event_id FROM teaching_events WHERE id=?').get(teachingId);
  return typeof row?.event_id === 'string' ? row.event_id : undefined;
}

export function flaggedTeaching(db: Store) {
  if (isUnit(db)) {
    const flags = new Set(db.rows.events.filter(e => e.kind === 'flag').map(f => f.ref));
    const cards = new Set(db.rows.events.filter(e => flags.has(e.id)).map(e => e.ref));
    return new Set(db.rows.teaching_events.filter(t => t.event_id ? flags.has(t.event_id) : t.card_id && cards.has(t.card_id))
      .map(t => t.id));
  }
  return new Set(db.prepare(`SELECT t.id FROM teaching_events t JOIN events a
    ON a.id=t.event_id OR (t.event_id IS NULL AND a.ref=t.card_id)
    JOIN events f ON f.kind='flag' AND f.ref=a.id`).all().map(row => Number(row.id)));
}

export function matchingTeaching(db: Store, forms: string[], eventIds: string[]) {
  const matches = (row: Pick<TeachingRow, 'id' | 'objective' | 'excerpt' | 'forms_json'>) => ({
    id: row.id, objective: row.objective, excerpt: row.excerpt, taught: JSON.parse(row.forms_json) as string[],
  });
  if (isUnit(db)) {
    const excluded = flaggedTeaching(db);
    const events = new Set(eventIds);
    const requested = new Set(forms);
    return db.rows.teaching_events.flatMap(row => {
      if (excluded.has(row.id)) return [];
      const result = matches(row);
      return (row.event_id && events.has(row.event_id)) || result.taught.some(form => requested.has(form)) ? [result] : [];
    });
  }
  if (!db.prepare("SELECT 1 FROM sqlite_schema WHERE name='teaching_events'").get()) return [];
  const rows = db.prepare(`SELECT id,forms_json,objective,excerpt FROM teaching_events t
    WHERE (event_id IN (SELECT value FROM json_each(?)) OR EXISTS (
      SELECT 1 FROM json_each(t.forms_json) WHERE value IN (SELECT value FROM json_each(?))))
      AND NOT EXISTS (SELECT 1 FROM events f JOIN events a ON f.ref=a.id WHERE f.kind='flag'
        AND (a.id=t.event_id OR (t.event_id IS NULL AND a.ref=t.card_id)))
    ORDER BY id`).all(JSON.stringify(eventIds), JSON.stringify(forms));
  return rows.map(row => matches({ id: Number(row.id), objective: String(row.objective), excerpt: String(row.excerpt),
    forms_json: String(row.forms_json) }));
}

// A reflection owns all preceding turns of its thread, including while
// the notice based on that reflection is still waiting for the daily budget.
export function pendingChats(db: Store): RecordedEvent[] {
  if (isUnit(db)) {
    const checked = new Set(db.rows.judgments.filter(j => j.source.includes('chat/notice-v')).map(j => j.event_id));
    const reflected = new Set<string>();
    const pending: RecordedEvent[] = [];
    for (let i = db.rows.events.length - 1; i >= 0; i--) {
      const row = db.rows.events[i];
      if (!row.ref) continue;
      if (row.kind === 'reflect') reflected.add(row.ref);
      if (row.kind === 'chat' && !checked.has(row.id) && !reflected.has(row.ref)) pending.push(eventFrom(row));
    }
    return pending.reverse();
  }
  return db.prepare(`SELECT * FROM events e WHERE kind='chat' AND context_json ->> 'noticeAfter' IS NOT NULL
    AND NOT EXISTS (SELECT 1 FROM judgments j WHERE j.event_id=e.id AND j.source LIKE '%chat/notice-v%')
    AND NOT EXISTS (SELECT 1 FROM events r WHERE r.kind='reflect' AND r.ref=e.ref AND r.seq>e.seq)
    ORDER BY seq`).all().map(eventFrom);
}

export function checkedChatIds(db: Store, ids: string[]): Set<string> {
  if (isUnit(db)) {
    const selected = new Set(ids);
    return new Set(db.rows.judgments.filter(j => selected.has(j.event_id) && j.source.includes('chat/notice-v') &&
      !JSON.parse(j.body_json).failed).map(j => j.event_id));
  }
  return new Set(db.prepare(`SELECT event_id FROM judgments WHERE event_id IN (SELECT value FROM json_each(?))
    AND source LIKE '%chat/notice-v%' AND body_json ->> 'failed' IS NULL`).all(JSON.stringify(ids)).map(row => String(row.event_id)));
}
