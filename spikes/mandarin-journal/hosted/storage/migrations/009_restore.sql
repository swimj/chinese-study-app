-- A promoted PITR sibling has a *new* insertion timeline even though it
-- inherits every row. A restart of the original keeps its timeline.
create table control.restore (
  singleton boolean primary key check (singleton),
  opened_timeline text not null,
  sessions_after timestamptz,
  checked_timeline text,
  target timestamptz,
  replay_lsn pg_lsn,
  replay_time timestamptz
);
insert into control.restore(singleton, opened_timeline)
values (true, left(pg_walfile_name(pg_current_wal_insert_lsn()), 8));

alter table control.learners add column reviewed boolean not null default true;
alter table journal.jobs
  add column held boolean not null default false;

create function journal.is_open() returns boolean
language sql security definer set search_path = pg_catalog, pg_temp as $$
  select case when pg_is_in_recovery() then false else exists (
    select from control.restore
    where opened_timeline = left(pg_walfile_name(pg_current_wal_insert_lsn()), 8)
  ) end
$$;
grant execute on function journal.is_open() to journal_web, journal_worker;

-- Cover even a pool reconnecting underneath a running process.
create or replace function journal.authorize(expected integer) returns boolean
language sql security definer set search_path = pg_catalog, pg_temp as $$
  select journal.is_open() and reviewed and enabled and generation = expected
  from control.learners
  where learner_id = nullif(current_setting('journal.learner_id', true), '')::uuid
  for update
$$;
create or replace function journal.work_queue() returns table(learner_id uuid, generation integer)
language sql security definer set search_path = pg_catalog, pg_temp as $$
  select l.learner_id, l.generation from control.learners l
  where journal.is_open() and reviewed and enabled order by l.learner_id
$$;
create or replace function journal.worker_polled() returns void
language sql security definer set search_path = pg_catalog, pg_temp as $$
  insert into control.worker_health select true, clock_timestamp() where journal.is_open()
  on conflict (singleton) do update set polled_at = excluded.polled_at
$$;

-- JWT iat advances on refresh. Only a signed session creation time can
-- cross the post-recovery boundary. Drop the former two-argument path.
drop function journal.resolve_identity(text,text);
create function journal.resolve_identity(i text, s text, created_ms bigint)
returns table(learner_id uuid, generation integer)
language sql security definer set search_path = pg_catalog, pg_temp as $$
  select l.learner_id, l.generation from control.learners l cross join control.restore r
  where journal.is_open() and l.issuer = i and l.subject = s and l.enabled and l.reviewed
    and (r.sessions_after is null or
      (created_ms > extract(epoch from r.sessions_after) * 1000
       and created_ms <= extract(epoch from clock_timestamp()) * 1000))
$$;
grant execute on function journal.resolve_identity(text,text,bigint) to journal_web;

-- Also deny direct, tenant-bound SQL while closed or awaiting review.
create function journal.reviewed() returns boolean
language sql security definer set search_path = pg_catalog, pg_temp as $$
  select journal.is_open() and exists (
    select from control.learners where reviewed and enabled
      and learner_id = nullif(current_setting('journal.learner_id', true), '')::uuid
  )
$$;
grant execute on function journal.reviewed() to journal_web, journal_worker;
do $$
declare relation regclass;
begin
  for relation in select oid::regclass from pg_class
    where relnamespace = 'journal'::regnamespace and relkind = 'r'
  loop
    execute format('create policy recovered_access on %s as restrictive to journal_web, journal_worker
      using ((select journal.reviewed())) with check ((select journal.reviewed()))', relation);
  end loop;
end $$;
