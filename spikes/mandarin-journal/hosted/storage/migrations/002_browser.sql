alter table journal.originals alter column attachment_id drop not null;
grant select on journal.action_encounters to journal_web;
grant select (status) on journal.jobs to journal_web;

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
