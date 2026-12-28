// Bootstrap for local journals and read-only queries used by private CLI
// reports. None of these opens a learner database at module initialization.
import type { DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';
import { openLocal } from '../storage/unit.ts';
import { openWritingEnabled } from './open-writing.ts';

export function initializeRequests(db: DatabaseSync) {
  db.exec(`CREATE TABLE IF NOT EXISTS practice_requests(
    event TEXT PRIMARY KEY REFERENCES events(id), title TEXT NOT NULL, detail TEXT NOT NULL,
    forms TEXT NOT NULL, encounter TEXT NOT NULL, decision TEXT REFERENCES curation_preparations(decision));
    CREATE INDEX IF NOT EXISTS practice_request_decision ON practice_requests(decision)`);
}

export function initializeHistory(db: DatabaseSync) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS curation_passes(
      seq INTEGER PRIMARY KEY, id TEXT NOT NULL UNIQUE, at TEXT NOT NULL, day TEXT NOT NULL, trigger TEXT NOT NULL,
      previous TEXT REFERENCES curation_passes(id), model TEXT NOT NULL, version TEXT NOT NULL, instructions TEXT NOT NULL,
      prompt_hash TEXT NOT NULL, effort TEXT NOT NULL, usage_json TEXT, raw_json TEXT, failure TEXT,
      input_json TEXT NOT NULL, event_ids_json TEXT NOT NULL, lookup_hash TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS curation_opportunities(id TEXT PRIMARY KEY, keys_json TEXT NOT NULL UNIQUE);
    CREATE TABLE IF NOT EXISTS curation_revisions(
      id TEXT PRIMARY KEY, opportunity TEXT NOT NULL REFERENCES curation_opportunities(id),
      pass TEXT NOT NULL REFERENCES curation_passes(id), predecessors_json TEXT NOT NULL, reason TEXT NOT NULL,
      forms_json TEXT NOT NULL, evidence_json TEXT NOT NULL, focus TEXT NOT NULL, objectives_json TEXT NOT NULL,
      introduction TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS curation_decisions(
      id TEXT PRIMARY KEY, pass TEXT NOT NULL REFERENCES curation_passes(id),
      revision TEXT NOT NULL REFERENCES curation_revisions(id), disposition TEXT NOT NULL, rank INTEGER,
      body_json TEXT NOT NULL, UNIQUE(pass,rank), UNIQUE(pass,revision));
    CREATE TABLE IF NOT EXISTS curation_members(
      pass TEXT NOT NULL REFERENCES curation_passes(id), candidate TEXT NOT NULL, key TEXT NOT NULL,
      forms_json TEXT NOT NULL, decision TEXT REFERENCES curation_decisions(id), assessment TEXT,
      PRIMARY KEY(pass,candidate), UNIQUE(pass,key));
    CREATE INDEX IF NOT EXISTS curation_members_key ON curation_members(key);
    CREATE TABLE IF NOT EXISTS opportunity_teaching(
      revision TEXT NOT NULL REFERENCES curation_revisions(id), teaching_id INTEGER NOT NULL, objective TEXT NOT NULL,
      PRIMARY KEY(revision,teaching_id));
  `);
  // Older passes sent the complete input_json. Leave those records untouched.
  if (!db.prepare("SELECT 1 FROM pragma_table_info('curation_passes') WHERE name='snapshot_json'").get())
    db.exec('ALTER TABLE curation_passes ADD COLUMN snapshot_json TEXT');
  if (!db.prepare("SELECT 1 FROM pragma_table_info('curation_passes') WHERE name='stock_json'").get())
    db.exec('ALTER TABLE curation_passes ADD COLUMN stock_json TEXT');
  if (!db.prepare("SELECT 1 FROM pragma_table_info('curation_passes') WHERE name='review_cause'").get())
    db.exec('ALTER TABLE curation_passes ADD COLUMN review_cause TEXT');
  for (const table of ['curation_passes', 'curation_opportunities', 'curation_revisions', 'curation_decisions', 'curation_members'])
    for (const verb of ['UPDATE', 'DELETE'])
      db.exec(`CREATE TRIGGER IF NOT EXISTS ${table}_no_${verb} BEFORE ${verb} ON ${table}
        BEGIN SELECT RAISE(ABORT, 'Curation history is append-only'); END;`);
}

export function initializeCuration(db: DatabaseSync) {
  initializeHistory(db);
  db.exec(`
    CREATE TABLE IF NOT EXISTS curation_preparations(
      decision TEXT PRIMARY KEY REFERENCES curation_decisions(id), revision TEXT NOT NULL,
      status TEXT NOT NULL, at TEXT NOT NULL, detail TEXT NOT NULL, card TEXT, plan TEXT NOT NULL,
      attempts TEXT NOT NULL DEFAULT '[]');
    CREATE INDEX IF NOT EXISTS curation_prepared ON curation_preparations(status);
    CREATE TABLE IF NOT EXISTS curation_servings(
      session TEXT NOT NULL, card TEXT NOT NULL, position INTEGER NOT NULL, at TEXT NOT NULL,
      decision TEXT REFERENCES curation_decisions(id), reason TEXT NOT NULL, detail TEXT NOT NULL,
      PRIMARY KEY(session,card,position));
    CREATE TABLE IF NOT EXISTS curation_worker(
      id INTEGER PRIMARY KEY CHECK (id=1), pid INTEGER, owner TEXT, compared TEXT);
    INSERT OR IGNORE INTO curation_worker(id) VALUES (1);
  `);
  initializeRequests(db);
  // An older server may still own a comparison or request writer outside
  // SQLite. Its publication must obey the new policy even on that connection.
  db.exec(`CREATE TRIGGER IF NOT EXISTS retire_reminders
    AFTER UPDATE OF status ON curation_preparations
    WHEN NEW.status='ready' AND (NEW.card->>'kind'='reminder' OR NEW.plan->>'$.group.introduction'='reminder')
    BEGIN
      UPDATE practice_requests SET decision=NULL WHERE decision=NEW.decision;
      UPDATE curation_preparations SET status='invalidated',detail='Reminder retired' WHERE decision=NEW.decision;
    END`);
  if (openWritingEnabled) db.exec('DROP TRIGGER IF EXISTS pause_open_writing');
  else db.exec(`CREATE TRIGGER IF NOT EXISTS pause_open_writing
    AFTER UPDATE OF status ON curation_preparations
    WHEN NEW.status='ready' AND NEW.card->>'kind'='open'
    BEGIN
      UPDATE practice_requests SET decision=NULL WHERE decision=NEW.decision;
      UPDATE curation_preparations SET status='invalidated',detail='Open writing paused' WHERE decision=NEW.decision;
    END`);
  // A review writer can be running when Daily mix needs its next tutor batch.
  // Keep both claims on the same singleton, independent across server handles.
  if (!db.prepare("SELECT 1 FROM pragma_table_info('curation_worker') WHERE name='review_owner'").get())
    db.exec('ALTER TABLE curation_worker ADD COLUMN review_pid INTEGER; ALTER TABLE curation_worker ADD COLUMN review_owner TEXT');
  // Remember the first rejection if we restart mid-retry.
  if (!db.prepare("SELECT 1 FROM pragma_table_info('curation_preparations') WHERE name='attempts'").get())
    db.exec("ALTER TABLE curation_preparations ADD COLUMN attempts TEXT NOT NULL DEFAULT '[]'");
  if (!db.prepare("SELECT 1 FROM pragma_table_info('curation_preparations') WHERE name='retired_in'").get()) {
    // Only the old speculative tail expires. Preserve requests, attempts
    // awaiting retry and every validated card, including a legacy fallback.
    db.exec(`ALTER TABLE curation_preparations ADD COLUMN retired_in TEXT;
      UPDATE curation_preparations SET retired_in='legacy' WHERE status='invalidated';
      UPDATE curation_preparations SET status='ready',detail='Kept on upgrade' WHERE status='reserve';
      UPDATE curation_preparations SET status='deferred',detail='Unwritten legacy ranking'
        WHERE status='selected' AND card IS NULL AND json_array_length(attempts)=0
        AND NOT EXISTS (SELECT 1 FROM practice_requests r WHERE r.decision=curation_preparations.decision)`);
  }
}

export type LocalSnapshot = DatabaseSync;

export function openSnapshot(path: string, immutable = false) {
  return openLocal(immutable ? pathToFileURL(path).href + '?immutable=1' : path, { readOnly: true });
}

export function comparisonTrace(db: LocalSnapshot, id: string) {
  const row = db.prepare('SELECT * FROM curation_passes WHERE id=?').get(id)!;
  const members = db.prepare('SELECT candidate, key, decision, assessment FROM curation_members WHERE pass=?').all(id);
  const retired = row.stock_json ? db.prepare('SELECT decision,detail AS reason FROM curation_preparations WHERE retired_in=?').all(id) : [];
  return { row, members, retired };
}

export function assignmentTrace(db: LocalSnapshot, session?: string, form?: string, pass?: string) {
  if (!db.prepare("SELECT 1 FROM sqlite_schema WHERE name='curation_servings'").get())
    throw new Error('No practice curation history in this journal.');
  if (pass) {
    const row = pass === 'latest' ? db.prepare("SELECT id FROM curation_passes WHERE trigger != 'schedule' ORDER BY seq DESC LIMIT 1").get()
      : db.prepare('SELECT id FROM curation_passes WHERE id=?').get(pass);
    if (!row) throw new Error('No matching comparison.');
    return { session, form, cards: [], passIds: [String(row.id)] };
  }
  if (session === 'latest') {
    const row = db.prepare('SELECT session FROM curation_servings ORDER BY rowid DESC LIMIT 1').get();
    if (!row) throw new Error('No recorded practice assignments.');
    session = String(row.session);
  }
  // A failed pass and a decline have members even when no exercise followed.
  // A tutor-supplied companion may exist only on the revision, and learner
  // writing and questions can carry no candidate forms at all.
  const match = `SELECT m.pass, m.decision FROM curation_members m, json_each(m.forms_json) f WHERE f.value=?
    UNION SELECT d.pass, d.id FROM curation_decisions d JOIN curation_revisions r ON r.id=d.revision,
      json_each(r.forms_json) f WHERE r.introduction='contrastLesson' AND f.value=?`;
  const keys = session ? [session] : [form!, form!];
  const showExcluded = !session && db.prepare("SELECT 1 FROM pragma_table_info('curation_passes') WHERE name='snapshot_json'").get();
  const passIds = db.prepare(`SELECT id FROM curation_passes WHERE id IN (${session
    ? 'SELECT d.pass FROM curation_decisions d JOIN curation_servings s ON d.id=s.decision WHERE s.session=?'
    : 'SELECT pass FROM (' + match + ')'})
    ${showExcluded ? "OR EXISTS (SELECT 1 FROM json_each(snapshot_json,'$.excluded') WHERE key=?)" : ''}
    ORDER BY seq`).all(...keys, ...showExcluded ? [form!] : []);
  const events = db.prepare(`WITH actions AS (
      SELECT * FROM events WHERE ref=? AND kind IN ('answer','lesson','reminder','refresh','knownContrast','skip','admissionWithdrawn')
      AND coalesce(context_json ->> '$.sessionId',?)=?
    )
    SELECT id, at, kind, ref FROM actions UNION ALL
    SELECT id, at, kind, ref FROM events WHERE kind IN ('flag','skip','callback') AND ref IN (SELECT id FROM actions)`);
  const teaching = db.prepare('SELECT id, at, event_id, kind, objective, excerpt FROM teaching_events WHERE card_id=?');
  const cards = db.prepare(`SELECT s.*, d.pass, d.revision, p.at AS presented
    FROM curation_servings s LEFT JOIN curation_decisions d ON d.id=s.decision
    LEFT JOIN practice_presentations p ON p.session_id=s.session AND p.card_id=s.card
    WHERE ${session ? 's.session=?' : 's.decision IN (SELECT decision FROM (' + match + '))'}
    ORDER BY s.rowid`).all(...keys).map(s => ({
      session: s.session, card: s.card, position: s.position, at: s.at, presented: s.presented, reason: s.reason,
      decision: s.decision, pass: s.pass, revision: s.revision, detail: JSON.parse(String(s.detail)),
      events: events.all(s.card, s.session, s.session), teaching: teaching.all(s.card),
    }));
  if (session && !cards.length) throw new Error('No recorded assignments for that session.');
  return { session, form, cards, passIds: passIds.map(row => String(row.id)) };
}


export function preparationRows(db: LocalSnapshot, activeOnly = false) {
  const columns = new Set(db.prepare('PRAGMA table_info(curation_preparations)').all().map(row => row.name));
  if (!columns.size) return [];
  // Match the upgrade of an old unwritten ranking in a read-only preview.
  const legacy = !columns.has('retired_in');
  const attempts = columns.has('attempts') ? 'json_array_length(attempts)' : '0';
  return db.prepare(`SELECT plan, card, status, detail FROM curation_preparations
    WHERE ${activeOnly ? "status IN ('ready','reserve','selected')" : '1'}
    ${legacy ? `AND (status!='selected' OR card IS NOT NULL OR ${attempts}>0 OR
      EXISTS (SELECT 1 FROM json_each(plan,'$.members') WHERE value->'request' IS NOT NULL))` : ''}
    ORDER BY rowid`).all();
}

export function displayRows(db: LocalSnapshot) {
  const presentations = db.prepare("SELECT 1 FROM sqlite_schema WHERE name='practice_presentations'").get()
    ? db.prepare('SELECT card_id, at FROM practice_presentations ORDER BY at').all() : [];
  const reveals = db.prepare("SELECT 1 FROM sqlite_schema WHERE name='teaching_events'").get()
    ? db.prepare("SELECT card_id, at FROM teaching_events WHERE receipt='read:' || card_id").all() : [];
  return [...presentations, ...reveals];
}

export function servingRows(db: LocalSnapshot) {
  return db.prepare("SELECT 1 FROM sqlite_schema WHERE name='curation_servings'").get()
    ? db.prepare('SELECT card, decision FROM curation_servings WHERE decision IS NOT NULL ORDER BY rowid').all() : [];
}
