import { type Store, type Unit, isUnit } from '../storage/unit.ts';
import { initializeRecallShadows } from './recall-shadow-activity.ts';
import { initializeReaderComparisons } from '../reading/reader-comparison-activity.ts';

export type StoredSpan = Unit['rows']['activity_spans'][number];
type Start = Pick<StoredSpan, 'id' | 'actionId' | 'kind' | 'label' | 'phase' | 'reference' | 'startedAt'> &
  Partial<Pick<StoredSpan, 'parentId' | 'provider' | 'model' | 'dependencies' | 'lookupInput' | 'finishedAt' | 'outcome'>>;
type Usage = Pick<StoredSpan, 'model' | 'inputTokens' | 'outputTokens' | 'cachedTokens' | 'writeTokens' |
  'reasoningTokens' | 'costUsd' | 'costSource' | 'pricingBasis' | 'providerMetadata'>;

export function initializeLedger(db: Store) {
  if (isUnit(db)) {
    initializeRecallShadows(db);
    for (const row of db.rows.activity_spans) {
      if (row.ownerPid !== null) {
        db.dirty = true;
        row.outcome = 'interrupted';
        row.ownerPid = null;
      }
    }
    return;
  }
  db.exec(`PRAGMA busy_timeout=5000;
    CREATE TABLE IF NOT EXISTS activity_spans (
      id TEXT PRIMARY KEY,actionId TEXT NOT NULL,parentId TEXT,kind TEXT NOT NULL,label TEXT NOT NULL,phase TEXT NOT NULL,
      dependencies TEXT NOT NULL,reference TEXT,startedAt TEXT NOT NULL,finishedAt TEXT,outcome TEXT,ownerPid INTEGER,provider TEXT,model TEXT,
      inputTokens INTEGER,outputTokens INTEGER,cachedTokens INTEGER,writeTokens INTEGER,reasoningTokens INTEGER,
      costUsd REAL,costSource TEXT NOT NULL DEFAULT 'unknown',pricingBasis TEXT,lookupLatency TEXT,providerMetadata TEXT,lookupInput TEXT);
    CREATE INDEX IF NOT EXISTS activity_by_action ON activity_spans(actionId,kind,startedAt);
    CREATE INDEX IF NOT EXISTS activity_by_kind_time ON activity_spans(kind,startedAt);
    CREATE TABLE IF NOT EXISTS activity_links (kind TEXT,reference TEXT,spanId TEXT NOT NULL,PRIMARY KEY(kind,reference));
  `);
  // Serialize column upgrades with other journal openers.
  db.exec('BEGIN IMMEDIATE');
  try {
    initializeReaderComparisons(db);
    initializeRecallShadows(db);
    const columns = db.prepare('PRAGMA table_info(activity_spans)').all().map(column => column.name);
    for (const name of ['lookupLatency', 'providerMetadata', 'lookupInput', 'practiceSessionId', 'practiceMode', 'practiceEvent']) {
      if (!columns.includes(name)) db.exec('ALTER TABLE activity_spans ADD COLUMN ' + name + ' TEXT');
    }
    db.exec(`CREATE INDEX IF NOT EXISTS activity_by_session ON activity_spans(practiceSessionId,startedAt)
        WHERE practiceSessionId IS NOT NULL;
      CREATE UNIQUE INDEX IF NOT EXISTS activity_lookup_decision ON activity_spans(json_extract(lookupLatency,'$.decisionId'))
      WHERE lookupLatency IS NOT NULL; COMMIT`);
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
  // Another local server may share this journal. Only mark work owned by a dead process.
  for (const row of db.prepare('SELECT DISTINCT ownerPid FROM activity_spans WHERE ownerPid IS NOT NULL').all()) {
    try { process.kill(Number(row.ownerPid), 0); } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ESRCH') {
        db.prepare("UPDATE activity_spans SET outcome='interrupted',ownerPid=NULL WHERE ownerPid=?").run(row.ownerPid);
      }
    }
  }
}

export function startSpan(db: Store, start: Start, deferFlush = false) {
  const ownerPid = start.finishedAt ? null : process.pid;
  if (isUnit(db)) {
    const rows = db.rows.activity_spans;
    if (start.finishedAt && rows.some(row => row.id === start.id)) return true;
    if (!deferFlush) db.dirty = true;
    rows.push({
      parentId: null, dependencies: '[]', finishedAt: null, outcome: null, ownerPid,
      provider: null, model: null, inputTokens: null, outputTokens: null, cachedTokens: null, writeTokens: null,
      reasoningTokens: null, costUsd: null, costSource: 'unknown', pricingBasis: null, lookupLatency: null,
      providerMetadata: null, lookupInput: null, practiceSessionId: null, practiceMode: null, practiceEvent: null, ...start,
    });
  } else {
    db.prepare(`INSERT INTO activity_spans
      (id,actionId,parentId,kind,label,phase,reference,provider,model,startedAt,ownerPid,dependencies,lookupInput,finishedAt,outcome)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO NOTHING`).run(
      start.id, start.actionId, start.parentId ?? null, start.kind, start.label, start.phase, start.reference,
      start.provider ?? null, start.model ?? null, start.startedAt, ownerPid, start.dependencies ?? '[]',
      start.lookupInput ?? null, start.finishedAt ?? null, start.outcome ?? null);
  }
  return true;
}

function pendingSpan(db: Unit, id: string, deferFlush: boolean) {
  const span = db.rows.activity_spans.findLast(row => row.id === id);
  if (!span) throw new Error('Missing active span');
  if (!deferFlush) db.dirty = true;
  return span;
}

export function recordUsage(db: Store, id: string, usage: Usage, deferFlush = false) {
  if (isUnit(db)) Object.assign(pendingSpan(db, id, deferFlush), usage);
  else db.prepare(`UPDATE activity_spans SET model=?,inputTokens=?,outputTokens=?,cachedTokens=?,writeTokens=?,
    reasoningTokens=?,costUsd=?,costSource=?,pricingBasis=?,providerMetadata=? WHERE id=?`)
    .run(usage.model, usage.inputTokens, usage.outputTokens, usage.cachedTokens, usage.writeTokens, usage.reasoningTokens,
      usage.costUsd, usage.costSource, usage.pricingBasis, usage.providerMetadata, id);
}

export function setOutcome(db: Store, id: string, value: string, deferFlush = false) {
  if (isUnit(db)) pendingSpan(db, id, deferFlush).outcome = value;
  else db.prepare('UPDATE activity_spans SET outcome=? WHERE id=?').run(value, id);
}

export function finishSpan(db: Store, id: string, status: string, timing: string | null, gesture: string | null, deferFlush = false) {
  const finishedAt = new Date().toISOString();
  if (isUnit(db)) {
    const span = pendingSpan(db, id, deferFlush);
    if (span.finishedAt !== null) return;
    span.finishedAt = finishedAt;
    span.outcome ??= status;
    span.ownerPid = null;
    span.lookupLatency = timing;
    span.lookupInput = gesture ?? span.lookupInput;
  } else {
    db.prepare(`UPDATE activity_spans SET finishedAt=?, outcome=coalesce(outcome,?), ownerPid=NULL,
      lookupLatency=?, lookupInput=coalesce(?,lookupInput) WHERE id=? AND finishedAt IS NULL`)
      .run(finishedAt, status, timing, gesture, id);
  }
}

export function linkSpan(db: Store, kind: string, reference: string, spanId: string) {
  if (isUnit(db)) {
    const links = db.rows.activity_links;
    if (links.some(row => row.kind === kind && row.reference === reference)) return;
    db.dirty = true;
    links.push({ kind, reference, spanId });
  } else db.prepare('INSERT OR IGNORE INTO activity_links VALUES (?,?,?)').run(kind, reference, spanId);
}

export function linkedSpan(db: Store, kind: string, reference: string) {
  if (isUnit(db)) {
    const id = db.rows.activity_links.find(row => row.kind === kind && row.reference === reference)?.spanId;
    return db.rows.activity_spans.find(row => row.id === id);
  }
  return db.prepare(`SELECT s.id,s.actionId,s.practiceSessionId,s.practiceMode FROM activity_links l
    JOIN activity_spans s ON s.id=l.spanId WHERE l.kind=? AND l.reference=?`).get(kind, reference);
}

export function associateSession(db: Store, id: string, practiceSessionId: string, practiceMode: string, practiceEvent: string, deferFlush = false) {
  if (isUnit(db)) Object.assign(pendingSpan(db, id, deferFlush), { practiceSessionId, practiceMode, practiceEvent });
  else db.prepare('UPDATE activity_spans SET practiceSessionId=?,practiceMode=?,practiceEvent=? WHERE id=?')
    .run(practiceSessionId, practiceMode, practiceEvent, id);
}

export function lookupSpan(db: Store, id: string) {
  if (isUnit(db)) return db.rows.activity_spans.findLast(row =>
    row.lookupLatency && JSON.parse(row.lookupLatency).decisionId === id);
  return db.prepare(`SELECT practiceSessionId,practiceMode FROM activity_spans WHERE lookupLatency IS NOT NULL
    AND json_extract(lookupLatency,'$.decisionId')=?`).get(id);
}

export function confirmLookup(db: Store, id: string, clientMs: number) {
  if (isUnit(db)) {
    const row = lookupSpan(db, id);
    if (typeof row?.lookupLatency !== 'string') return;
    const latency = JSON.parse(row.lookupLatency);
    if (latency.clientMs != null) return;
    db.dirty = true;
    row.lookupLatency = JSON.stringify({ ...latency, clientMs });
  } else db.prepare(`UPDATE activity_spans SET lookupLatency=json_set(lookupLatency,'$.clientMs',?)
    WHERE lookupLatency IS NOT NULL AND json_extract(lookupLatency,'$.decisionId')=?
    AND json_extract(lookupLatency,'$.clientMs') IS NULL`).run(clientMs, id);
}

// A report includes the complete sessions and action trees touched by the window.
// The request payload for an individual model call is only needed on disclosure.
type Scope = { since: string } | { sessionId: string } | { actionId: string };
export function activityHistory(db: Store, scope: Scope): StoredSpan[] {
  if (isUnit(db)) {
    const spans = db.rows.activity_spans;
    if ('actionId' in scope) return spans.filter(span => span.actionId === scope.actionId);
    if ('sessionId' in scope) {
      const roots = new Set(spans.filter(row => row.practiceSessionId === scope.sessionId).map(row => row.actionId));
      return spans.filter(row => roots.has(row.actionId));
    }
    return spans;
  }
  if ('actionId' in scope)
    return db.prepare('SELECT * FROM activity_spans WHERE actionId=? ORDER BY rowid').all(scope.actionId) as StoredSpan[];
  const select = `SELECT id,actionId,parentId,kind,label,phase,reference,startedAt,finishedAt,outcome,
    provider,model,inputTokens,outputTokens,cachedTokens,writeTokens,reasoningTokens,costUsd,costSource,pricingBasis,
    dependencies,providerMetadata,practiceSessionId,practiceMode,practiceEvent,lookupLatency,NULL AS lookupInput,NULL AS ownerPid
    FROM activity_spans`;
  if ('sessionId' in scope)
    return db.prepare(`${select} WHERE actionId IN (SELECT id FROM activity_spans WHERE practiceSessionId=?) ORDER BY rowid`)
      .all(scope.sessionId) as StoredSpan[];
  return db.prepare(`${select} WHERE actionId IN (
    SELECT actionId FROM activity_spans WHERE kind IN ('action','model') AND startedAt>=?
    UNION SELECT id FROM activity_spans WHERE practiceSessionId IN
      (SELECT practiceSessionId FROM activity_spans WHERE practiceSessionId IS NOT NULL AND startedAt>=?)
    ) ORDER BY rowid`).all(scope.since, scope.since) as StoredSpan[];
}
