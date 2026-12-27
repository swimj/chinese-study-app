-- Operator-managed bindings. Runtime logins cannot enumerate connections
-- or read token hashes. Use the same ownership and policy as control.learners.
create table control.connections (
  learner_id uuid references control.learners,
  id uuid,
  operation text not null,
  token_hash bytea not null unique check (octet_length(token_hash) = 32),
  created_at timestamptz not null default now(),
  revoked_at timestamptz,
  primary key (learner_id, id)
);
alter table control.connections enable row level security;
alter table control.connections force row level security;
create policy administration on control.connections to journal_owner using (true) with check (true);

-- Repeated inside the authorized admission and reply transactions. Hold
-- the binding against concurrent revocation until each transaction ends.
create function journal.resolve_connection(digest bytea, permission text)
returns table(learner_id uuid, generation integer)
language sql security definer set search_path = pg_catalog, pg_temp as $$
  select l.learner_id, l.generation
  from control.connections c join control.learners l on l.learner_id = c.learner_id
  where c.token_hash = digest and c.operation = permission and c.revoked_at is null and l.enabled
  for share of c
$$;
grant execute on function journal.resolve_connection(bytea, text) to journal_web;
