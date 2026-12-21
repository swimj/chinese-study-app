-- All six relations are durable learner data. Positions follow the local
-- arrays, including hidden entries and Tutor messages with no recorded ID.
create table journal.threads (
  learner_id uuid references journal.settings,
  thread_id uuid,
  position integer not null,
  title text not null,
  source text,
  reading_id uuid,
  quick_chat_at timestamptz,
  hidden_from_bar boolean not null,
  primary key (learner_id, thread_id),
  unique (learner_id, position),
  foreign key (learner_id, reading_id) references journal.import_ids(learner_id, hosted_id),
  check (source is null or reading_id is null)
);
create table journal.active_thread (
  learner_id uuid primary key,
  thread_id uuid not null,
  foreign key (learner_id, thread_id) references journal.threads
);
create table journal.reflections (
  learner_id uuid,
  reflection_id uuid,
  thread_id uuid not null,
  position integer not null,
  overview text not null,
  end_position integer not null check (end_position >= 0),
  primary key (learner_id, reflection_id),
  unique (learner_id, position),
  unique (learner_id, thread_id, reflection_id),
  foreign key (learner_id, thread_id) references journal.threads
);

-- The display payload contains excerpts, labels, capture details and focus.
-- Keep the link targets independently addressable. Word results already
-- have an ordered path through intake_pieces.
create table journal.tutor_messages (
  learner_id uuid references journal.settings,
  position integer,
  message_id uuid,
  role text not null check (role in ('user','assistant')),
  body text not null,
  kind text check (kind = 'observation'),
  attachment_id uuid,
  intake_id uuid,
  request_id uuid,
  looking_into uuid,
  capture_origin_id uuid,
  capture_question_id uuid,
  reference_thread_id uuid,
  reflection_id uuid,
  deferred_id uuid,
  content jsonb not null,
  primary key (learner_id, position),
  unique (learner_id, message_id)
);
create table journal.turns (
  like journal.tutor_messages including constraints,
  thread_id uuid not null,
  primary key (learner_id, message_id),
  unique (learner_id, thread_id, message_id),
  unique (learner_id, thread_id, position),
  foreign key (learner_id, thread_id) references journal.threads
);

do $$
declare relation regclass;
begin
  foreach relation in array array['journal.tutor_messages'::regclass,'journal.turns'::regclass]
  loop
    execute format($links$
      alter table %s
        add foreign key (learner_id, attachment_id) references journal.attachments,
        add foreign key (learner_id, intake_id) references journal.word_intakes,
        add foreign key (learner_id, looking_into) references journal.word_intakes,
        add foreign key (learner_id, request_id) references journal.import_ids(learner_id, hosted_id),
        add foreign key (learner_id, capture_origin_id) references journal.tutor_messages(learner_id, message_id),
        add foreign key (learner_id, capture_question_id) references journal.tutor_messages(learner_id, message_id),
        add foreign key (learner_id, reference_thread_id) references journal.threads,
        add foreign key (learner_id, reflection_id) references journal.reflections,
        add foreign key (learner_id, reference_thread_id, reflection_id) references journal.reflections(learner_id, thread_id, reflection_id),
        add foreign key (learner_id, deferred_id) references journal.import_ids(learner_id, hosted_id),
        add check (reflection_id is null or deferred_id is null)
    $links$, relation);
  end loop;
end $$;

create table journal.takeaways (
  learner_id uuid,
  reflection_id uuid,
  position integer,
  thread_id uuid not null,
  turn_id uuid not null,
  annotation_id uuid not null,
  quote text not null,
  body text not null,
  primary key (learner_id, reflection_id, position),
  foreign key (learner_id, thread_id, reflection_id) references journal.reflections(learner_id, thread_id, reflection_id),
  foreign key (learner_id, thread_id, turn_id) references journal.turns(learner_id, thread_id, message_id),
  foreign key (learner_id, annotation_id) references journal.import_ids(learner_id, hosted_id)
);
create index quoted_turn on journal.takeaways(learner_id, turn_id);

-- Foundation loads before conversations. Enforce the existing embedded
-- piece links at publication, even when the optional thread is absent.
alter table journal.pieces
  add column reference_thread_id uuid generated always as ((saved #>> '{reference,threadId}')::uuid) stored,
  add column reflection_id uuid generated always as
    (case when saved #>> '{reference,kind}' = 'reflection' then (saved #>> '{reference,id}')::uuid end) stored,
  add foreign key (learner_id, reference_thread_id) references journal.threads deferrable initially deferred,
  add foreign key (learner_id, reflection_id) references journal.reflections deferrable initially deferred,
  add foreign key (learner_id, reference_thread_id, reflection_id)
    references journal.reflections(learner_id, thread_id, reflection_id) deferrable initially deferred;
create index thread_pieces on journal.pieces(learner_id, reference_thread_id);
create index reflection_pieces on journal.pieces(learner_id, reflection_id);

do $$
declare relation regclass;
begin
  foreach relation in array array['journal.threads'::regclass,'journal.active_thread'::regclass,
    'journal.reflections'::regclass,'journal.takeaways'::regclass,
    'journal.tutor_messages'::regclass,'journal.turns'::regclass]
  loop
    execute format('alter table %s enable row level security', relation);
    execute format('alter table %s force row level security', relation);
    execute format($policy$
      create policy bound_learner on %s
      using (learner_id = nullif(current_setting('journal.learner_id', true), '')::uuid)
      with check (learner_id = nullif(current_setting('journal.learner_id', true), '')::uuid)
    $policy$, relation);
    execute format($policy$
      create policy maintenance on %s as restrictive to journal_importer
        using (true) with check ((select journal.lock_import() is not null))
    $policy$, relation);
    execute format('grant select, insert on %s to journal_importer', relation);
  end loop;
end $$;

grant select on journal.threads to journal_web;
grant select (learner_id, thread_id, title, position) on journal.threads to journal_worker;
grant select on journal.active_thread, journal.tutor_messages, journal.turns
  to journal_web, journal_worker;
grant select (learner_id, reflection_id, thread_id, overview, end_position) on journal.reflections to journal_web;
grant select (learner_id, reflection_id, position, turn_id, annotation_id, quote, body) on journal.takeaways to journal_web;
grant select (learner_id, group_id, disposition) on journal.board_groups to journal_web;
grant select (learner_id, intake_id, request_id) on journal.word_intakes to journal_web;
grant select (learner_id, intake_id, piece_id, position) on journal.intake_pieces to journal_web;
