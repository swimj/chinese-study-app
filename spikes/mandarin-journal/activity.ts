import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { lookupBreakdown, lookupLatencyReport, lookupSample, type LookupTimingEvidence } from './lookup-latency.ts';
import type { LookupCallTrace, LookupGestureTrace } from './lookup-trace.ts';
import { readProviderMetadata } from './provider-metadata.ts';
import { preparationTrace } from './preparation-activity.ts';
import { meterUsage } from './activity-pricing.ts';
import { initializeRecallShadows, recallShadowJob, recallShadowSummary, recallShadowTrace } from './recall-shadow-activity.ts';
import { comparisonsForActions, initializeReaderComparisons, summarizeReaderComparisons } from './reader-comparison-activity.ts';

type Kind = 'action' | 'job' | 'run' | 'model' | 'tool';
type Step = Exclude<Kind, 'action'>;
type Phase = 'foreground' | 'background';
type Meta = { api?: 'decisions'; dependsOn?: string[]; provider?: string; model?: string; reference?: string; lookupCall?: LookupCallTrace };
export interface ActivitySpan {
  readonly id?: string;
  usage(response: Record<string, unknown>): void;
  outcome(label: string): void;
  finish(status?: 'ok' | 'error'): void;
}
export function recordProviderUsage(span: Pick<ActivitySpan, 'usage'>, raw: unknown) {
  if (!raw || typeof raw !== 'object') return;
  span.usage(raw as Record<string, unknown>);
}
type ProviderMetadata = ReturnType<typeof readProviderMetadata>;
export interface ActivityRow extends ProviderMetadata {
  id: string; actionId: string; parentId: string | null; dependsOn: string[]; kind: Kind; label: string;
  reference: string | null; phase: Phase; startedAt: string; finishedAt: string | null; outcome: string | null;
  provider: string | null; model: string | null; inputTokens: number | null; outputTokens: number | null;
  cachedTokens: number | null; writeTokens: number | null; reasoningTokens: number | null; costUsd: number | null;
  costSource: 'reported' | 'estimated' | 'unknown'; pricingBasis: string | null;
  callCount: number; knownUsd: number; unpriced: number; actionLabel: string;
}
type SessionHeading = {
  label: string; startedAt: string; latestAt: string; finishedAt: string;
  answered: number; lookups: number; callCount: number; knownUsd: number; unpriced: number;
};
type BackgroundBatch = { id: string; label: string; at: string };
type BackgroundOptions = { jobLabel?: string; actionLabel?: string; recoverBatch?: () => BackgroundBatch | undefined };
type Context = { db: DatabaseSync; id: string; actionId: string; phase: Phase; span: ActivitySpan;
  lookup?: ReturnType<typeof lookupSample>; gesture?: LookupGestureTrace };
const active = new AsyncLocalStorage<Context>();
const noop: ActivitySpan = { usage() {}, outcome() {}, finish() {} };
export const activityEnabled = () => !!active.getStore();
export const activityOutcome = (label: string) => active.getStore()?.span.outcome(label);

// An observability write can fail after the journal has already committed or paid for work.
// Keep that failure out of provider retries and learner action results.
let warned = false;
export function observeActivityWrite<T>(operation: () => T): T | undefined {
  try { return operation(); } catch (error) {
    if (!(error instanceof Error) || !('code' in error) || !String(error.code).startsWith('ERR_SQLITE')) throw error;
    if (!warned) {
      warned = true;
      console.warn('Model activity could not be recorded. Check journal database write access.');
    }
  }
}

function begin(db: DatabaseSync, kind: Kind, label: string, phase: Phase, meta: Meta,
  parent?: Pick<Context, 'id' | 'actionId'>, requestStarted?: number): Context | undefined {
  const now = performance.now();
  const started = requestStarted ?? now;
  // A lookup is named after reading its request body. Put that time on the same
  // timeline as its foreground stages and its request-to-reply measurement.
  const startedAt = new Date(Date.now() - Math.round(now - started)).toISOString();
  const id = randomUUID();
  const actionId = parent?.actionId ?? id;
  const inserted = observeActivityWrite(() => db.prepare(`INSERT INTO activity_spans (id,actionId,parentId,kind,label,phase,reference,provider,model,startedAt,ownerPid,dependencies,lookupInput)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(id, actionId, parent?.id ?? null, kind, label, phase, meta.reference ?? null,
      meta.provider ?? null, meta.model ?? null, startedAt, process.pid, JSON.stringify(meta.dependsOn ?? []),
      meta.lookupCall ? JSON.stringify(meta.lookupCall) : null));
  if (!inserted) return;
  const span: ActivitySpan = {
    id,
    usage(response) {
      const model = typeof response.model === 'string' && response.model ? response.model : meta.model ?? '';
      const tier = typeof response.service_tier === 'string' ? response.service_tier : undefined;
      const billingModel = meta.api === 'decisions' ? meta.model ?? model : model;
      const u = meterUsage(meta.provider ?? '', billingModel, response.usage, tier, meta.api);
      const routing = meta.provider === 'openrouter' ? JSON.stringify(readProviderMetadata(meta.provider, response)) : null;
      observeActivityWrite(() => db.prepare(`UPDATE activity_spans SET model=?,inputTokens=?,outputTokens=?,cachedTokens=?,writeTokens=?,
        reasoningTokens=?,costUsd=?,costSource=?,pricingBasis=?,providerMetadata=? WHERE id=?`)
        .run(model, u.input, u.output, u.cached, u.write, u.reasoning, u.cost, u.source, u.basis, routing, id));
    },
    outcome(value) { observeActivityWrite(() => db.prepare('UPDATE activity_spans SET outcome=? WHERE id=?').run(value, id)); },
    finish(status = 'ok') {
      // Finish the existing action span after its handler has handed the reply to HTTP.
      const timing = ctx.lookup ? JSON.stringify({ ...ctx.lookup, serverMs: performance.now() - started }) : null;
      observeActivityWrite(() => db.prepare(`UPDATE activity_spans SET finishedAt=?, outcome=coalesce(outcome,?), ownerPid=NULL,
        lookupLatency=?, lookupInput=coalesce(?,lookupInput) WHERE id=? AND finishedAt IS NULL`)
        .run(new Date().toISOString(), status, timing, ctx.gesture ? JSON.stringify(ctx.gesture) : null, id));
    },
  };
  const ctx: Context = { db, id, actionId, phase, span };
  return ctx;
}
async function execute<T>(ctx: Context | undefined, work: (span: ActivitySpan) => Promise<T>) {
  if (!ctx) return active.exit(work, noop);
  try {
    const result = await active.run(ctx, work, ctx.span);
    ctx.span.finish();
    return result;
  } catch (error) {
    ctx.span.finish('error');
    throw error;
  }
}
export function startActivityStep(kind: Step, label: string, meta: Meta = {}): ActivitySpan {
  const parent = active.getStore();
  return parent ? begin(parent.db, kind, label, parent.phase, meta, parent)?.span ?? noop : noop;
}
export async function activityStep<T>(kind: Step, label: string, work: (span: ActivitySpan) => Promise<T>, meta: Meta = {}) {
  const parent = active.getStore();
  return parent ? execute(begin(parent.db, kind, label, parent.phase, meta, parent), work) : work(noop);
}

const projections = `s.practiceSessionId,s.id,s.actionId,s.parentId,s.kind,s.label,s.reference,s.phase,s.startedAt,s.finishedAt,s.outcome,
  s.provider,s.model,s.inputTokens,s.outputTokens,s.cachedTokens,s.writeTokens,s.reasoningTokens,s.costUsd,s.costSource,s.pricingBasis,
  s.dependencies,s.providerMetadata,root.label AS actionLabel`;
const limit = 250;
export function createActivity(db: DatabaseSync) {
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
      CREATE INDEX IF NOT EXISTS activity_practice_receipt ON activity_spans(reference)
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
  function link(kind: string, reference: string) {
    const ctx = active.getStore();
    if (!ctx) return;
    if (ctx.db !== db) throw new Error('Activity link belongs to another journal');
    saveLink(kind, reference, ctx.id);
  }
  function saveLink(kind: string, reference: string, id: string) {
    observeActivityWrite(() => db.prepare('INSERT OR IGNORE INTO activity_links VALUES (?,?,?)').run(kind, reference, id));
  }

  // Selection has already committed. Use its UUID and timestamp so even a
  // crash before the first link can be repaired from the selecting pass.
  function linkBatch(batch: BackgroundBatch, kind: string, references: string[]) {
    const { id, label, at } = batch;
    const saved = observeActivityWrite(() => db.prepare(`INSERT INTO activity_spans
      (id,actionId,kind,label,phase,reference,startedAt,finishedAt,outcome,dependencies)
      VALUES (?,?,'action',?,'background',?,?,?,'ok','[]') ON CONFLICT(id) DO NOTHING`)
      .run(id, id, label, id, at, at));
    if (!saved) return;
    for (const reference of references) saveLink(kind, reference, id);
    return { id, actionId: id };
  }
  function rows(where: string, value: string, order: string, totals: boolean, includeCallInputs = false) {
    // Per-action totals cover all its calls, including work outside the selected start-time window.
    const rollup = totals ? `(SELECT count(*) FROM activity_spans c WHERE c.actionId=s.id AND c.kind='model') AS callCount,
      (SELECT coalesce(sum(costUsd),0) FROM activity_spans c WHERE c.actionId=s.id AND c.kind='model') AS knownUsd,
      (SELECT count(*) FROM activity_spans c WHERE c.actionId=s.id AND c.kind='model' AND c.costUsd IS NULL) AS unpriced`
      : "iif(s.kind='model',1,0) AS callCount,coalesce(s.costUsd,0) AS knownUsd,iif(s.kind='model' AND s.costUsd IS NULL,1,0) AS unpriced";
    const result = db.prepare(`SELECT ${projections},${rollup}${includeCallInputs ? ',s.lookupInput' : ''} FROM activity_spans s
      JOIN activity_spans root ON root.id=s.actionId WHERE ${where} ORDER BY ${order}`).all(value) as unknown as (Omit<ActivityRow, 'dependsOn' | keyof ProviderMetadata>
        & { practiceSessionId: string | null; dependencies: string; providerMetadata: string | null; lookupInput?: string | null })[];
    return result.map(({ dependencies, providerMetadata, lookupInput, ...row }) => ({
      ...row,
      // Earlier writer jobs appended private forms or a free-text focus.
      label: row.label.replace(/^(Prepare curated practice · \S+) [\s\S]*$/, '$1'),
      dependsOn: JSON.parse(dependencies) as string[],
      ...(lookupInput && { lookupCall: JSON.parse(lookupInput) as LookupCallTrace }),
      ...(providerMetadata ? JSON.parse(providerMetadata) as ProviderMetadata : { upstreamProvider: null, providerTiming: {} }),
    }));
  }
  function practice(sessionId: string, mode: string, event: 'answer' | 'lookup' | 'action' = 'action') {
    const ctx = active.getStore();
    if (!ctx) return;
    if (ctx.db !== db || ctx.id !== ctx.actionId) throw new Error('Practice activity requires its journal action');
    observeActivityWrite(() => db.prepare(`UPDATE activity_spans SET practiceSessionId=?,practiceMode=?,practiceEvent=?
      WHERE id=?`).run(sessionId, mode, event, ctx.id));
  }

  // Reduce calls to one row per action before counting answers and gestures.
  // Neither the period nor the list limit bounds the contents of a session.
  const heading = db.prepare(`WITH actions AS (
    SELECT a.id,a.practiceMode,a.practiceEvent,a.startedAt,a.finishedAt,count(c.id) calls,
      coalesce(sum(c.costUsd),0) knownUsd,count(c.id) FILTER (WHERE c.costUsd IS NULL) unpriced
    FROM activity_spans a LEFT JOIN activity_spans c ON c.actionId=a.id AND c.kind='model'
    WHERE a.practiceSessionId=? GROUP BY a.id
  ) SELECT practiceMode AS label,min(startedAt) startedAt,max(startedAt) latestAt,
    max(coalesce(finishedAt,startedAt)) finishedAt,sum(practiceEvent='answer') answered,
    sum(practiceEvent='lookup') lookups,sum(calls) callCount,sum(knownUsd) knownUsd,sum(unpriced) unpriced
    FROM actions GROUP BY practiceMode`);

  return {
    db, link, linkBatch, practice,
    // Replays and lookup follow-ups can arrive after switching decks. Follow
    // the saved request or decision, never the currently displayed session.
    followPractice(origin: 'receipt' | 'decision', id: string) {
      const filter = origin === 'receipt' ? 'reference=?'
        : "lookupLatency IS NOT NULL AND json_extract(lookupLatency,'$.decisionId')=?";
      const row = observeActivityWrite(() => db.prepare(`SELECT practiceSessionId,practiceMode FROM activity_spans
        WHERE practiceSessionId IS NOT NULL AND ${filter} ORDER BY rowid LIMIT 1`).get(id));
      if (row) practice(String(row.practiceSessionId), String(row.practiceMode));
    },
    sessionActions(id: string) {
      const comparisons = comparisonsForActions(db, 's.practiceSessionId=?', id);
      return rows('s.practiceSessionId=?', id, 's.startedAt,s.rowid', true)
        .map(row => ({ ...row, ...comparisons.get(row.id) }));
    },
    lookupDecision(decisionId: string, evidence: LookupTimingEvidence, gesture?: LookupGestureTrace) {
      const ctx = active.getStore();
      if (!ctx) return;
      if (ctx.db !== db || ctx.id !== ctx.actionId) throw new Error('Lookup decision requires its journal action');
      ctx.lookup = lookupSample(decisionId, evidence);
      ctx.gesture = gesture;
    },
    lookupShown(id: string, clientMs: number) {
      observeActivityWrite(() => db.prepare(`UPDATE activity_spans SET lookupLatency=json_set(lookupLatency,'$.clientMs',?)
        WHERE lookupLatency IS NOT NULL AND json_extract(lookupLatency,'$.decisionId')=?
        AND json_extract(lookupLatency,'$.clientMs') IS NULL`).run(clientMs, id));
    },
    action<T>(label: string, reference: string, work: () => Promise<T>, requestStarted?: number) {
      return execute(begin(db, 'action', label, 'foreground', { reference }, undefined, requestStarted), work);
    },
    background<T>(kind: string, reference: string, work: (span?: ActivitySpan) => Promise<T>,
      { jobLabel = kind, actionLabel, recoverBatch }: BackgroundOptions = {}): Promise<T> {
      let origin = observeActivityWrite(() => db.prepare(`SELECT s.id,s.actionId FROM activity_links l JOIN activity_spans s ON s.id=l.spanId
        WHERE l.kind=? AND l.reference=?`).get(kind, reference));
      if (!origin && recoverBatch) {
        const batch = observeActivityWrite(recoverBatch);
        origin = batch && linkBatch(batch, kind, [reference]);
        if (!origin) return execute(undefined, work);
      }
      if (origin) return execute(begin(db, 'job', jobLabel, 'background', { reference },
        { id: String(origin.id), actionId: String(origin.actionId) }), work);
      // A worker can start its own action. Only unlinked jobs without a known trigger need the fallback.
      return execute(begin(db, 'action', actionLabel ?? 'Previously queued · ' + kind, 'background', { reference }), async () => {
        link(kind, reference);
        return activityStep('job', jobLabel, work, { reference });
      });
    },
    report(hours: number) {
      const since = new Date(Date.now() - hours * 3_600_000).toISOString();
      const actionRows = rows("s.kind='action' AND s.startedAt>=?", since, 's.startedAt DESC,s.rowid DESC LIMIT ' + (limit + 1), true);
      const callRows = rows("s.kind='model' AND s.startedAt>=?", since, 's.startedAt DESC,s.rowid DESC LIMIT ' + (limit + 1), false);
      const summary = db.prepare(`SELECT
        (SELECT count(*) FROM activity_spans WHERE kind='action' AND startedAt>=?) AS actions,
        count(*) AS calls,count(*) FILTER (WHERE phase='background') AS backgroundCalls,
        coalesce(sum(costUsd),0) AS knownUsd,count(*) FILTER (WHERE costUsd IS NULL) AS unpriced
        FROM activity_spans WHERE kind='model' AND startedAt>=?`).get(since,since)!;
      const behaviors = db.prepare(`SELECT a.label,count(DISTINCT a.id) AS actions,count(c.id) AS calls,
        coalesce(sum(c.costUsd),0) AS knownUsd,count(c.id) FILTER (WHERE c.costUsd IS NULL) AS unpriced
        FROM activity_spans a LEFT JOIN activity_spans c ON c.actionId=a.id AND c.kind='model'
        WHERE a.kind='action' AND a.startedAt>=? GROUP BY a.label ORDER BY knownUsd DESC,calls DESC,a.label`).all(since);
      const lookupLatency = lookupLatencyReport(db, since, id => rows(
        "s.actionId=? AND s.phase='foreground' AND s.kind='model' AND s.reference IN ('reader_decision','reader_sense','reading_lookup')",
        id, 's.startedAt,s.rowid', false
      ).map(call => ({
        stage: call.reference === 'reader_decision' ? 'decision' : call.reference === 'reader_sense' ? 'selector' : 'context', model: call.model, provider: call.provider,
        upstreamProvider: call.upstreamProvider, providerTiming: call.providerTiming,
        inputTokens: call.inputTokens, outputTokens: call.outputTokens,
      })));
      const comparisons = comparisonsForActions(db, 's.startedAt>=?', since);
      const slowest = lookupLatency.slowest.map(row => ({ ...row, ...comparisons.get(row.actionId) }));
      const seen = new Set<string>();
      const actions = [];
      for (const row of actionRows.slice(0, limit)) {
        const id = row.practiceSessionId;
        if (!id) actions.push({ ...row, ...comparisons.get(row.id) });
        else if (!seen.has(id)) {
          seen.add(id);
          const totals = heading.get(id) as unknown as SessionHeading;
          actions.push({ ...totals, id, kind: 'session' as const, reference: null, comparison: undefined });
        }
      }
      return { since, summary, behaviors, lookupLatency: { ...lookupLatency, slowest }, actions, calls: callRows.slice(0,limit),
        typedRecallShadow: recallShadowSummary(db, since),
        readerComparisons: summarizeReaderComparisons(comparisons.values()),
        truncatedActions: actionRows.length > limit, truncatedCalls: callRows.length > limit };
    },
    trace(id: string) {
      const [action] = rows("s.kind='action' AND s.id=?", id, 's.rowid', true);
      if (!action) return null;
      const timing = db.prepare(`SELECT lookupLatency, lookupInput, json_extract(lookupLatency, '$.decisionId') AS decisionId
        FROM activity_spans WHERE id=?`).get(id)!;
      const isRecallAction = action.label === 'Answer practice card' || action.label === 'Previously queued · ' + recallShadowJob;
      const spans = rows("s.kind<>'action' AND s.actionId=?", id, 's.startedAt,s.rowid', false, true);
      return { action, spans, preparation: preparationTrace(db, action, spans),
        typedRecallShadow: isRecallAction && action.reference ? recallShadowTrace(db, action.reference) : null,
        lookupDecisionId: timing.decisionId,
        lookup: typeof timing.lookupLatency === 'string' ? { ...lookupBreakdown(timing.lookupLatency),
          ...comparisonsForActions(db, 's.id=?', id).get(id),
          ...(typeof timing.lookupInput === 'string' && { gesture: JSON.parse(timing.lookupInput) as LookupGestureTrace }),
        } : null };
    },
  };
}
export type ActivityStore = ReturnType<typeof createActivity>;
