-- Reserve once per claim before leaving the database. A lost response or
-- process leaves an unknown charge, even across explicit learner retries.
create table journal.reply_usage (
  learner_id uuid,
  job_id uuid,
  attempt integer check (attempt > 0),
  model text not null,
  started_at timestamptz not null default clock_timestamp(),
  outcome text not null default 'unknown'
    check (outcome in ('unknown','success','transient','timeout','refused','rejected','invalid')),
  duration_ms integer check (duration_ms >= 0),
  input_tokens bigint check (input_tokens >= 0),
  output_tokens bigint check (output_tokens >= 0),
  estimated_usd numeric check (estimated_usd >= 0),
  primary key (learner_id,job_id,attempt),
  foreign key (learner_id,job_id) references journal.jobs,
  check ((outcome='unknown') = (duration_ms is null))
);
alter table journal.reply_usage enable row level security;
alter table journal.reply_usage force row level security;
create policy bound_learner on journal.reply_usage
  using (learner_id = nullif(current_setting('journal.learner_id',true),'')::uuid);
create policy recovered_access on journal.reply_usage as restrictive to journal_worker
  using ((select journal.reviewed()));
create policy aggregate_usage on journal.reply_usage for select to journal_owner using (true);
grant select (learner_id) on journal.reply_usage to journal_importer;
grant insert (learner_id,job_id,attempt,model) on journal.reply_usage to journal_worker;

-- A disabled learner's response must be discarded. Allow only the cost of
-- an already reserved call to be recorded, without reopening learner access.
create function journal.record_reply_usage(job uuid, number integer, result text, ms integer,
  inputs bigint, outputs bigint, usd numeric) returns boolean
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
begin
  if journal.is_open() is not true then return false; end if;
  update journal.reply_usage u set outcome=result, duration_ms=ms, input_tokens=inputs,
    output_tokens=outputs, estimated_usd=usd
  where u.learner_id=nullif(current_setting('journal.learner_id',true),'')::uuid
    and u.job_id=job and u.attempt=number and u.outcome='unknown'
    and exists (select from control.learners l where l.learner_id=u.learner_id and l.reviewed);
  return found;
end $$;
grant execute on function journal.record_reply_usage(uuid,integer,text,integer,bigint,bigint,numeric) to journal_worker;
grant select on journal.reply_usage to journal_dump;
