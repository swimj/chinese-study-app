-- A reply is caused by one immutable learner message. No synthetic capture
-- or encounter is needed. As in local chat, the action ID is the user turn ID.
alter table journal.actions drop constraint actions_kind_check,
  add check (kind in ('capture','externalLearningMoment','deletePiece','wordIntake','externalReview',
    'quickStart','quickSend','tutorAsk'));
alter policy runtime_capture on journal.actions
  with check (kind in ('capture','quickStart','quickSend','tutorAsk'));
alter table journal.receipts drop constraint receipts_fingerprint_format_check,
  add check (fingerprint_format in ('hosted-capture-v1','local-action-json-v1','hosted-chat-v1'));
grant insert (fingerprint_format) on journal.receipts to journal_web;
create policy runtime_format on journal.receipts as restrictive for insert to journal_web
  with check (fingerprint_format <> 'local-action-json-v1');

alter table journal.turns add column reply_to uuid,
  add unique (learner_id, reply_to),
  add foreign key (learner_id, thread_id, reply_to) references journal.turns(learner_id, thread_id, message_id);
alter table journal.tutor_messages add column piece_id uuid, add column reply_to uuid,
  add unique (learner_id, piece_id, message_id),
  add unique (learner_id, reply_to),
  add foreign key (learner_id, piece_id) references journal.pieces,
  add foreign key (learner_id, piece_id, reply_to) references journal.tutor_messages(learner_id, piece_id, message_id);
create index piece_messages on journal.tutor_messages(learner_id, piece_id, position);

alter table journal.jobs drop constraint jobs_check2, alter column encounter_id drop not null,
  add column quick_turn uuid,
  add column tutor_question uuid,
  add column retry_base integer not null default 0,
  add check (retry_base between 0 and attempts),
  add foreign key (learner_id, quick_turn) references journal.turns(learner_id, message_id),
  add foreign key (learner_id, tutor_question) references journal.tutor_messages(learner_id, message_id),
  add check (case when kind = 'reply' then
    encounter_id is null and version > 0 and num_nonnulls(quick_turn,tutor_question) = 1
      and coalesce(quick_turn,tutor_question) = action_id
    else encounter_id is not null and quick_turn is null and tutor_question is null and
      ((kind = 'interpret' and version = 1) or (kind = 'grow' and version > 0)) end);
create unique index one_reply_job on journal.jobs(learner_id, action_id) where kind = 'reply';
grant insert (quick_turn, tutor_question) on journal.jobs to journal_web;
grant select (generation) on journal.jobs to journal_web;

grant insert (learner_id, thread_id, position, title, quick_chat_at, hidden_from_bar),
  update (title, quick_chat_at) on journal.threads to journal_web;
grant select (source, quick_chat_at) on journal.threads to journal_worker;
create policy start_quick on journal.threads as restrictive for insert to journal_web
  with check (quick_chat_at is not null and not hidden_from_bar);
create policy bump_quick on journal.threads as restrictive for update to journal_web
  using (quick_chat_at is not null and not hidden_from_bar)
  with check (quick_chat_at is not null and not hidden_from_bar);

grant insert (learner_id, thread_id, position, message_id, role, body, content)
  on journal.turns to journal_web, journal_worker;
grant insert (learner_id, piece_id, position, message_id, role, body, content)
  on journal.tutor_messages to journal_web, journal_worker;
grant insert (reply_to) on journal.turns, journal.tutor_messages to journal_worker;
create policy send_turn on journal.turns as restrictive for insert to journal_web
  with check (role = 'user' and exists (select from journal.threads t where t.learner_id = turns.learner_id
    and t.thread_id = turns.thread_id and t.quick_chat_at is not null and not t.hidden_from_bar));
create policy ask_tutor on journal.tutor_messages as restrictive for insert to journal_web
  with check (role = 'user' and message_id is not null and exists (
    select from journal.pieces p where p.learner_id=tutor_messages.learner_id and p.piece_id=tutor_messages.piece_id
      and p.hidden_order is null and not p.group_hidden));
create policy answer_turn on journal.turns as restrictive for insert to journal_worker
  with check (role = 'assistant' and exists (
    select from journal.jobs j where j.learner_id=turns.learner_id and j.action_id=turns.reply_to
      and j.kind='reply' and j.quick_turn=turns.reply_to and j.status='done'));
create policy answer_tutor on journal.tutor_messages as restrictive for insert to journal_worker
  with check (role = 'assistant' and message_id is not null and piece_id is not null and exists (
    select from journal.jobs j where j.learner_id=tutor_messages.learner_id and j.action_id=tutor_messages.reply_to
      and j.kind='reply' and j.tutor_question=tutor_messages.reply_to and j.status='done'));

-- Restrict destructive and lease-related operations to these transitions.
create function journal.close_quick(target uuid, expected integer) returns boolean
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  owner_id uuid := nullif(current_setting('journal.learner_id', true), '')::uuid;
  replacement uuid;
begin
  if journal.authorize(expected) is not true then return false; end if;
  perform from journal.threads where learner_id=owner_id and thread_id=target
    and quick_chat_at is not null and not hidden_from_bar;
  if not found then return false; end if;
  if exists (select from journal.turns where learner_id=owner_id and thread_id=target) then
    update journal.threads set hidden_from_bar=true where learner_id=owner_id and thread_id=target;
  else
    select thread_id into replacement from journal.threads
      where learner_id=owner_id and thread_id<>target order by position limit 1;
    delete from journal.active_thread where learner_id=owner_id and thread_id=target and replacement is null;
    update journal.active_thread set thread_id=replacement where learner_id=owner_id and thread_id=target;
    delete from journal.threads where learner_id=owner_id and thread_id=target;
  end if;
  return true;
end $$;

-- Keep lifetime attempt numbers unique in trace across explicit retries.
create function journal.retry_reply(target uuid, expected integer) returns boolean
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
begin
  if journal.authorize(expected) is not true then return false; end if;
  update journal.jobs set status='queued', retry_base=attempts, available_at=clock_timestamp()
    where learner_id=nullif(current_setting('journal.learner_id', true), '')::uuid
      and job_id=target and kind='reply' and generation=expected and status='failed';
  return found;
end $$;
grant execute on function journal.close_quick(uuid,integer), journal.retry_reply(uuid,integer) to journal_web;
