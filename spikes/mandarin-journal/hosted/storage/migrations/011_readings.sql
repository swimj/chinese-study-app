-- Each document is a snapshot, including the built-ins. No runtime role
-- can revise its text or reorder the anchors under a citation.
create table journal.readings (
  learner_id uuid references journal.settings,
  document_id uuid,
  position integer not null check (position >= 0),
  title text not null,
  kind text not null,
  source_url text,
  import_method text not null check (import_method in ('builtin','url','extension','paste','pdf')),
  builtin_version text,
  primary key (learner_id, document_id),
  unique (learner_id, position),
  check ((import_method = 'builtin') = (builtin_version is not null)),
  check ((import_method in ('url','extension','paste')) = (source_url is not null))
);
create table journal.reading_paragraphs (
  learner_id uuid,
  document_id uuid,
  paragraph_id uuid,
  position integer not null check (position >= 0),
  body text not null,
  heading boolean not null,
  through_chars integer not null check (through_chars >= 0),
  primary key (learner_id, document_id, paragraph_id),
  unique (learner_id, document_id, position),
  foreign key (learner_id, document_id) references journal.readings
);
create table journal.reading_progress (
  learner_id uuid,
  document_id uuid,
  bookmark uuid,
  visited_at timestamptz,
  visit_order integer,
  sitting_known boolean not null,
  sitting_start uuid,
  finished boolean not null,
  revision integer not null default 0 check (revision >= 0),
  primary key (learner_id, document_id),
  unique (learner_id, visit_order),
  foreign key (learner_id, document_id) references journal.readings,
  foreign key (learner_id, document_id, bookmark) references journal.reading_paragraphs,
  foreign key (learner_id, document_id, sitting_start) references journal.reading_paragraphs,
  check (sitting_known or sitting_start is null),
  check ((visit_order is not null) = (visited_at is not null or bookmark is not null))
);

-- Explicit historical receipts only. A repeated import may reopen the same snapshot.
alter table journal.actions drop constraint actions_kind_check,
  add check (kind in ('capture','externalLearningMoment','deletePiece','wordIntake','externalReview',
    'quickStart','quickSend','tutorAsk','importReading'));
create table journal.reading_imports (
  learner_id uuid,
  action_id uuid,
  document_id uuid not null,
  primary key (learner_id, action_id),
  foreign key (learner_id, action_id) references journal.receipts(learner_id, action_id),
  foreign key (learner_id, document_id) references journal.readings
);

alter table journal.threads add foreign key (learner_id, reading_id) references journal.readings;
alter table journal.pieces
  add column reading_id uuid generated always as ((saved #>> '{reference,documentId}')::uuid) stored,
  add column paragraph_id uuid generated always as ((saved #>> '{reference,paragraphId}')::uuid) stored,
  add foreign key (learner_id, reading_id) references journal.readings deferrable initially deferred,
  add foreign key (learner_id, reading_id, paragraph_id) references journal.reading_paragraphs deferrable initially deferred;
create index reading_pieces on journal.pieces(learner_id, reading_id, paragraph_id);
create index reading_threads on journal.threads(learner_id, reading_id);

do $$
declare relation regclass;
begin
  foreach relation in array array['journal.turns'::regclass, 'journal.tutor_messages'::regclass]
  loop
    execute format($links$
      alter table %s
        add column reading_id uuid,
        add column paragraph_id uuid,
        add foreign key (learner_id, reading_id) references journal.readings,
        add foreign key (learner_id, reading_id, paragraph_id) references journal.reading_paragraphs,
        add check (reading_id is not distinct from (content #>> '{reference,documentId}')::uuid),
        add check (paragraph_id is not distinct from (content #>> '{reference,paragraphId}')::uuid)
    $links$, relation);
  end loop;

  foreach relation in array array['journal.readings'::regclass, 'journal.reading_paragraphs'::regclass,
    'journal.reading_progress'::regclass, 'journal.reading_imports'::regclass]
  loop
    execute format('alter table %s enable row level security', relation);
    execute format('alter table %s force row level security', relation);
    execute format($policy$
      create policy bound_learner on %s
      using (learner_id = nullif(current_setting('journal.learner_id', true), '')::uuid)
      with check (learner_id = nullif(current_setting('journal.learner_id', true), '')::uuid)
    $policy$, relation);
    execute format($policy$
      create policy recovered_access on %s as restrictive to journal_web, journal_worker
        using ((select journal.reviewed())) with check ((select journal.reviewed()))
    $policy$, relation);
    execute format($policy$
      create policy maintenance on %s as restrictive to journal_importer
        using (true) with check ((select journal.lock_import() is not null))
    $policy$, relation);
    execute format('grant select, insert on %s to journal_importer', relation);
  end loop;
end $$;
grant select on journal.readings, journal.reading_paragraphs, journal.reading_progress to journal_web;
grant update (bookmark, visited_at, visit_order, sitting_known, sitting_start, finished, revision)
  on journal.reading_progress to journal_web;
grant select (learner_id, document_id, title) on journal.readings to journal_worker;
grant select (learner_id, document_id, paragraph_id, position, body, heading) on journal.reading_paragraphs to journal_worker;
grant select (learner_id, document_id, visited_at, visit_order, bookmark) on journal.reading_progress to journal_worker;
grant select (reading_id) on journal.threads to journal_worker;
grant select on journal.readings, journal.reading_paragraphs, journal.reading_progress, journal.reading_imports
  to journal_dump;
