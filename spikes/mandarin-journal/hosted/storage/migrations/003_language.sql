-- Public, immutable language reference data. These tables never hold learned
-- definitions, learner identifiers, lookup decisions or activity.
create table dictionary.senses (
  release_digest text,
  sense_id text collate "C",
  sense_rev integer not null check (sense_rev > 0),
  word_id text not null,
  word_rev integer not null check (word_rev > 0),
  pinyin text not null,
  label text not null,
  notes text[] not null,
  primary key (release_digest, sense_id)
);
create table dictionary.forms (
  release_digest text,
  form text collate "C",
  -- Preserve the published menu order, including empty segmentation menus.
  sense_ids text[] not null,
  primary key (release_digest, form)
);
grant usage on schema dictionary to journal_worker;
grant select on dictionary.forms, dictionary.senses to journal_worker;
