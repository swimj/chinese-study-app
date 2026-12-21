-- A dedicated administrator-created login. No DML, sequence advancement,
-- function grants or membership in any application or predefined role.
grant usage on schema control, journal to journal_dump;
grant select on all tables in schema control, journal to journal_dump;
grant select on all sequences in schema control, journal to journal_dump;
