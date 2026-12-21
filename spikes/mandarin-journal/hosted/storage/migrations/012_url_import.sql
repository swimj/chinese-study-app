-- The URL and optional confirmation token identify the request. A separate
-- digest covers the immutable hosted snapshot, including its new anchors.
alter table journal.readings add column snapshot_digest bytea
  check (snapshot_digest is null or (import_method='url' and octet_length(snapshot_digest)=32));
alter table journal.reading_imports add column preview_id uuid;
alter policy runtime_capture on journal.actions
  with check (kind in ('capture','quickStart','quickSend','tutorAsk','importReading'));
alter table journal.receipts drop constraint receipts_fingerprint_format_check,
  add check (fingerprint_format in ('hosted-capture-v1','local-action-json-v1','hosted-chat-v1','hosted-url-v1'));

grant insert (learner_id,document_id,position,title,kind,source_url,import_method,snapshot_digest)
  on journal.readings to journal_web;
create policy new_url on journal.readings as restrictive for insert to journal_web
  with check (snapshot_digest is not null);
grant insert on journal.reading_paragraphs to journal_web;
-- Initial progress seals the document, including against later appends.
create policy new_blocks on journal.reading_paragraphs as restrictive for insert to journal_web
  with check (exists (select from journal.readings d
      where d.learner_id=reading_paragraphs.learner_id and d.document_id=reading_paragraphs.document_id
        and d.snapshot_digest is not null)
    and not exists (select from journal.reading_progress p
      where p.learner_id=reading_paragraphs.learner_id and p.document_id=reading_paragraphs.document_id));
grant insert (learner_id,document_id,sitting_known,finished) on journal.reading_progress to journal_web;
grant select,insert on journal.reading_imports to journal_web;

create table journal.reading_previews (
  learner_id uuid references journal.settings,
  session_id text,
  generation integer not null,
  request_id uuid not null,
  preview_id uuid not null,
  source_url text not null,
  article jsonb not null,
  expires_at timestamptz not null default clock_timestamp() + interval '15 minutes',
  primary key (learner_id,session_id),
  unique (learner_id,request_id)
);
alter table journal.reading_previews enable row level security;
alter table journal.reading_previews force row level security;
create policy bound_learner on journal.reading_previews to journal_web,journal_importer
  using (learner_id = nullif(current_setting('journal.learner_id', true), '')::uuid);
create policy recovered_access on journal.reading_previews as restrictive to journal_web
  using ((select journal.reviewed())) with check ((select journal.reviewed()));
grant select,delete on journal.reading_previews to journal_web;
grant insert (learner_id,session_id,generation,request_id,preview_id,source_url,article)
  on journal.reading_previews to journal_web;
grant select (learner_id) on journal.reading_previews to journal_importer;

-- Collect even a signed-out or disabled learner's abandoned preview.
create policy expired on journal.reading_previews to journal_owner
  using (expires_at <= clock_timestamp());
create function journal.expire_reading_previews() returns void
language sql security definer set search_path = pg_catalog, pg_temp as $$
  delete from journal.reading_previews where (select journal.is_open()) and expires_at <= clock_timestamp()
$$;
grant execute on function journal.expire_reading_previews() to journal_web;

-- Short admission transaction only. No database connection travels with
-- the download. A crashed web process loses its slot automatically.
alter table control.learners add column reading_token uuid, add column reading_until timestamptz,
  add check ((reading_token is null) = (reading_until is null));
create function journal.reserve_reading(token uuid) returns boolean
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
begin
  if not journal.reviewed() then return false; end if;
  perform pg_advisory_xact_lock(114, 1);
  if (select count(*) from control.learners where reading_until > clock_timestamp()) >= 2 then
    return false;
  end if;
  update control.learners set reading_token=token, reading_until=clock_timestamp() + interval '30 seconds'
    where learner_id=current_setting('journal.learner_id')::uuid
      and (reading_until is null or reading_until <= clock_timestamp());
  return found;
end
$$;
create function journal.release_reading(token uuid) returns boolean
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
begin
  update control.learners set reading_token=null, reading_until=null
    where learner_id=current_setting('journal.learner_id')::uuid and reading_token=token
      and reading_until > clock_timestamp() and journal.is_open();
  return found;
end
$$;
grant execute on function journal.reserve_reading(uuid), journal.release_reading(uuid) to journal_web;
grant select on journal.reading_previews to journal_dump;
