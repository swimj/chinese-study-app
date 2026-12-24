-- Once, as the administrator of an empty dedicated database.
create role journal_owner nologin;
create role journal_migrator login noinherit;
grant journal_owner to journal_migrator;
create role journal_importer login;
create role journal_web login;
create role journal_worker login;
do $$
begin
  execute format('revoke create, temporary on database %I from public', current_database());
end $$;
revoke create on schema public from public;
create schema control authorization journal_owner;
create schema journal authorization journal_owner;
create schema dictionary authorization journal_owner;
set local role journal_owner;
alter default privileges revoke execute on functions from public;
create table control.migrations (
  version text primary key,
  applied_at timestamptz not null default now()
);
