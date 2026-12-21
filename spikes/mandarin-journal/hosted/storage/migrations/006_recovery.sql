-- Offline deployment history. The digest identifies the complete external record.
create table control.activations (
  sequence bigint generated always as identity primary key,
  deployment uuid not null unique,
  manifest_sha256 text not null check (manifest_sha256 ~ '^[0-9a-f]{64}$'),
  recorded_at timestamptz not null default clock_timestamp()
);

create table control.worker_health (
  singleton boolean primary key check (singleton),
  polled_at timestamptz not null
);
create function journal.worker_polled() returns void
language sql security definer set search_path = pg_catalog, pg_temp as $$
  insert into control.worker_health values (true, clock_timestamp())
  on conflict (singleton) do update set polled_at = excluded.polled_at
$$;
grant execute on function journal.worker_polled() to journal_worker;
