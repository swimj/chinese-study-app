-- New dedicated database only. The earlier prototype used a different history.
-- Control. Only the offline owner and its fixed functions can touch this table.
create table control.learners (
  learner_id uuid primary key,
  enabled boolean not null default true,
  generation integer not null default 1 check (generation > 0)
);
alter table control.learners enable row level security;
alter table control.learners force row level security;
create policy administration on control.learners to journal_owner using (true) with check (true);

grant usage on schema journal to journal_web, journal_worker;
create function journal.authorize(expected integer) returns boolean
language sql security definer set search_path = pg_catalog, pg_temp as $$
  select enabled and generation = expected from control.learners
  where learner_id = nullif(current_setting('journal.learner_id', true), '')::uuid
  for update
$$;
create function journal.work_queue() returns table(learner_id uuid, generation integer)
language sql security definer set search_path = pg_catalog, pg_temp as $$
  select l.learner_id, l.generation from control.learners l where enabled order by l.learner_id
$$;
grant execute on function journal.authorize(integer) to journal_web, journal_worker;
grant execute on function journal.work_queue() to journal_worker;

-- Only an offline operator can add a binding. Existing unbound learners
-- remain unreachable. Neither runtime login can enumerate the directory.
alter table control.learners
  add column issuer text,
  add column subject text,
  add check ((issuer is null) = (subject is null)),
  add constraint unique_identity unique (issuer, subject);

create function journal.resolve_identity(i text, s text)
returns table(learner_id uuid, generation integer)
language sql security definer set search_path = pg_catalog, pg_temp as $$
  select l.learner_id, l.generation from control.learners l
  where l.issuer = i and l.subject = s and l.enabled
$$;
grant execute on function journal.resolve_identity(text,text) to journal_web;

create table control.signed_out (
  learner_id uuid references control.learners,
  session_id text,
  primary key (learner_id, session_id)
);
alter table control.signed_out enable row level security;
alter table control.signed_out force row level security;
create policy administration on control.signed_out to journal_owner using (true) with check (true);

-- Called after journal.authorize locks the learner. Logout and data
-- operations serialize even across processes and with still-valid JWTs.
create function journal.session_open(s text) returns boolean
language sql security definer set search_path = pg_catalog, pg_temp as $$
  select not exists (select from control.signed_out
    where learner_id = current_setting('journal.learner_id')::uuid and session_id = s)
$$;
create function journal.sign_out(s text) returns void
language sql security definer set search_path = pg_catalog, pg_temp as $$
  insert into control.signed_out values (current_setting('journal.learner_id')::uuid, s)
  on conflict do nothing
$$;
grant execute on function journal.session_open(text), journal.sign_out(text) to journal_web;

create function journal.schema_versions() returns text[]
language sql security definer set search_path = pg_catalog, pg_temp as $$
  select array_agg(version order by version) from control.migrations
$$;
grant execute on function journal.schema_versions() to journal_web, journal_worker;

grant usage on schema journal to journal_importer;
create table journal.settings (
  learner_id uuid primary key references control.learners,
  time_zone text not null,
  operator boolean not null default false,
  synthetic boolean not null default false,
  initialized boolean not null default false,
  import_digest text
);

-- Requests are durable until handled. A completed response is a short-lived
-- mailbox for the waiting web instance, never a substitute for a receipt.
create table journal.requests (
  learner_id uuid references journal.settings,
  id uuid,
  seq bigint generated always as identity,
  method text not null,
  path text not null,
  headers jsonb not null,
  payload bytea,
  draft text not null default '',
  status integer,
  response_headers jsonb,
  response bytea,
  finished_at timestamptz,
  primary key (learner_id, id)
);
create index outstanding on journal.requests (learner_id, seq) where status is null;
create index expired on journal.requests (learner_id, finished_at) where finished_at is not null;

create table journal.images (
  learner_id uuid references journal.settings, kind text check (kind in ('attachment','developer')),
  id text, bytes bytea not null check (octet_length(bytes) between 1 and 1048576),
  primary key (learner_id, kind, id),
  check (id = encode(sha256(bytes),'hex'))
);
create table journal.lookups (
  learner_id uuid references journal.settings, id uuid, body text not null,
  primary key (learner_id, id)
);
create table journal.lookup_receipts (
  learner_id uuid references journal.settings, id uuid, fingerprint text not null,
  status integer not null, result text not null, primary key (learner_id, id)
);
create table journal.reading_previews (
  learner_id uuid references journal.settings, ordinal bigint,
  token uuid not null, created_at text not null, body text not null,
  primary key (learner_id, ordinal), unique (learner_id, token)
);
create table journal.catalog (
  learner_id uuid primary key references journal.settings, body text not null
);

-- Preserve exact source columns and order. Nested JSON stays serialized
-- (receipts and model evidence can depend on its original representation).
create table journal."activity_links" (
  learner_id uuid references journal.settings, ordinal bigint,
  "kind" text not null,
  "reference" text not null,
  "spanId" text not null,
  primary key (learner_id, ordinal)
);
create table journal."activity_reader_comparisons" (
  learner_id uuid references journal.settings, ordinal bigint,
  "answerId" text not null,
  "decisionId" text not null,
  "answerPriority" bigint not null,
  "completedAt" text not null,
  "comparison" text not null,
  primary key (learner_id, ordinal)
);
create table journal."activity_recall_shadows" (
  learner_id uuid references journal.settings, ordinal bigint,
  "answerId" text not null,
  "version" text not null,
  "tutorAvailable" bigint not null,
  "ownerPid" bigint,
  "binary" text,
  "fourWay" text,
  primary key (learner_id, ordinal)
);
create table journal."activity_spans" (
  learner_id uuid references journal.settings, ordinal bigint,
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
  unique (learner_id, "id") deferrable initially deferred,
  primary key (learner_id, ordinal)
);
create table journal."curation_decisions" (
  learner_id uuid references journal.settings, ordinal bigint,
  "id" text not null,
  "pass" text not null,
  "revision" text not null,
  "disposition" text not null,
  "rank" bigint,
  "body_json" text not null,
  unique (learner_id, "id") deferrable initially deferred,
  primary key (learner_id, ordinal)
);
create table journal."curation_members" (
  learner_id uuid references journal.settings, ordinal bigint,
  "pass" text not null,
  "candidate" text not null,
  "key" text not null,
  "forms_json" text not null,
  "decision" text,
  "assessment" text,
  primary key (learner_id, ordinal)
);
create table journal."curation_opportunities" (
  learner_id uuid references journal.settings, ordinal bigint,
  "id" text not null,
  "keys_json" text not null,
  primary key (learner_id, ordinal)
);
create table journal."curation_passes" (
  learner_id uuid references journal.settings, ordinal bigint,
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
  "usage_json" text,
  "raw_json" text,
  "failure" text,
  "input_json" text not null,
  "event_ids_json" text not null,
  "lookup_hash" text not null,
  "snapshot_json" text,
  "stock_json" text,
  "review_cause" text,
  unique (learner_id, "id") deferrable initially deferred,
  primary key (learner_id, ordinal)
);
create table journal."curation_preparations" (
  learner_id uuid references journal.settings, ordinal bigint,
  "decision" text not null,
  "revision" text not null,
  "status" text not null,
  "at" text not null,
  "detail" text not null,
  "card" text,
  "plan" text not null,
  "attempts" text not null,
  "retired_in" text,
  unique (learner_id, "decision") deferrable initially deferred,
  primary key (learner_id, ordinal)
);
create table journal."curation_revisions" (
  learner_id uuid references journal.settings, ordinal bigint,
  "id" text not null,
  "opportunity" text not null,
  "pass" text not null,
  "predecessors_json" text not null,
  "reason" text not null,
  "forms_json" text not null,
  "evidence_json" text not null,
  "focus" text not null,
  "objectives_json" text not null,
  "introduction" text not null,
  unique (learner_id, "id") deferrable initially deferred,
  primary key (learner_id, ordinal)
);
create table journal."curation_servings" (
  learner_id uuid references journal.settings, ordinal bigint,
  "session" text not null,
  "card" text not null,
  "position" bigint not null,
  "at" text not null,
  "decision" text,
  "reason" text not null,
  "detail" text not null,
  primary key (learner_id, ordinal)
);
create table journal."curation_worker" (
  learner_id uuid references journal.settings, ordinal bigint,
  "id" bigint not null,
  "pid" bigint,
  "owner" text,
  "compared" text,
  "review_pid" bigint,
  "review_owner" text,
  primary key (learner_id, ordinal)
);
create table journal."dev_notes" (
  learner_id uuid references journal.settings, ordinal bigint,
  "id" bigint not null,
  "created_at" text not null,
  "text" text not null,
  "context" text not null,
  "attachment_id" text,
  "client_id" text,
  unique (learner_id, "client_id") deferrable initially deferred,
  primary key (learner_id, ordinal)
);
create table journal."events" (
  learner_id uuid references journal.settings, ordinal bigint,
  "seq" bigint not null,
  "id" text not null,
  "at" text,
  "kind" text not null,
  "surface" text not null,
  "ref" text,
  "text" text not null,
  "context_json" text not null,
  "targets_json" text not null,
  unique (learner_id, "id") deferrable initially deferred,
  primary key (learner_id, ordinal)
);
create table journal."journal" (
  learner_id uuid references journal.settings, ordinal bigint,
  "id" bigint not null,
  "revision" bigint not null,
  "body" text not null,
  primary key (learner_id, ordinal)
);
create table journal."judgments" (
  learner_id uuid references journal.settings, ordinal bigint,
  "id" text not null,
  "event_id" text not null,
  "at" text not null,
  "source" text not null,
  "body_json" text not null,
  unique (learner_id, "id") deferrable initially deferred,
  primary key (learner_id, ordinal)
);
create table journal."lookup_admissions" (
  learner_id uuid references journal.settings, ordinal bigint,
  "at" text not null,
  "source" text not null,
  "body_json" text not null,
  primary key (learner_id, ordinal)
);
create table journal."opportunity_teaching" (
  learner_id uuid references journal.settings, ordinal bigint,
  "revision" text not null,
  "teaching_id" bigint not null,
  "objective" text not null,
  primary key (learner_id, ordinal)
);
create table journal."practice_attempts" (
  learner_id uuid references journal.settings, ordinal bigint,
  "position" bigint not null,
  "id" text not null,
  "body" text not null,
  unique (learner_id, "id") deferrable initially deferred,
  primary key (learner_id, ordinal)
);
create table journal."practice_presentations" (
  learner_id uuid references journal.settings, ordinal bigint,
  "session_id" text not null,
  "card_id" text not null,
  "at" text not null,
  primary key (learner_id, ordinal)
);
create table journal."practice_requests" (
  learner_id uuid references journal.settings, ordinal bigint,
  "event" text not null,
  "title" text not null,
  "detail" text not null,
  "forms" text not null,
  "encounter" text not null,
  "decision" text,
  primary key (learner_id, ordinal)
);
create table journal."practice_state" (
  learner_id uuid references journal.settings, ordinal bigint,
  "id" bigint not null,
  "revision" bigint not null,
  "practice" text not null,
  "pending" text not null,
  "practice_time" text not null,
  "notice" text not null,
  primary key (learner_id, ordinal)
);
create table journal."reading_import_receipts" (
  learner_id uuid references journal.settings, ordinal bigint,
  "action_id" text not null,
  "document_id" text not null,
  unique (learner_id, "action_id") deferrable initially deferred,
  primary key (learner_id, ordinal)
);
create table journal."receipts" (
  learner_id uuid references journal.settings, ordinal bigint,
  "id" text not null,
  "fingerprint" text not null,
  unique (learner_id, "id") deferrable initially deferred,
  primary key (learner_id, ordinal)
);
create table journal."record_meta" (
  learner_id uuid references journal.settings, ordinal bigint,
  "key" text not null,
  "value" text not null,
  primary key (learner_id, ordinal)
);
create table journal."sqlite_sequence" (
  learner_id uuid references journal.settings, ordinal bigint,
  "name" text not null,
  "seq" bigint not null,
  primary key (learner_id, ordinal)
);
create table journal."targets" (
  learner_id uuid references journal.settings, ordinal bigint,
  "id" bigint not null,
  "form" text not null,
  "kind" text not null,
  "gloss" text,
  "pinyin" text,
  "origin" text not null,
  "created_at" text not null,
  "hosted_json" text,
  "correction_json" text,
  unique (learner_id, "form") deferrable initially deferred,
  primary key (learner_id, ordinal)
);
create table journal."teaching_events" (
  learner_id uuid references journal.settings, ordinal bigint,
  "id" bigint not null,
  "receipt" text not null,
  "event_id" text,
  "card_id" text,
  "kind" text not null,
  "at" text not null,
  "objective" text not null,
  "excerpt" text not null,
  "forms_json" text not null,
  unique (learner_id, "receipt") deferrable initially deferred,
  primary key (learner_id, ordinal)
);
create table journal."tutor_action_confirmations" (
  learner_id uuid references journal.settings, ordinal bigint,
  "id" text not null,
  "kind" text not null,
  "pending" text,
  "confirmed_at" text,
  unique (learner_id, "id") deferrable initially deferred,
  primary key (learner_id, ordinal)
);

-- Serialize against migrations, authorization, enablement and other imports.
-- No access to the identity directory or ability to disable an account.
create function journal.lock_import() returns text[]
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
begin
  lock table control.migrations in share mode;
  perform from control.learners
    where learner_id = nullif(current_setting('journal.learner_id', true), '')::uuid and not enabled
    for update;
  if not found then raise exception 'Expected a disabled learner'; end if;
  if exists(select from journal.requests where learner_id = current_setting('journal.learner_id')::uuid) then raise exception 'Outstanding requests'; end if;
  return journal.schema_versions();
end $$;


grant execute on function journal.lock_import() to journal_importer;
do $$
declare relation regclass;
begin
  for relation in select oid::regclass from pg_class
    where relnamespace = 'journal'::regnamespace and relkind = 'r'
  loop
    execute format('alter table %s enable row level security', relation);
    execute format('alter table %s force row level security', relation);
    execute format($policy$
      create policy bound_learner on %s
      using (learner_id = nullif(current_setting('journal.learner_id', true), '')::uuid)
      with check (learner_id = nullif(current_setting('journal.learner_id', true), '')::uuid)
    $policy$, relation);
  end loop;
end $$;

-- Enforce maintenance even if an offline caller forgets the initial lock.
-- An uncorrelated subquery takes the lock once per statement.
do $$
declare relation regclass;
begin
  for relation in select oid::regclass from pg_class
    where relnamespace = 'journal'::regnamespace and relkind = 'r'
  loop
    execute format($policy$
      create policy maintenance on %s as restrictive to journal_importer
        using (true) with check ((select journal.lock_import() is not null))
    $policy$, relation);
  end loop;
end $$;

grant select on journal.settings to journal_web;
grant select, insert, delete on journal.requests to journal_web;
grant select, insert, update, delete on all tables in schema journal to journal_worker;
revoke insert, update, delete on journal.settings from journal_worker;
grant update (initialized,time_zone) on journal.settings to journal_worker;
grant select, insert on all tables in schema journal to journal_importer;
revoke insert on journal.settings, journal.requests from journal_importer;
grant update (initialized,import_digest,time_zone) on journal.settings to journal_importer;
