-- Collection belongs to the stored note. The worker codec neither reads
-- nor writes these fields. Keep the original numbers for browser cursors.
alter table journal.dev_notes
  add column report_id text,
  add column report_has_image boolean,
  add column collected_at timestamptz;

-- Hosted uploads commit before the note. Freeze availability at that
-- point, including for missing legacy files. A later upload of identical
-- bytes for a different note must not change an outstanding report.
create function journal.report_image() returns trigger
language plpgsql set search_path = pg_catalog, pg_temp as $$
begin
  if new.attachment_id is not null then
    new.report_has_image := exists(select from journal.images
      where learner_id=new.learner_id and kind='developer' and id=new.attachment_id);
  end if;
  return new;
end $$;
create trigger report_image before insert or update of report_id on journal.dev_notes
  for each row execute function journal.report_image();

-- Forced RLS applies to the owner too. Derive old IDs from immutable
-- fields so migrating the same old backup gives the same result. Use a
-- separate random namespace for every future insert, even after restore.
do $$
declare owner_id uuid;
begin
  for owner_id in select learner_id from control.learners loop
    perform set_config('journal.learner_id', owner_id::text, true);
    update journal.dev_notes set report_id = encode(sha256(convert_to(
      json_build_array(learner_id,id,created_at,client_id,text,context)::text, 'UTF8')), 'hex')
      where learner_id=owner_id;
  end loop;
end $$;
alter table journal.dev_notes
  alter column report_id set not null,
  alter column report_id set default gen_random_uuid()::text,
  add unique (learner_id, report_id);

grant select (learner_id,id,report_id,created_at,text,context,attachment_id,report_has_image,collected_at)
  on journal.dev_notes to journal_web;
create function journal.confirm_reports(ids text[]) returns void
language sql security definer set search_path = pg_catalog, pg_temp as $$
  update journal.dev_notes set collected_at=now()
  where learner_id=current_setting('journal.learner_id')::uuid and collected_at is null
    and report_id=any(ids)
$$;
grant execute on function journal.confirm_reports(text[]) to journal_web;

-- Keep an expired note for one more sweep if its screenshot has just
-- been uploaded again. Only consider files of notes we actually removed.
alter table journal.images add column uploaded_at timestamptz;
create function journal.expire_reports() returns void
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare owner_id uuid; screenshots text[];
  previous text := current_setting('journal.learner_id', true);
begin
  for owner_id in select learner_id from control.learners order by learner_id loop
    perform set_config('journal.learner_id', owner_id::text, true);
    if not exists(select from journal.dev_notes where collected_at <= now() - interval '30 days') then
      continue;
    end if;
    -- Same lock as journal.authorize. Serialize with uploads, saves and
    -- confirmations without touching worker claims or scheduling work.
    perform from control.learners where learner_id=owner_id for update;
    with expired as (
      delete from journal.dev_notes n where n.learner_id=owner_id
        and collected_at <= now() - interval '30 days'
        and not exists(select from journal.images i where i.learner_id=owner_id
          and i.kind='developer' and i.id=n.attachment_id and i.uploaded_at > now() - interval '1 day')
      returning attachment_id
    ) select array_agg(attachment_id) into screenshots from expired;
    delete from journal.images i where i.learner_id=owner_id and i.kind='developer'
      and i.id=any(screenshots) and not exists(select from journal.dev_notes n
        where n.learner_id=owner_id and n.attachment_id=i.id);
  end loop;
  perform set_config('journal.learner_id', previous, true);
end $$;
grant execute on function journal.expire_reports() to journal_web;
