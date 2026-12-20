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

-- Learner data. Originals, attachments and evidence are append-only for runtime roles.
create table journal.settings (
  learner_id uuid primary key references control.learners,
  time_zone text
);
create table journal.attachments (
  learner_id uuid references journal.settings,
  attachment_id uuid,
  media_type text not null default 'image/jpeg' check (media_type = 'image/jpeg'),
  bytes bytea not null check (octet_length(bytes) between 1 and 1048576),
  size_bytes integer generated always as (octet_length(bytes)) stored,
  digest bytea generated always as (sha256(bytes)) stored,
  primary key (learner_id, attachment_id)
);
create table journal.originals (
  learner_id uuid,
  original_id uuid,
  note text not null,
  attachment_id uuid not null,
  primary key (learner_id, original_id),
  foreign key (learner_id, attachment_id) references journal.attachments
);
create table journal.pieces (
  learner_id uuid,
  piece_id uuid,
  original_id uuid not null,
  primary key (learner_id, piece_id),
  foreign key (learner_id, original_id) references journal.originals
);
create table journal.encounters (
  learner_id uuid,
  encounter_id uuid,
  piece_id uuid not null,
  occurred_at timestamptz not null default clock_timestamp(),
  primary key (learner_id, encounter_id),
  foreign key (learner_id, piece_id) references journal.pieces
);
create table journal.actions (
  learner_id uuid,
  action_id uuid,
  kind text not null check (kind = 'capture'),
  recorded_at timestamptz not null default clock_timestamp(),
  recorded_order bigint not null,
  unique (learner_id, recorded_order),
  primary key (learner_id, action_id)
);
create table journal.action_encounters (
  learner_id uuid,
  action_id uuid,
  encounter_id uuid,
  primary key (learner_id, action_id, encounter_id),
  foreign key (learner_id, action_id) references journal.actions,
  foreign key (learner_id, encounter_id) references journal.encounters
);
create index encounter_actions on journal.action_encounters (learner_id, encounter_id, action_id);
create table journal.receipts (
  learner_id uuid,
  request_id text check (octet_length(request_id) between 1 and 256),
  action_id uuid not null,
  fingerprint bytea not null,
  primary key (learner_id, request_id),
  unique (learner_id, action_id),
  foreign key (learner_id, action_id) references journal.actions
);

-- The lease token and deadline are transient. All other job columns are durable.
create table journal.jobs (
  learner_id uuid,
  job_id uuid,
  action_id uuid not null,
  encounter_id uuid not null,
  kind text not null default 'interpret' check (kind = 'interpret'),
  version integer not null default 1,
  generation integer not null,
  status text not null default 'queued' check (status in ('queued','running','done','failed','cancelled')),
  available_at timestamptz not null default clock_timestamp(),
  attempts integer not null default 0 check (attempts >= 0),
  lease_token uuid,
  lease_until timestamptz,
  check ((status = 'running') = (lease_token is not null)),
  check ((status = 'running') = (lease_until is not null)),
  primary key (learner_id, job_id),
  unique (learner_id, kind, encounter_id, version),
  foreign key (learner_id, action_id) references journal.receipts (learner_id, action_id),
  foreign key (learner_id, action_id, encounter_id) references journal.action_encounters
);
create index pending on journal.jobs (learner_id, available_at, job_id)
  where status in ('queued','running');

-- One effect receipt per job. Evidence follows the job's exact action and encounter.
create table journal.interpretations (
  learner_id uuid,
  job_id uuid,
  author text not null,
  result text not null,
  created_at timestamptz not null default clock_timestamp(),
  primary key (learner_id, job_id),
  foreign key (learner_id, job_id) references journal.jobs
);
create table journal.trace (
  learner_id uuid,
  job_id uuid,
  attempt integer,
  event text check (event in ('claimed','published','retry','failed','cancelled')),
  recorded_at timestamptz not null default clock_timestamp(),
  primary key (learner_id, job_id, attempt, event),
  foreign key (learner_id, job_id) references journal.jobs
);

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

grant insert on journal.attachments, journal.originals, journal.pieces, journal.encounters,
  journal.actions, journal.action_encounters, journal.receipts to journal_web;
grant insert (learner_id, job_id, action_id, encounter_id, generation) on journal.jobs to journal_web;
grant select on journal.attachments, journal.originals, journal.pieces, journal.encounters,
  journal.receipts to journal_web, journal_worker;
grant select on journal.actions to journal_web;
grant select (learner_id, action_id, encounter_id, job_id, kind, version) on journal.jobs to journal_web;
grant select on journal.jobs to journal_worker;
grant select on journal.interpretations to journal_web;
grant update (status, attempts, available_at, lease_token, lease_until) on journal.jobs to journal_worker;
grant insert on journal.interpretations, journal.trace to journal_worker;
