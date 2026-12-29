-- A disabled binding (including a reserved import) still owns the identity.
-- Never return a disabled learner's id or generation to the sign-in path.
create function journal.has_identity(i text, s text) returns boolean
language sql security definer set search_path = pg_catalog, pg_temp as $$
  select exists(select from control.learners where issuer=i and subject=s)
$$;

-- Web verifies the invitation. The database chooses the id and role. The
-- unique identity is the arbiter across tabs, processes and offline setup.
create function journal.open_learner(i text, s text, zone text) returns boolean
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare target uuid := gen_random_uuid(); previous text := current_setting('journal.learner_id', true);
begin
  if i is null or i !~ '^https://[^/[:space:]]+$' or s is null or s !~ '^user_[a-zA-Z0-9]+$'
    then raise exception 'Expected a Clerk identity'; end if;
  insert into control.learners(learner_id,issuer,subject,enabled) values (target,i,s,true)
    on conflict on constraint unique_identity do nothing;
  if not found then return false; end if;
  perform set_config('journal.learner_id', target::text, true);
  insert into journal.settings(learner_id,time_zone,operator,synthetic)
    values (target,case when exists(select from pg_timezone_names where name=zone) then zone else 'UTC' end,false,false);
  perform set_config('journal.learner_id', previous, true);
  return true;
end $$;

-- Internal helpers run as the owner inside the two operator functions.
-- The caller has already locked the operator via journal.authorize.
create function control.operator_issuer() returns text
language sql set search_path = pg_catalog, pg_temp as $$
  select l.issuer from control.learners l join journal.settings s using (learner_id)
    where l.learner_id=nullif(current_setting('journal.learner_id',true),'')::uuid and l.enabled and s.operator
$$;

create function control.access_kind(target uuid, active boolean, epoch integer) returns text
language plpgsql set search_path = pg_catalog, pg_temp as $$
declare previous text := current_setting('journal.learner_id', true); kind text;
begin
  perform set_config('journal.learner_id', target::text, true);
  select case when operator then 'operator' when synthetic then 'synthetic'
    -- A terminal binding created disabled has never been activated.
    when not active and epoch=1 then 'reserved' else 'learner' end
    into strict kind from journal.settings where learner_id=target;
  perform set_config('journal.learner_id', previous, true);
  return kind;
end $$;

-- Only report access for identities supplied by Clerk in the operator's
-- instance. No journal ids, contents, activity or scheduling information.
create function journal.learner_access(subjects text[])
returns table(subject text, enabled boolean, generation integer, kind text)
language sql security definer set search_path = pg_catalog, pg_temp as $$
  select l.subject,l.enabled,l.generation,control.access_kind(l.learner_id,l.enabled,l.generation)
    from control.learners l where l.issuer=control.operator_issuer() and l.subject=any(subjects)
$$;

create function journal.set_learner_access(s text, expected integer, active boolean) returns boolean
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
begin
  update control.learners l set enabled=active, generation=generation+1
    where l.issuer=control.operator_issuer() and l.subject=s
      and l.generation=expected and l.enabled<>active
      and control.access_kind(l.learner_id,l.enabled,l.generation)='learner';
  return found;
end $$;

-- Wake connected pages and workers on changes from either the page or CLI.
create function control.access_changed() returns trigger
language plpgsql set search_path = pg_catalog, pg_temp as $$
begin
  perform pg_notify('journal_access', new.learner_id::text);
  return new;
end $$;
create trigger access_changed after update of generation on control.learners
  for each row when (old.generation <> new.generation) execute function control.access_changed();

grant execute on function journal.has_identity(text,text), journal.open_learner(text,text,text),
  journal.learner_access(text[]), journal.set_learner_access(text,integer,boolean) to journal_web;
