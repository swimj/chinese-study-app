import type { DatabaseSync } from 'node:sqlite';
import type { State } from './journal.ts';
import type { ReaderDecisionRow } from './src/reading/reader-ledger.ts';
import type { CatalogFile } from './src/reading/reader-catalog.ts';
import { createRequire } from 'node:module';

// This entry point is only used by local servers and offline tools.
export function openLocal(...args: ConstructorParameters<typeof DatabaseSync>) {
  const sqlite: typeof import('node:sqlite') = createRequire(import.meta.url)('node:sqlite');
  return new sqlite.DatabaseSync(...args);
}

export type Store = DatabaseSync | Unit;
export const isUnit = (store: Store): store is Unit => store instanceof Unit;

export type JournalBody = Omit<State, 'practice' | 'pending' | 'attempts' | 'notice' | 'practiceTime'>;
// Only the latest tutor pass needs its open list in the working set.
// Full prompts and snapshots travel on insert and during the offline audit.
export type ComparisonRecord = {
  seq: number;
  id: string;
  at: string;
  day: string;
  trigger: string;
  failure: string | null;
  review_cause: string | null;
  openList?: { ids: string[]; vacancies: number | null } | null;
};
export type ComparisonTrace = {
  previous: string | null;
  model: string;
  version: string;
  instructions: string;
  prompt_hash: string;
  effort: string;
  usage_json: string | null;
  raw_json: string | null;
  input_json: string;
  event_ids_json: string;
  lookup_hash: string;
  snapshot_json: string | null;
  stock_json: string | null;
};
export type Records = {
  activity_links: { kind: string; reference: string; spanId: string }[];
  activity_reader_comparisons: {
    answerId: string;
    decisionId: string;
    answerPriority: number;
    completedAt: string;
    comparison: string;
  }[];
  activity_recall_shadows: {
    answerId: string;
    version: string;
    tutorAvailable: number;
    ownerPid: number | null;
    binary: string | null;
    fourWay: string | null;
  }[];
  activity_spans: {
    id: string;
    actionId: string;
    parentId: string | null;
    kind: string;
    label: string;
    phase: string;
    dependencies: string;
    reference: string | null;
    startedAt: string;
    finishedAt: string | null;
    outcome: string | null;
    ownerPid: number | null;
    provider: string | null;
    model: string | null;
    inputTokens: number | null;
    outputTokens: number | null;
    cachedTokens: number | null;
    writeTokens: number | null;
    reasoningTokens: number | null;
    costUsd: number | null;
    costSource: string;
    pricingBasis: string | null;
    lookupLatency: string | null;
    providerMetadata: string | null;
    lookupInput: string | null;
    practiceSessionId: string | null;
    practiceMode: string | null;
    practiceEvent: string | null;
  }[];
  curation_decisions: {
    id: string;
    pass: string;
    revision: string;
    disposition: string;
    rank: number | null;
    body_json: string;
  }[];
  curation_members: {
    pass: string;
    candidate: string;
    key: string;
    forms_json: string;
    decision: string | null;
    assessment: string | null;
  }[];
  curation_opportunities: { id: string; keys_json: string }[];
  curation_passes: (ComparisonRecord & Partial<ComparisonTrace>)[];
  curation_preparations: {
    decision: string;
    revision: string;
    status: string;
    at: string;
    detail: string;
    card: string | null;
    plan: string;
    attempts: string;
    retired_in: string | null;
  }[];
  curation_revisions: {
    id: string;
    opportunity: string;
    pass: string;
    predecessors_json: string;
    reason: string;
    forms_json: string;
    evidence_json: string;
    focus: string;
    objectives_json: string;
    introduction: string;
  }[];
  curation_servings: {
    session: string;
    card: string;
    position: number;
    at: string;
    decision: string | null;
    reason: string;
    detail: string;
  }[];
  curation_worker: {
    id: number;
    pid: number | null;
    owner: string | null;
    compared: string | null;
    review_pid: number | null;
    review_owner: string | null;
  }[];
  dev_notes: {
    id: number;
    created_at: string;
    text: string;
    context: string;
    attachment_id: string | null;
    client_id: string | null;
  }[];
  events: {
    seq: number;
    id: string;
    at: string | null;
    kind: string;
    surface: string;
    ref: string | null;
    text: string;
    context_json: string;
    targets_json: string;
  }[];
  judgments: { id: string; event_id: string; at: string; source: string; body_json: string }[];
  lookup_admissions: { at: string; source: string; body_json: string }[];
  opportunity_teaching: { revision: string; teaching_id: number; objective: string }[];
  practice_presentations: { session_id: string; card_id: string; at: string }[];
  practice_requests: {
    event: string;
    title: string;
    detail: string;
    forms: string;
    encounter: string;
    decision: string | null;
  }[];
  reading_import_receipts: { action_id: string; document_id: string }[];
  receipts: { id: string; fingerprint: string }[];
  record_meta: { key: string; value: string }[];
  targets: {
    id: number;
    form: string;
    kind: string;
    gloss: string | null;
    pinyin: string | null;
    origin: string;
    created_at: string;
    hosted_json: string | null;
    correction_json: string | null;
  }[];
  teaching_events: {
    id: number;
    receipt: string;
    event_id: string | null;
    card_id: string | null;
    kind: string;
    at: string;
    objective: string;
    excerpt: string;
    forms_json: string;
  }[];
  tutor_action_confirmations: { id: string; kind: string; pending: string | null; confirmed_at: string | null }[];
};

// No update or delete operation exists for these collections. A checkpoint
// advances their insert cursors. Rollback can reuse the original row objects.
export const appendOnly = new Set<string>([
  'events',
  'judgments',
  'receipts',
  'reading_import_receipts',
  'practice_presentations',
  'teaching_events',
  'lookup_admissions',
  'opportunity_teaching',
  'curation_passes',
  'curation_members',
  'curation_decisions',
  'curation_revisions',
  'curation_opportunities',
  'curation_servings',
] satisfies (keyof Records)[]);

// A working set for synchronous decisions between asynchronous commits.
// Rows contain scalars only. Journal, attempt and deck edits replace objects,
// so a rollback needs only the prior references and copies of mutable rows.
export class Unit {
  rows: Records;
  journal: JournalBody;
  journalRevision = 0;
  practiceRevision = 0;
  practice: State['practice'];
  attempts: State['attempts'];
  pending: State['pending'];
  practiceTime: State['practiceTime'];
  notice: string;
  images = new Map<string, Buffer>();
  lookups = new Map<string, ReaderDecisionRow>();
  catalog?: CatalogFile;
  previews = new Map<string, { created_at: string; body: string }>();
  lookupReceipts = new Map<string, { fingerprint: string; status: number; result: string }>();
  highWater = { events: 0, targets: 0, dev_notes: 0, teaching_events: 0, curation_passes: 0 };
  isOpen = true;
  dirty = true;
  private undo?: () => void;

  constructor(state: State, records: Records) {
    this.rows = records;
    const { practice, pending, attempts, practiceTime, notice, ...journal } = state;
    this.journal = journal;
    this.practice = practice;
    this.pending = pending;
    this.attempts = attempts;
    this.practiceTime = practiceTime;
    this.notice = notice;
  }
  next(table: keyof Unit['highWater']) {
    return ++this.highWater[table];
  }
  append<K extends 'activity' | 'tutor'>(key: K, value: JournalBody[K][number]) {
    this.journal = { ...this.journal, [key]: [...this.journal[key], value] };
    this.journalRevision++;
  }
  close() {
    this.isOpen = false;
  }
  get isTransaction() {
    return !!this.undo;
  }
  begin() {
    if (this.undo) throw new Error('Nested write');
    const { journal, journalRevision, practiceRevision, practice, pending, attempts, practiceTime, notice, catalog } =
      this;
    const rows = Object.fromEntries(
      Object.entries(this.rows).map(([key, values]) => [
        key,
        appendOnly.has(key) ? values.slice() : values.map((row) => ({ ...row })),
      ]),
    );
    const previews = new Map(this.previews);
    const highWater = { ...this.highWater };
    this.undo = () =>
      Object.assign(this, {
        rows,
        previews,
        highWater,
        journal,
        journalRevision,
        practiceRevision,
        practice,
        pending,
        attempts,
        practiceTime,
        notice,
        catalog,
      });
  }
  finish(commit: boolean) {
    if (!this.undo) throw new Error('Missing write');
    if (!commit) this.undo();
    this.undo = undefined;
    this.dirty = true;
  }
}

export function beginWrite(db: Store) {
  if (isUnit(db)) db.begin();
  else db.exec('BEGIN IMMEDIATE');
}
export function commitWrite(db: Store) {
  if (isUnit(db)) db.finish(true);
  else db.exec('COMMIT');
}
export function rollbackWrite(db: Store) {
  if (isUnit(db)) db.finish(false);
  else db.exec('ROLLBACK');
}
