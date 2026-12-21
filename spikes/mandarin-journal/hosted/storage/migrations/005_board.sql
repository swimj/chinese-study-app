-- Snapshot the source visibility without turning placement into provenance.
alter table journal.pieces add column group_hidden boolean not null default false;
alter table journal.settings add column pictures text check (pictures in ('off','quiet','normal'));
grant update (pictures) on journal.settings to journal_importer;

-- Group and non-saved piece targets may belong to a later import area.
-- The learner's ID map already reserves their identities.
create table journal.board_groups (
  learner_id uuid,
  group_id uuid,
  kind text not null check (kind in ('chat','read')),
  disposition text not null check (disposition in ('archived','deleted')),
  position integer not null,
  primary key (learner_id, group_id),
  unique (learner_id, disposition, position),
  foreign key (learner_id, group_id) references journal.import_ids(learner_id, hosted_id)
);
-- Shares the source order with pieces.hidden_order.
create table journal.hidden_items (
  learner_id uuid,
  target_id uuid,
  kind text not null check (kind in ('annotation','line','observation','media')),
  position integer not null,
  action_id uuid,
  primary key (learner_id, target_id),
  unique (learner_id, position),
  foreign key (learner_id, target_id) references journal.import_ids(learner_id, hosted_id),
  foreign key (learner_id, action_id) references journal.import_ids(learner_id, hosted_id)
);

-- Store the original request and ordered exchanges independently of their
-- saved results. A request can still be waiting for its first reply.
create table journal.word_intakes (
  learner_id uuid references journal.settings,
  intake_id uuid,
  position integer not null,
  initial_action_id uuid,
  request_id uuid not null,
  first_clarification_id uuid,
  external_note_id uuid,
  status text not null check (status in ('pending','ready','clarify','failed')),
  content jsonb not null,
  primary key (learner_id, intake_id),
  unique (learner_id, position),
  foreign key (learner_id, initial_action_id) references journal.actions,
  foreign key (learner_id, request_id) references journal.import_ids(learner_id, hosted_id),
  foreign key (learner_id, first_clarification_id) references journal.import_ids(learner_id, hosted_id),
  foreign key (learner_id, external_note_id) references journal.pieces
);
create table journal.intake_pieces (
  learner_id uuid,
  intake_id uuid,
  position integer,
  piece_id uuid not null,
  primary key (learner_id, intake_id, position),
  foreign key (learner_id, intake_id) references journal.word_intakes,
  foreign key (learner_id, piece_id) references journal.pieces
);
create index piece_intakes on journal.intake_pieces(learner_id, piece_id);

create table journal.media (
  learner_id uuid,
  media_id uuid,
  position integer not null,
  anchor_kind text not null check (anchor_kind in ('word','annotation','reading')),
  anchor_id uuid not null,
  caption text not null,
  page_url text not null,
  credit jsonb,
  license jsonb,
  reactions jsonb not null,
  content jsonb not null,
  primary key (learner_id, media_id),
  unique (learner_id, position),
  foreign key (learner_id, anchor_id) references journal.import_ids(learner_id, hosted_id)
);
create index anchored_media on journal.media(learner_id, anchor_id, position);
create table journal.media_decisions (
  learner_id uuid,
  position integer,
  anchor_kind text not null check (anchor_kind in ('word','annotation','reading')),
  anchor_id uuid not null,
  media_id uuid,
  content jsonb not null,
  primary key (learner_id, position),
  foreign key (learner_id, anchor_id) references journal.import_ids(learner_id, hosted_id),
  foreign key (learner_id, media_id) references journal.media
);
-- Historical work only. Neither this nor word_intakes feeds the runtime queue.
create table journal.media_work (
  learner_id uuid,
  work_id uuid,
  position integer not null,
  anchor_kind text not null check (anchor_kind in ('word','annotation','reading')),
  anchor_id uuid not null,
  status text not null check (status in ('pending','done','failed','skipped')),
  content jsonb not null,
  primary key (learner_id, work_id),
  unique (learner_id, position),
  foreign key (learner_id, anchor_id) references journal.import_ids(learner_id, hosted_id)
);

do $$
declare relation regclass;
begin
  foreach relation in array array['journal.board_groups'::regclass,'journal.hidden_items'::regclass,
    'journal.word_intakes'::regclass,'journal.intake_pieces'::regclass,'journal.media'::regclass,
    'journal.media_decisions'::regclass,'journal.media_work'::regclass]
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

grant select (learner_id, target_id) on journal.hidden_items to journal_web;
grant select (learner_id, media_id, position, anchor_kind, anchor_id, caption, page_url, credit, license)
  on journal.media to journal_web;
