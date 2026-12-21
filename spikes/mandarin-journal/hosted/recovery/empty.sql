do $$
begin
  if current_user <> 'postgres' or current_database() <> 'journal'
    or inet_server_addr() is not null
    or exists (select from pg_database where datname not in ('postgres','template0','template1','journal'))
    or current_setting('server_version_num')::int not between 170000 and 179999
    or exists (select from pg_namespace where nspname !~ '^pg_' and nspname not in ('public','information_schema'))
    or exists (select from pg_class where relnamespace = 'public'::regnamespace)
    or exists (select from pg_proc where pronamespace = 'public'::regnamespace)
    or exists (select from pg_type where typnamespace = 'public'::regnamespace)
    or exists (select from pg_roles where rolname like 'journal_%')
  then raise exception 'Expected a fresh Journal database and cluster';
  end if;
end $$;
