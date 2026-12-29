import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';
import type { Store } from '../storage/unit.ts';
import {
  activityHistory, associateSession, confirmLookup, finishSpan, initializeLedger, linkedSpan, linkSpan, lookupSpan,
  recordUsage, setOutcome, startSpan, type StoredSpan,
} from './activity-ledger.ts';
import { lookupBreakdown, lookupLatencyReport, lookupSample, type LookupTimingEvidence } from '../reading/lookup-latency.ts';
import type { LookupCallTrace, LookupGestureTrace } from '../reading/lookup-trace.ts';
import { readProviderMetadata } from './provider-metadata.ts';
import { preparationTrace } from './preparation-activity.ts';
import { meterUsage } from './activity-pricing.ts';
import { recallShadowJob, recallShadowSummary, recallShadowTrace } from './recall-shadow-activity.ts';
import { comparisonsForActions, summarizeReaderComparisons } from '../reading/reader-comparison-activity.ts';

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
type Context = { db: Store; id: string; actionId: string; phase: Phase; span: ActivitySpan; deferFlush?: boolean;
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

function begin(db: Store, kind: Kind, label: string, phase: Phase, meta: Meta & { deferFlush?: boolean },
  parent?: Pick<Context, 'id' | 'actionId' | 'deferFlush'>, requestStarted?: number): Context | undefined {
  const now = performance.now();
  const started = requestStarted ?? now;
  // A lookup is named after reading its request body. Put that time on the same
  // timeline as its foreground stages and its request-to-reply measurement.
  const startedAt = new Date(Date.now() - Math.round(now - started)).toISOString();
  const id = randomUUID();
  const actionId = parent?.actionId ?? id;
  const deferFlush = parent?.deferFlush ?? meta.deferFlush;
  const inserted = observeActivityWrite(() => startSpan(db, {
    id, actionId, parentId: parent?.id ?? null, kind, label, phase, reference: meta.reference ?? null,
    provider: meta.provider ?? null, model: meta.model ?? null, startedAt, dependencies: JSON.stringify(meta.dependsOn ?? []),
    lookupInput: meta.lookupCall ? JSON.stringify(meta.lookupCall) : null,
  }, deferFlush));
  if (!inserted) return;
  const span: ActivitySpan = {
    id,
    usage(response) {
      const model = typeof response.model === 'string' && response.model ? response.model : meta.model ?? '';
      const tier = typeof response.service_tier === 'string' ? response.service_tier : undefined;
      const billingModel = meta.api === 'decisions' ? meta.model ?? model : model;
      const u = meterUsage(meta.provider ?? '', billingModel, response.usage, tier, meta.api);
      const routing = meta.provider === 'openrouter' ? JSON.stringify(readProviderMetadata(meta.provider, response)) : null;
      observeActivityWrite(() => recordUsage(db, id, {
        model, inputTokens: u.input, outputTokens: u.output, cachedTokens: u.cached, writeTokens: u.write,
        reasoningTokens: u.reasoning, costUsd: u.cost, costSource: u.source, pricingBasis: u.basis, providerMetadata: routing,
      }, deferFlush));
    },
    outcome(value) { observeActivityWrite(() => setOutcome(db, id, value, deferFlush)); },
    finish(status = 'ok') {
      // Finish the existing action span after its handler has handed the reply to HTTP.
      const timing = ctx.lookup ? JSON.stringify({ ...ctx.lookup, serverMs: performance.now() - started }) : null;
      observeActivityWrite(() => finishSpan(db, id, status, timing, ctx.gesture ? JSON.stringify(ctx.gesture) : null,
        deferFlush && kind !== 'action'));
    },
  };
  const ctx: Context = { db, id, actionId, phase, span, deferFlush };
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

const limit = 250;

function groupBy(rows: StoredSpan[], keyOf: (row: StoredSpan) => string) {
  const groups = new Map<string, StoredSpan[]>();
  for (const row of rows) {
    const key = keyOf(row);
    const group = groups.get(key);
    if (group) group.push(row);
    else groups.set(key, [row]);
  }
  return groups;
}

// Group earlier and current names together without editing stored activity.
const earlierLabels = new Map([
  ['Start conversation', 'Start chat'], ['Open conversation', 'Open chat'], ['Close quick chat', 'Close chat'],
  ['Conversation partner', 'Chat partner'], ['Talk lookup', 'Chat lookup'],
  ['Talk', 'Chat'], ['Quick chat', 'Chat'],
  ['Check talk lookup in context', 'Check chat lookup in context'], ['Flag talk lookup', 'Flag chat lookup'],
]);
export function reportedLabel(label: string) {
  // Earlier writer jobs appended private forms or a free-text focus.
  return earlierLabels.get(label) ?? label
    .replace(/^(Prepare curated practice · \S+) [\s\S]*$/, '$1')
    .replace(/^Language notice · (Talk|Quick chat) · /, 'Language notice · Chat · ');
}

// Keep the reporting rules identical for local and hosted journals. Within
// equal start times stable sorting preserves the order the steps were taken.
function activityView(history: StoredSpan[]) {
  const ordered = history.toSorted((a, b) => a.startedAt.localeCompare(b.startedAt));
  const roots = new Map(ordered.filter(s => s.kind === 'action').map(s => [s.id, s]));
  const calls = groupBy(ordered.filter(s => s.kind === 'model'), s => s.actionId);
  const sessions = groupBy(ordered.filter(s => s.practiceSessionId), s => s.practiceSessionId!);

  function row(span: StoredSpan, includeInput = false) {
    const { dependencies, providerMetadata, ownerPid, lookupInput, lookupLatency, practiceEvent, practiceMode, ...fields } = span;
    const models = span.kind === 'action' ? calls.get(span.id) ?? [] : span.kind === 'model' ? [span] : [];
    const root = roots.get(span.actionId);
    if (!root) throw new Error('Activity step without an action');
    return {
      ...fields, kind: span.kind as Kind, phase: span.phase as Phase, costSource: span.costSource as ActivityRow['costSource'],
      actionLabel: reportedLabel(root.label), callCount: models.length, knownUsd: models.reduce((sum, call) => sum + (call.costUsd ?? 0), 0),
      unpriced: models.filter(call => call.costUsd === null).length,
      label: reportedLabel(span.label),
      dependsOn: JSON.parse(dependencies) as string[],
      ...(includeInput && lookupInput && { lookupCall: JSON.parse(lookupInput) as LookupCallTrace }),
      ...(providerMetadata ? JSON.parse(providerMetadata) as ProviderMetadata : { upstreamProvider: null, providerTiming: {} }),
    };
  }

  function heading(id: string): SessionHeading {
    const actions = sessions.get(id)!;
    const models = actions.flatMap(a => calls.get(a.id) ?? []);
    return {
      label: actions[0].practiceMode!, startedAt: actions[0].startedAt, latestAt: actions.at(-1)!.startedAt,
      finishedAt: actions.map(a => a.finishedAt ?? a.startedAt).sort().at(-1)!,
      answered: actions.filter(a => a.practiceEvent === 'answer').length,
      lookups: actions.filter(a => a.practiceEvent === 'lookup').length,
      callCount: models.length, knownUsd: models.reduce((sum, c) => sum + (c.costUsd ?? 0), 0),
      unpriced: models.filter(c => c.costUsd === null).length,
    };
  }

  return { ordered, calls, roots, sessions, row, heading };
}

export function createActivity<T extends Store>(db: T) {
  initializeLedger(db);
  function link(kind: string, reference: string) {
    const ctx = active.getStore();
    if (!ctx) return;
    if (ctx.db !== db) throw new Error('Activity link belongs to another journal');
    saveLink(kind, reference, ctx.id);
  }
  function saveLink(kind: string, reference: string, id: string) {
    observeActivityWrite(() => linkSpan(db, kind, reference, id));
  }

  // Selection has already committed. Use its UUID and timestamp so even a
  // crash before the first link can be repaired from the selecting pass.
  function linkBatch(batch: BackgroundBatch, kind: string, references: string[]) {
    const { id, label, at } = batch;
    const saved = observeActivityWrite(() => startSpan(db, {
      id, actionId: id, kind: 'action', label, phase: 'background', reference: id, startedAt: at, finishedAt: at, outcome: 'ok',
    }));
    if (!saved) return;
    for (const reference of references) saveLink(kind, reference, id);
    return { id, actionId: id };
  }
  function practice(sessionId: string, mode: string, event: 'answer' | 'lookup' | 'action' = 'action') {
    const ctx = active.getStore();
    if (!ctx) return;
    if (ctx.db !== db || ctx.id !== ctx.actionId) throw new Error('Practice activity requires its journal action');
    observeActivityWrite(() => associateSession(db, ctx.id, sessionId, mode, event, ctx.deferFlush));
  }

  return {
    db, link, linkBatch, practice,
    // Replays and lookup follow-ups can arrive after switching decks. Follow
    // the saved request or decision, never the currently displayed session.
    followPractice(origin: 'receipt' | 'decision', id: string) {
      const row = observeActivityWrite(() => origin === 'receipt'
        ? linkedSpan(db, 'Practice receipt', id) : lookupSpan(db, id));
      if (row?.practiceSessionId) practice(String(row.practiceSessionId), String(row.practiceMode));
    },
    sessionActions(id: string) {
      const view = activityView(activityHistory(db, { sessionId: id }));
      const actions = view.sessions.get(id) ?? [];
      const comparisons = comparisonsForActions(db, actions);
      return actions.map(action => ({ ...view.row(action), ...comparisons.get(action.id) }));
    },
    lookupDecision(decisionId: string, evidence: LookupTimingEvidence, gesture?: LookupGestureTrace) {
      const ctx = active.getStore();
      if (!ctx) return;
      if (ctx.db !== db || ctx.id !== ctx.actionId) throw new Error('Lookup decision requires its journal action');
      ctx.lookup = lookupSample(decisionId, evidence);
      ctx.gesture = gesture;
    },
    lookupShown(id: string, clientMs: number) {
      observeActivityWrite(() => confirmLookup(db, id, clientMs));
    },
    // Do not trigger a full journal diff every 50 ms just to publish a
    // lookup in progress. Its action finish, or any other write, flushes
    // the activity. Jobs have their own background context.
    lookupAction<T>(label: string, work: () => Promise<T>, requestStarted: number) {
      return execute(begin(db, 'action', label, 'foreground', { reference: randomUUID(), deferFlush: true },
        undefined, requestStarted), work);
    },
    action<T>(label: string, reference: string, work: () => Promise<T>, requestStarted?: number) {
      return execute(begin(db, 'action', label, 'foreground', { reference }, undefined, requestStarted), work);
    },
    background<T>(kind: string, reference: string, work: (span?: ActivitySpan) => Promise<T>,
      { jobLabel = kind, actionLabel, recoverBatch }: BackgroundOptions = {}): Promise<T> {
      let origin = observeActivityWrite(() => linkedSpan(db, kind, reference));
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
      const view = activityView(activityHistory(db, { since }));
      const window = view.ordered.filter(row => row.startedAt >= since).reverse();
      const actionRows = window.filter(row => row.kind === 'action');
      const callRows = window.filter(row => row.kind === 'model');
      const summary = {
        actions: actionRows.length, calls: callRows.length,
        backgroundCalls: callRows.filter(row => row.phase === 'background').length,
        knownUsd: callRows.reduce((sum, row) => sum + (row.costUsd ?? 0), 0),
        unpriced: callRows.filter(row => row.costUsd === null).length,
      };
      const behaviors = Array.from(groupBy(actionRows, row => reportedLabel(row.label)), ([label, group]) => {
        const calls = group.flatMap(row => view.calls.get(row.id) ?? []);
        return {
          label, actions: group.length, calls: calls.length, knownUsd: calls.reduce((sum, row) => sum + (row.costUsd ?? 0), 0),
          unpriced: calls.filter(row => row.costUsd === null).length,
        };
      }).sort((a, b) => b.knownUsd - a.knownUsd || b.calls - a.calls || a.label.localeCompare(b.label));
      const lookupLatency = lookupLatencyReport(actionRows, id => (view.calls.get(id) ?? [])
        .filter(call => call.phase === 'foreground' && ['reader_decision', 'reader_sense', 'reading_lookup'].includes(call.reference ?? ''))
        .map(span => {
          const call = view.row(span);
          return {
            stage: call.reference === 'reader_decision' ? 'decision' : call.reference === 'reader_sense' ? 'selector' : 'context',
            model: call.model, provider: call.provider, upstreamProvider: call.upstreamProvider, providerTiming: call.providerTiming,
            inputTokens: call.inputTokens, outputTokens: call.outputTokens,
          };
        }));
      const comparisons = comparisonsForActions(db, actionRows);
      const slowest = lookupLatency.slowest.map(row => ({ ...row, ...comparisons.get(row.actionId) }));
      const seen = new Set<string>();
      const actions = [];
      for (const row of actionRows.slice(0, limit)) {
        const id = row.practiceSessionId;
        if (!id) actions.push({ ...view.row(row), ...comparisons.get(row.id) });
        else if (!seen.has(id)) {
          seen.add(id);
          const totals = view.heading(id);
          actions.push({ ...totals, id, kind: 'session' as const, reference: null, comparison: undefined });
        }
      }
      return { since, summary, behaviors, lookupLatency: { ...lookupLatency, slowest }, actions, calls: callRows.slice(0, limit).map(call => view.row(call)),
        typedRecallShadow: recallShadowSummary(db, since),
        readerComparisons: summarizeReaderComparisons(comparisons.values()),
        truncatedActions: actionRows.length > limit, truncatedCalls: callRows.length > limit };
    },
    trace(id: string) {
      const view = activityView(activityHistory(db, { actionId: id }));
      const root = view.roots.get(id);
      if (!root) return null;
      const action = view.row(root);
      const isRecallAction = action.label === 'Answer practice card' || action.label === 'Previously queued · ' + recallShadowJob;
      const spans = view.ordered.filter(row => row.kind !== 'action').map(span => view.row(span, true));
      return { action, spans, preparation: preparationTrace(db, action, spans),
        typedRecallShadow: isRecallAction && action.reference ? recallShadowTrace(db, action.reference) : null,
        lookupDecisionId: root.lookupLatency ? JSON.parse(root.lookupLatency).decisionId as string : null,
        lookup: typeof root.lookupLatency === 'string' ? { ...lookupBreakdown(root.lookupLatency),
          ...comparisonsForActions(db, [root]).get(id),
          ...(typeof root.lookupInput === 'string' && { gesture: JSON.parse(root.lookupInput) as LookupGestureTrace }),
        } : null };
    },
  };
}
export type ActivityStore = ReturnType<typeof createActivity>;
