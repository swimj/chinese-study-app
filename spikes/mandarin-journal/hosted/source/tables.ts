import type { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import { checked, requireSource } from './errors.ts';

// Independent allowlist, including columns added by local upgrades. Keep the
// original serialized values and SQLite row order even for opaque diagnostics.
const text = z.string(), integer = z.int(), real = z.number();
const columns = {
  activity_links: { kind: text, reference: text, spanId: text },
  activity_reader_comparisons: { answerId: text, decisionId: text, answerPriority: integer, completedAt: text,
    comparison: text },
  activity_recall_shadows: { answerId: text, version: text, tutorAvailable: integer,
    ownerPid: integer.nullable(), binary: text.nullable(), fourWay: text.nullable() },
  activity_spans: { id: text, actionId: text, parentId: text.nullable(), kind: text, label: text, phase: text,
    dependencies: text, reference: text.nullable(), startedAt: text, finishedAt: text.nullable(),
    outcome: text.nullable(), ownerPid: integer.nullable(), provider: text.nullable(), model: text.nullable(),
    inputTokens: integer.nullable(), outputTokens: integer.nullable(), cachedTokens: integer.nullable(),
    writeTokens: integer.nullable(), reasoningTokens: integer.nullable(), costUsd: real.nullable(),
    costSource: text, pricingBasis: text.nullable(), lookupLatency: text.nullable(),
    providerMetadata: text.nullable(), lookupInput: text.nullable(), practiceSessionId: text.nullable(),
    practiceMode: text.nullable(), practiceEvent: text.nullable() },
  curation_decisions: { id: text, pass: text, revision: text, disposition: text, rank: integer.nullable(),
    body_json: text },
  curation_members: { pass: text, candidate: text, key: text, forms_json: text, decision: text.nullable(),
    assessment: text.nullable() },
  curation_opportunities: { id: text, keys_json: text },
  curation_passes: { seq: integer, id: text, at: text, day: text, trigger: text, previous: text.nullable(),
    model: text, version: text, instructions: text, prompt_hash: text, effort: text, usage_json: text.nullable(),
    raw_json: text.nullable(), failure: text.nullable(), input_json: text, event_ids_json: text,
    lookup_hash: text, snapshot_json: text.nullable(), stock_json: text.nullable(),
    review_cause: text.nullable() },
  curation_preparations: { decision: text, revision: text, status: text, at: text, detail: text,
    card: text.nullable(), plan: text, attempts: text, retired_in: text.nullable() },
  curation_revisions: { id: text, opportunity: text, pass: text, predecessors_json: text, reason: text,
    forms_json: text, evidence_json: text, focus: text, objectives_json: text, introduction: text },
  curation_servings: { session: text, card: text, position: integer, at: text, decision: text.nullable(),
    reason: text, detail: text },
  curation_worker: { id: integer, pid: integer.nullable(), owner: text.nullable(), compared: text.nullable(),
    review_pid: integer.nullable(), review_owner: text.nullable() },
  dev_notes: { id: integer, created_at: text, text: text, context: text, attachment_id: text.nullable(),
    client_id: text.nullable() },
  events: { seq: integer, id: text, at: text.nullable(), kind: text, surface: text, ref: text.nullable(),
    text: text, context_json: text, targets_json: text },
  journal: { id: integer, revision: integer, body: text },
  judgments: { id: text, event_id: text, at: text, source: text, body_json: text },
  lookup_admissions: { at: text, source: text, body_json: text },
  opportunity_teaching: { revision: text, teaching_id: integer, objective: text },
  practice_attempts: { position: integer, id: text, body: text },
  practice_presentations: { session_id: text, card_id: text, at: text },
  practice_requests: { event: text, title: text, detail: text, forms: text, encounter: text,
    decision: text.nullable() },
  practice_state: { id: integer, revision: integer, practice: text, pending: text, practice_time: text,
    notice: text },
  reading_import_receipts: { action_id: text, document_id: text },
  receipts: { id: text, fingerprint: text },
  record_meta: { key: text, value: text },
  sqlite_sequence: { name: text, seq: integer },
  targets: { id: integer, form: text, kind: text, gloss: text.nullable(), pinyin: text.nullable(), origin: text,
    created_at: text, hosted_json: text.nullable(), correction_json: text.nullable() },
  teaching_events: { id: integer, receipt: text, event_id: text.nullable(), card_id: text.nullable(), kind: text,
    at: text, objective: text, excerpt: text, forms_json: text },
  tutor_action_confirmations: { id: text, kind: text, pending: text.nullable(), confirmed_at: text.nullable() },
};

export type Table = keyof typeof columns;
export type RawTables = { [K in Table]: Array<z.infer<z.ZodObject<typeof columns[K]>> & { rowid: number }> };

// All unlisted columns of mixed records are learner data. A nested field
// identifies the lease inside the JSON value, never the whole answer.
const transient = {
  activity_spans: ['ownerPid'],
  activity_recall_shadows: ['ownerPid'],
  practice_state: ['practice.pendingRecall.grader'],
} as const satisfies Partial<{ [K in Table]: readonly (keyof typeof columns[K] | `${string & keyof typeof columns[K]}.${string}`)[] }>;

export const tables = Object.keys(columns) as Table[];
export const classification = tables.map(name => ({
  name, columns: Object.keys(columns[name]),
  category: name === 'curation_worker' || name === 'sqlite_sequence' ? 'rebuildable' :
    Object.hasOwn(transient, name) ? 'mixed' : 'learner',
  transient: transient[name as keyof typeof transient] ?? [],
}));

// The server's activity store, developer mode and first lookup admission
// install these independently of openJournal.
const optional = new Set<Table>(['activity_links', 'activity_spans', 'activity_reader_comparisons',
  'dev_notes', 'lookup_admissions']);

export function readTables(db: DatabaseSync): RawTables {
  const present = new Set(db.prepare("SELECT name FROM sqlite_schema WHERE type='table'").all().map(row => row.name));
  for (const name of present) {
    requireSource(typeof name === 'string' && Object.hasOwn(columns, name), 'Unknown SQLite table');
  }
  requireSource(present.has('activity_links') === present.has('activity_spans'), 'Incomplete activity schema');
  const entries = tables.map(name => {
    if (!present.has(name)) {
      requireSource(optional.has(name), 'Missing required SQLite table');
      return [name, []];
    }
    const shape = columns[name];
    const actual = db.prepare('SELECT name, type, hidden FROM pragma_table_xinfo(?)').all(name);
    for (const col of actual) {
      requireSource(typeof col.name === 'string' && Object.hasOwn(shape, col.name) && !col.hidden, 'Unknown SQLite column');
      const field: z.ZodType = Reflect.get(shape, col.name);
      const base = field instanceof z.ZodNullable ? field.unwrap() : field;
      const type = name === 'sqlite_sequence' ? '' : base === text ? 'TEXT' : base === real ? 'REAL' : 'INTEGER';
      requireSource(col.type === type, 'Unsupported SQLite column type');
    }
    requireSource(actual.length === Object.keys(shape).length, 'Missing required SQLite column');
    const schema = z.strictObject({ rowid: integer, ...shape });
    const rows = db.prepare(`SELECT rowid AS rowid, * FROM "${name}" ORDER BY rowid`).all();
    return [name, checked('Invalid SQLite record', () => rows.map(row => schema.parse(row)))];
  });
  return Object.fromEntries(entries) as RawTables;
}
