-- The unreleased mirror format has no production upgrade path.
-- Refuse even a provisioned empty account. Use a fresh database.
do $$ begin
  if exists (select from control.learners) then raise exception 'Fresh database required'; end if;
end $$;
alter table journal.settings add column version bigint not null default 0,
  add column claim uuid, add column claim_until timestamptz, add column resume boolean not null default false;
grant update (version,claim,claim_until,resume) on journal.settings to journal_worker;

drop table journal.lookups;
drop table journal.reading_previews;
drop table journal.catalog;
drop table journal.activity_links;
drop table journal.activity_reader_comparisons;
drop table journal.activity_recall_shadows;
drop table journal.activity_spans;
drop table journal.curation_decisions;
drop table journal.curation_members;
drop table journal.curation_opportunities;
drop table journal.curation_passes;
drop table journal.curation_preparations;
drop table journal.curation_revisions;
drop table journal.curation_servings;
drop table journal.curation_worker;
drop table journal.dev_notes;
drop table journal.events;
drop table journal.journal;
drop table journal.judgments;
drop table journal.lookup_admissions;
drop table journal.opportunity_teaching;
drop table journal.practice_attempts;
drop table journal.practice_presentations;
drop table journal.practice_requests;
drop table journal.practice_state;
drop table journal.reading_import_receipts;
drop table journal.receipts;
drop table journal.record_meta;
drop table journal.sqlite_sequence;
drop table journal.targets;
drop table journal.teaching_events;
drop table journal.tutor_action_confirmations;

create table journal.activity_links (
  learner_id uuid references journal.settings,
  sequence integer not null check (sequence >= 0),
  "kind" text not null,
  "reference" text not null,
  "spanId" text not null,
  primary key (learner_id, "kind", "reference")
);

create table journal.activity_reader_comparisons (
  learner_id uuid references journal.settings,
  sequence integer not null check (sequence >= 0),
  "answerId" text not null,
  "decisionId" text not null,
  "answerPriority" bigint not null,
  "completedAt" text not null,
  "comparison" text not null,
  primary key (learner_id, "answerId")
);

create table journal.activity_recall_shadows (
  learner_id uuid references journal.settings,
  sequence integer not null check (sequence >= 0),
  "answerId" text not null,
  "version" text not null,
  "tutorAvailable" bigint not null,
  "ownerPid" bigint,
  "binary" text,
  "fourWay" text,
  primary key (learner_id, "answerId")
);

create table journal.activity_spans (
  learner_id uuid references journal.settings,
  sequence integer not null check (sequence >= 0),
  "id" text not null,
  "actionId" text not null,
  "parentId" text,
  "kind" text not null,
  "label" text not null,
  "phase" text not null,
  "dependencies" text not null,
  "reference" text,
  "startedAt" text not null,
  "finishedAt" text,
  "outcome" text,
  "ownerPid" bigint,
  "provider" text,
  "model" text,
  "inputTokens" bigint,
  "outputTokens" bigint,
  "cachedTokens" bigint,
  "writeTokens" bigint,
  "reasoningTokens" bigint,
  "costUsd" double precision,
  "costSource" text not null,
  "pricingBasis" text,
  "lookupLatency" text,
  "providerMetadata" text,
  "lookupInput" text,
  "practiceSessionId" text,
  "practiceMode" text,
  "practiceEvent" text,
  primary key (learner_id, "id")
);

create table journal.curation_decisions (
  learner_id uuid references journal.settings,
  sequence integer not null check (sequence >= 0),
  "id" text not null,
  "pass" text not null,
  "revision" text not null,
  "disposition" text not null,
  "rank" bigint,
  "body_json" json not null,
  unique (learner_id, "pass", "rank"),
  unique (learner_id, "pass", "revision"),
  primary key (learner_id, "id")
);

create table journal.curation_members (
  learner_id uuid references journal.settings,
  sequence integer not null check (sequence >= 0),
  "pass" text not null,
  "candidate" text not null,
  "key" text not null,
  "forms_json" json not null,
  "decision" text,
  "assessment" text,
  unique (learner_id, "pass", "key"),
  primary key (learner_id, "pass", "candidate")
);

create table journal.curation_opportunities (
  learner_id uuid references journal.settings,
  sequence integer not null check (sequence >= 0),
  "id" text not null,
  "keys_json" json not null,
  primary key (learner_id, "id")
);

create table journal.curation_passes (
  learner_id uuid references journal.settings,
  sequence integer not null check (sequence >= 0),
  "seq" bigint not null,
  "id" text not null,
  "at" text not null,
  "day" text not null,
  "trigger" text not null,
  "previous" text,
  "model" text not null,
  "version" text not null,
  "instructions" text not null,
  "prompt_hash" text not null,
  "effort" text not null,
  "usage_json" json,
  "raw_json" text,
  "failure" text,
  "input_json" json not null,
  "event_ids_json" json not null,
  "lookup_hash" text not null,
  "snapshot_json" json,
  "stock_json" json,
  "review_cause" text,
  unique (learner_id, "seq"),
  primary key (learner_id, "id")
);

create table journal.curation_preparations (
  learner_id uuid references journal.settings,
  sequence integer not null check (sequence >= 0),
  "decision" text not null,
  "revision" text not null,
  "status" text not null,
  "at" text not null,
  "detail" text not null,
  "card" json,
  "plan" json not null,
  "attempts" json not null,
  "retired_in" text,
  primary key (learner_id, "decision")
);

create table journal.curation_revisions (
  learner_id uuid references journal.settings,
  sequence integer not null check (sequence >= 0),
  "id" text not null,
  "opportunity" text not null,
  "pass" text not null,
  "predecessors_json" json not null,
  "reason" text not null,
  "forms_json" json not null,
  "evidence_json" json not null,
  "focus" text not null,
  "objectives_json" json not null,
  "introduction" text not null,
  primary key (learner_id, "id")
);

create table journal.curation_servings (
  learner_id uuid references journal.settings,
  sequence integer not null check (sequence >= 0),
  "session" text not null,
  "card" text not null,
  "position" bigint not null,
  "at" text not null,
  "decision" text,
  "reason" text not null,
  "detail" text not null,
  primary key (learner_id, "session", "card", "position")
);

create table journal.dev_notes (
  learner_id uuid references journal.settings,
  sequence integer not null check (sequence >= 0),
  "id" bigint not null,
  "created_at" text not null,
  "text" text not null,
  "context" text not null,
  "attachment_id" text,
  "client_id" text,
  unique (learner_id, "client_id"),
  primary key (learner_id, "id")
);

create table journal.events (
  learner_id uuid references journal.settings,
  sequence integer not null check (sequence >= 0),
  "seq" bigint not null,
  "id" text not null,
  "at" text,
  "kind" text not null,
  "surface" text not null,
  "ref" text,
  "text" text not null,
  "context_json" json not null,
  "targets_json" json not null,
  unique (learner_id, "seq"),
  primary key (learner_id, "id")
);

create table journal.judgments (
  learner_id uuid references journal.settings,
  sequence integer not null check (sequence >= 0),
  "id" text not null,
  "event_id" text not null,
  "at" text not null,
  "source" text not null,
  "body_json" json not null,
  primary key (learner_id, "id")
);

create table journal.lookup_admissions (
  learner_id uuid references journal.settings,
  sequence integer not null check (sequence >= 0),
  "at" text not null,
  "source" text not null,
  "body_json" json not null,
  primary key (learner_id, "sequence")
);

create table journal.opportunity_teaching (
  learner_id uuid references journal.settings,
  sequence integer not null check (sequence >= 0),
  "revision" text not null,
  "teaching_id" bigint not null,
  "objective" text not null,
  primary key (learner_id, "revision", "teaching_id")
);

create table journal.practice_presentations (
  learner_id uuid references journal.settings,
  sequence integer not null check (sequence >= 0),
  "session_id" text not null,
  "card_id" text not null,
  "at" text not null,
  primary key (learner_id, "session_id", "card_id")
);

create table journal.practice_requests (
  learner_id uuid references journal.settings,
  sequence integer not null check (sequence >= 0),
  "event" text not null,
  "title" text not null,
  "detail" text not null,
  "forms" text not null,
  "encounter" text not null,
  "decision" text,
  primary key (learner_id, "event")
);

create table journal.reading_import_receipts (
  learner_id uuid references journal.settings,
  sequence integer not null check (sequence >= 0),
  "action_id" text not null,
  "document_id" text not null,
  primary key (learner_id, "action_id")
);

create table journal.receipts (
  learner_id uuid references journal.settings,
  sequence integer not null check (sequence >= 0),
  "id" text not null,
  "fingerprint" text not null,
  primary key (learner_id, "id")
);

create table journal.record_meta (
  learner_id uuid references journal.settings,
  sequence integer not null check (sequence >= 0),
  "key" text not null,
  "value" text not null,
  primary key (learner_id, "key")
);

create table journal.targets (
  learner_id uuid references journal.settings,
  sequence integer not null check (sequence >= 0),
  "id" bigint not null,
  "form" text not null,
  "kind" text not null,
  "gloss" text,
  "pinyin" text,
  "origin" text not null,
  "created_at" text not null,
  "hosted_json" json,
  "correction_json" json,
  unique (learner_id, "form"),
  primary key (learner_id, "id")
);

create table journal.teaching_events (
  learner_id uuid references journal.settings,
  sequence integer not null check (sequence >= 0),
  "id" bigint not null,
  "receipt" text not null,
  "event_id" text,
  "card_id" text,
  "kind" text not null,
  "at" text not null,
  "objective" text not null,
  "excerpt" text not null,
  "forms_json" json not null,
  unique (learner_id, "receipt"),
  primary key (learner_id, "id")
);

create table journal.tutor_action_confirmations (
  learner_id uuid references journal.settings,
  sequence integer not null check (sequence >= 0),
  "id" text not null,
  "kind" text not null,
  "pending" text,
  "confirmed_at" text,
  primary key (learner_id, "id")
);

create table journal.journal_head (
  learner_id uuid references journal.settings,
  sequence integer not null check (sequence >= 0),
  "revision" bigint not null,
  "practice_revision" bigint not null,
  "active_thread" text not null,
  "preferences" jsonb not null,
  "board" jsonb not null,
  "had_learning" boolean not null,
  "had_sittings" boolean not null,
  "high_water" jsonb not null,
  "compared" text,
  primary key (learner_id)
);

create table journal.threads (
  learner_id uuid references journal.settings,
  sequence integer not null check (sequence >= 0),
  "id" text not null,
  "title" text not null,
  "body" json not null,
  primary key (learner_id, "id")
);

create table journal.turns (
  learner_id uuid references journal.settings,
  sequence integer not null check (sequence >= 0),
  "thread_id" text not null,
  "id" text not null,
  "role" text not null,
  "content" text not null,
  "body" json not null,
  primary key (learner_id, "thread_id", "id")
);

create table journal.margin_threads (
  learner_id uuid references journal.settings,
  sequence integer not null check (sequence >= 0),
  "id" text not null,
  "anchor" json not null,
  "body" json not null,
  primary key (learner_id, "id")
);

create table journal.margin_messages (
  learner_id uuid references journal.settings,
  sequence integer not null check (sequence >= 0),
  "thread_id" text not null,
  "role" text not null,
  "content" text not null,
  "body" json not null,
  primary key (learner_id, "thread_id", "sequence")
);

create table journal.tutor_messages (
  learner_id uuid references journal.settings,
  sequence integer not null check (sequence >= 0),
  "message_id" text,
  "role" text not null,
  "content" text not null,
  "body" json not null,
  primary key (learner_id, "sequence")
);

create table journal.reflections (
  learner_id uuid references journal.settings,
  sequence integer not null check (sequence >= 0),
  "id" text not null,
  "thread_id" text not null,
  "body" json not null,
  primary key (learner_id, "id")
);

create table journal.saved_items (
  learner_id uuid references journal.settings,
  sequence integer not null check (sequence >= 0),
  "id" text not null,
  "kind" text not null,
  "title" text not null,
  "detail" text not null,
  "source" text not null,
  "body" json not null,
  primary key (learner_id, "id")
);

create table journal.word_intakes (
  learner_id uuid references journal.settings,
  sequence integer not null check (sequence >= 0),
  "id" text not null,
  "status" text not null,
  "body" json not null,
  primary key (learner_id, "id")
);

create table journal.observations (
  learner_id uuid references journal.settings,
  sequence integer not null check (sequence >= 0),
  "body" json not null,
  primary key (learner_id, "sequence")
);

create table journal.legacy_learning (
  learner_id uuid references journal.settings,
  sequence integer not null check (sequence >= 0),
  "body" json not null,
  primary key (learner_id, "sequence")
);

create table journal.documents (
  learner_id uuid references journal.settings,
  sequence integer not null check (sequence >= 0),
  "id" text not null,
  "title" text not null,
  "body" json not null,
  primary key (learner_id, "id")
);

create table journal.reading_progress (
  learner_id uuid references journal.settings,
  sequence integer not null check (sequence >= 0),
  "document_id" text not null,
  "bookmark" text,
  "paragraph" text,
  "has_start" boolean not null,
  "sitting_start" text,
  "finished" boolean not null,
  primary key (learner_id, "document_id")
);

create table journal.annotations (
  learner_id uuid references journal.settings,
  sequence integer not null check (sequence >= 0),
  "id" text not null,
  "document_id" text not null,
  "body" json not null,
  primary key (learner_id, "id")
);

create table journal.practice_session (
  learner_id uuid references journal.settings,
  sequence integer not null check (sequence >= 0),
  "mode" text not null,
  "cursor_index" integer not null,
  "notice" text not null,
  "body" json not null,
  primary key (learner_id)
);

create table journal.practice_cards (
  learner_id uuid references journal.settings,
  sequence integer not null check (sequence >= 0),
  "queue" text not null,
  "card_id" text not null,
  "body" json not null,
  primary key (learner_id, "queue", "sequence")
);

create table journal.practice_attempts (
  learner_id uuid references journal.settings,
  sequence integer not null check (sequence >= 0),
  "id" text not null,
  "card" json not null,
  "answer" text not null,
  "result" json not null,
  "body" json not null,
  primary key (learner_id, "id")
);

create table journal.practice_credits (
  learner_id uuid references journal.settings,
  sequence integer not null check (sequence >= 0),
  "session_id" text,
  "at" text not null,
  "seconds" double precision not null,
  primary key (learner_id, "sequence")
);

create table journal.catalog (
  learner_id uuid references journal.settings,
  sequence integer not null check (sequence >= 0),
  "word_id" text not null,
  "body" json not null,
  primary key (learner_id, "word_id")
);

create table journal.catalog_receipts (
  learner_id uuid references journal.settings,
  sequence integer not null check (sequence >= 0),
  "decision_id" text not null,
  "body" json not null,
  primary key (learner_id, "decision_id")
);

create table journal.lookups (
  learner_id uuid references journal.settings,
  sequence integer not null check (sequence >= 0),
  "id" uuid not null,
  "body" json not null,
  "feedback" json,
  primary key (learner_id, "id")
);

create table journal.reading_previews (
  learner_id uuid references journal.settings,
  sequence integer not null check (sequence >= 0),
  "token" uuid not null,
  "created_at" text not null,
  "body" json not null,
  primary key (learner_id, "token")
);
alter table journal.curation_members add foreign key (learner_id, "pass")
  references journal.curation_passes(learner_id,id) deferrable initially deferred;
alter table journal.curation_decisions add foreign key (learner_id, "pass")
  references journal.curation_passes(learner_id,id) deferrable initially deferred;
alter table journal.curation_decisions add foreign key (learner_id, "revision")
  references journal.curation_revisions(learner_id,id) deferrable initially deferred;
alter table journal.curation_revisions add foreign key (learner_id, "pass")
  references journal.curation_passes(learner_id,id) deferrable initially deferred;
alter table journal.curation_revisions add foreign key (learner_id, "opportunity")
  references journal.curation_opportunities(learner_id,id) deferrable initially deferred;
alter table journal.curation_preparations add foreign key (learner_id, "decision")
  references journal.curation_decisions(learner_id,id) deferrable initially deferred;
alter table journal.opportunity_teaching add foreign key (learner_id, "revision")
  references journal.curation_revisions(learner_id,id) deferrable initially deferred;
alter table journal.opportunity_teaching add foreign key (learner_id, "teaching_id")
  references journal.teaching_events(learner_id,id) deferrable initially deferred;
alter table journal.judgments add foreign key (learner_id, "event_id")
  references journal.events(learner_id,id) deferrable initially deferred;
alter table journal.teaching_events add foreign key (learner_id, "event_id")
  references journal.events(learner_id,id) deferrable initially deferred;
alter table journal.reading_import_receipts add foreign key (learner_id, "action_id")
  references journal.receipts(learner_id,id) deferrable initially deferred;
alter table journal.tutor_action_confirmations add foreign key (learner_id, "id")
  references journal.receipts(learner_id,id) deferrable initially deferred;
alter table journal.turns add foreign key (learner_id, "thread_id")
  references journal.threads(learner_id,id) deferrable initially deferred;
alter table journal.margin_messages add foreign key (learner_id, "thread_id")
  references journal.margin_threads(learner_id,id) deferrable initially deferred;

create index requests_due on journal.practice_requests (learner_id) where decision is null;
create index ready_cards on journal.curation_preparations (learner_id, status);
create index by_event on journal.judgments (learner_id, event_id, source);
create index recent_events on journal.events (learner_id, kind, seq desc);
create index by_action on journal.activity_spans (learner_id, "actionId");

do $$
declare relation regclass;
begin
  for relation in select oid::regclass from pg_class
    where relnamespace = 'journal'::regnamespace and relkind = 'r' and not relrowsecurity
  loop
    execute format('alter table %s enable row level security', relation);
    execute format('alter table %s force row level security', relation);
    execute format($policy$
      create policy bound_learner on %s
      using (learner_id = nullif(current_setting('journal.learner_id', true), '')::uuid)
      with check (learner_id = nullif(current_setting('journal.learner_id', true), '')::uuid)
    $policy$, relation);
    execute format($policy$
      create policy maintenance on %s as restrictive to journal_importer
        using (true) with check ((select journal.lock_import() is not null))
    $policy$, relation);
    execute format('grant select, insert, update, delete on %s to journal_worker', relation);
    execute format('grant select, insert on %s to journal_importer', relation);
  end loop;
end $$;
