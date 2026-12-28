import type { Records } from '../../src/storage/unit.ts';

// Conflict keys are application identities. Sequence is local to the
// collection and carries display or evidence order, never a SQLite rowid.
export const evidence = {
  activity_links: { columns: 'kind reference spanId', keys: ['kind', 'reference'], serialized: [] },
  activity_reader_comparisons: {
    columns: 'answerId decisionId answerPriority completedAt comparison',
    keys: ['answerId'],
    serialized: [],
  },
  activity_recall_shadows: {
    columns: 'answerId version tutorAvailable ownerPid binary fourWay',
    keys: ['answerId'],
    serialized: [],
  },
  activity_spans: {
    columns:
      'id actionId parentId kind label phase dependencies reference startedAt finishedAt outcome ownerPid provider model inputTokens outputTokens cachedTokens writeTokens reasoningTokens costUsd costSource pricingBasis lookupLatency providerMetadata lookupInput practiceSessionId practiceMode practiceEvent',
    keys: ['id'],
    serialized: [],
  },
  curation_decisions: {
    columns: 'id pass revision disposition rank body_json',
    keys: ['id'],
    serialized: ['body_json'],
  },
  curation_members: {
    columns: 'pass candidate key forms_json decision assessment',
    keys: ['pass', 'candidate'],
    serialized: ['forms_json'],
  },
  curation_opportunities: { columns: 'id keys_json', keys: ['id'], serialized: ['keys_json'] },
  curation_passes: {
    columns:
      'seq id at day trigger previous model version instructions prompt_hash effort usage_json raw_json failure input_json event_ids_json lookup_hash snapshot_json stock_json review_cause',
    keys: ['id'],
    serialized: ['usage_json', 'input_json', 'event_ids_json', 'snapshot_json', 'stock_json'],
  },
  curation_preparations: {
    columns: 'decision revision status at detail card plan attempts retired_in',
    keys: ['decision'],
    serialized: ['card', 'plan', 'attempts'],
  },
  curation_revisions: {
    columns: 'id opportunity pass predecessors_json reason forms_json evidence_json focus objectives_json introduction',
    keys: ['id'],
    serialized: ['predecessors_json', 'forms_json', 'evidence_json', 'objectives_json'],
  },
  curation_servings: {
    columns: 'session card position at decision reason detail',
    keys: ['session', 'card', 'position'],
    serialized: [],
  },
  dev_notes: { columns: 'id created_at text context attachment_id client_id', keys: ['id'], serialized: [] },
  events: {
    columns: 'seq id at kind surface ref text context_json targets_json',
    keys: ['id'],
    serialized: ['context_json', 'targets_json'],
  },
  judgments: { columns: 'id event_id at source body_json', keys: ['id'], serialized: ['body_json'] },
  lookup_admissions: { columns: 'at source body_json', keys: ['sequence'], serialized: ['body_json'] },
  opportunity_teaching: {
    columns: 'revision teaching_id objective',
    keys: ['revision', 'teaching_id'],
    serialized: [],
  },
  practice_presentations: { columns: 'session_id card_id at', keys: ['session_id', 'card_id'], serialized: [] },
  practice_requests: { columns: 'event title detail forms encounter decision', keys: ['event'], serialized: [] },
  reading_import_receipts: { columns: 'action_id document_id', keys: ['action_id'], serialized: [] },
  receipts: { columns: 'id fingerprint', keys: ['id'], serialized: [] },
  record_meta: { columns: 'key value', keys: ['key'], serialized: [] },
  targets: {
    columns: 'id form kind gloss pinyin origin created_at hosted_json correction_json',
    keys: ['id'],
    serialized: ['hosted_json', 'correction_json'],
  },
  teaching_events: {
    columns: 'id receipt event_id card_id kind at objective excerpt forms_json',
    keys: ['id'],
    serialized: ['forms_json'],
  },
  tutor_action_confirmations: { columns: 'id kind pending confirmed_at', keys: ['id'], serialized: [] },
} as const satisfies Record<
  Exclude<keyof Records, 'curation_worker'>,
  { columns: string; keys: readonly string[]; serialized: readonly string[] }
>;
export const relations = {
  ...evidence,
  journal_head: {
    columns: 'revision practice_revision active_thread preferences board had_learning had_sittings high_water compared',
    keys: [],
    serialized: [],
  },
  threads: { columns: 'id title body', keys: ['id'], serialized: [] },
  turns: { columns: 'thread_id id role content body', keys: ['thread_id', 'id'], serialized: [] },
  margin_threads: { columns: 'id anchor body', keys: ['id'], serialized: [] },
  margin_messages: { columns: 'thread_id role content body', keys: ['thread_id', 'sequence'], serialized: [] },
  tutor_messages: { columns: 'message_id role content body', keys: ['sequence'], serialized: [] },
  reflections: { columns: 'id thread_id body', keys: ['id'], serialized: [] },
  saved_items: { columns: 'id kind title detail source body', keys: ['id'], serialized: [] },
  word_intakes: { columns: 'id status body', keys: ['id'], serialized: [] },
  observations: { columns: 'body', keys: ['sequence'], serialized: [] },
  legacy_learning: { columns: 'body', keys: ['sequence'], serialized: [] },
  documents: { columns: 'id title body', keys: ['id'], serialized: [] },
  reading_progress: {
    columns: 'document_id bookmark paragraph has_start sitting_start finished',
    keys: ['document_id'],
    serialized: [],
  },
  annotations: { columns: 'id document_id body', keys: ['id'], serialized: [] },
  practice_session: { columns: 'mode cursor_index notice body', keys: [], serialized: [] },
  practice_cards: { columns: 'queue card_id body', keys: ['queue', 'sequence'], serialized: [] },
  practice_attempts: { columns: 'id card answer result body', keys: ['id'], serialized: [] },
  practice_credits: { columns: 'session_id at seconds', keys: ['sequence'], serialized: [] },
  catalog: { columns: 'word_id body', keys: ['word_id'], serialized: [] },
  catalog_receipts: { columns: 'decision_id body', keys: ['decision_id'], serialized: [] },
  lookups: { columns: 'id body feedback', keys: ['id'], serialized: [] },
  reading_previews: { columns: 'token created_at body', keys: ['token'], serialized: [] },
} as const;
export type Relation = keyof typeof relations;
export const names = Object.keys(relations) as Relation[];
