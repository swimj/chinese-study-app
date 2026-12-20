-- A growth job inherits the original capture receipt. Its version is the
-- learner-local decision order. The lease and completion live in jobs.
alter table journal.jobs drop constraint jobs_kind_check,
  add check ((kind = 'interpret' and version = 1) or (kind = 'grow' and version > 0)),
  add unique (learner_id, job_id, encounter_id, kind, version);
create index growth_lane on journal.jobs (learner_id, version)
  where kind = 'grow' and status in ('queued','running');
grant insert (kind, version) on journal.jobs to journal_web;

create table journal.lookups (
  learner_id uuid,
  lookup_id uuid,
  request_id uuid not null,
  encounter_id uuid not null,
  job_id uuid not null,
  kind text generated always as ('grow') stored,
  decision_order integer not null,
  gesture text not null check (gesture in ('selection','tap')),
  focus_start integer not null,
  focus_end integer not null,
  span_start integer not null,
  span_end integer not null,
  word text not null,
  pinyin text not null,
  meaning text not null,
  evidence jsonb not null,
  decided_at timestamptz not null default clock_timestamp(),
  check (0 <= span_start and span_start <= focus_start and focus_start < focus_end and focus_end <= span_end),
  primary key (learner_id, lookup_id),
  unique (learner_id, decision_order),
  unique (learner_id, job_id),
  unique (learner_id, request_id),
  foreign key (learner_id, job_id, encounter_id, kind, decision_order)
    references journal.jobs (learner_id, job_id, encounter_id, kind, version)
);
create index lookup_history on journal.lookups (learner_id, encounter_id, decision_order);

create table journal.wrong_flags (
  learner_id uuid,
  lookup_id uuid,
  flag_id uuid not null,
  request_id uuid not null,
  flagged_at timestamptz not null default clock_timestamp(),
  primary key (learner_id, lookup_id),
  unique (learner_id, flag_id),
  unique (learner_id, request_id),
  foreign key (learner_id, lookup_id) references journal.lookups
);

-- The receipt also records the learned label. Repeated decisions link
-- back to the first addition while preserving each decision's evidence.
create table journal.growth (
  learner_id uuid,
  lookup_id uuid,
  sense_id uuid not null,
  label text not null,
  published_at timestamptz not null default clock_timestamp(),
  primary key (learner_id, lookup_id),
  foreign key (learner_id, lookup_id) references journal.lookups,
  foreign key (learner_id, sense_id) references journal.growth
);

do $$
declare relation regclass;
begin
  foreach relation in array array['journal.lookups'::regclass, 'journal.wrong_flags'::regclass, 'journal.growth'::regclass]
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
grant select on journal.lookups, journal.wrong_flags, journal.growth to journal_web, journal_worker;
grant insert on journal.lookups, journal.wrong_flags to journal_web;
grant insert on journal.growth to journal_worker;

-- Invalidate even an in-flight lease without giving web general job writes.
create function journal.cancel_flagged() returns trigger
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
begin
  with stopped as (
    update journal.jobs j set status = 'cancelled', lease_token = null, lease_until = null
    from journal.lookups l where l.learner_id = new.learner_id and l.lookup_id = new.lookup_id
      and j.learner_id = l.learner_id and j.job_id = l.job_id and j.status in ('queued','running')
    returning j.learner_id, j.job_id, j.attempts
  )
  insert into journal.trace(learner_id, job_id, attempt, event)
    select learner_id, job_id, attempts, 'cancelled' from stopped;
  return new;
end $$;
create trigger cancel_growth after insert on journal.wrong_flags
  for each row execute function journal.cancel_flagged();
