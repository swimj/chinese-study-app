-- A saved piece may predate the capture ledger or be a derived item.
-- Preserve its display fields, position and visibility independently.
alter table journal.pieces
  alter column original_id drop not null,
  add column saved jsonb,
  add column saved_order integer,
  add column saved_at timestamptz,
  add column saved_attachment uuid,
  add column hidden_order integer,
  add column hidden_by uuid,
  add unique (learner_id, saved_order),
  add unique (learner_id, hidden_order),
  add foreign key (learner_id, saved_attachment) references journal.attachments,
  add foreign key (learner_id, hidden_by) references journal.actions,
  add check (original_id is not null or saved is not null);
alter table journal.originals add column capture jsonb;
alter table journal.encounters alter column occurred_at drop not null;
alter table journal.actions alter column recorded_at drop not null,
  drop constraint actions_kind_check,
  add check (kind in ('capture','externalLearningMoment','deletePiece','wordIntake','externalReview'));
alter table journal.receipts add column fingerprint_format text not null default 'hosted-capture-v1'
  check (fingerprint_format in ('hosted-capture-v1','local-action-json-v1'));

-- Runtime inserts still require a hosted capture. No backdating, imported
-- metadata, visibility changes or local fingerprints through the web login.
revoke insert on journal.pieces, journal.originals, journal.encounters, journal.actions, journal.receipts from journal_web;
grant insert (learner_id,piece_id,original_id) on journal.pieces to journal_web;
grant insert (learner_id,original_id,note,attachment_id) on journal.originals to journal_web;
grant insert (learner_id,encounter_id,piece_id) on journal.encounters to journal_web;
grant insert (learner_id,action_id,kind,recorded_order) on journal.actions to journal_web;
grant insert (learner_id,request_id,action_id,fingerprint) on journal.receipts to journal_web;
create policy runtime_capture on journal.actions as restrictive for insert to journal_web
  with check (kind = 'capture');

create table journal.imports (
  learner_id uuid primary key references journal.settings,
  manifest_digest text not null,
  converter text not null,
  migrations text[] not null,
  language_release jsonb not null,
  report jsonb not null
);
create table journal.import_ids (
  learner_id uuid references journal.settings,
  kind text,
  source_id text,
  hosted_id uuid not null,
  primary key (learner_id, kind, source_id),
  unique (learner_id, hosted_id)
);
do $$
declare relation regclass;
begin
  foreach relation in array array['journal.imports'::regclass,'journal.import_ids'::regclass]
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
  return journal.schema_versions();
end $$;

grant usage on schema journal to journal_importer;
grant execute on function journal.lock_import() to journal_importer;
grant select on journal.settings, journal.imports, journal.import_ids, journal.attachments, journal.originals,
  journal.pieces, journal.encounters, journal.actions, journal.action_encounters, journal.receipts to journal_importer;
grant select (learner_id) on journal.jobs, journal.interpretations, journal.trace,
  journal.lookups, journal.wrong_flags, journal.growth to journal_importer;
grant update (time_zone) on journal.settings to journal_importer;
grant insert on journal.imports, journal.import_ids, journal.attachments, journal.originals,
  journal.pieces, journal.encounters, journal.actions, journal.action_encounters, journal.receipts to journal_importer;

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
