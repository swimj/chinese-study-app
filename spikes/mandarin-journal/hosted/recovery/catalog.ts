import { readFileSync } from 'node:fs';
import type { PoolClient } from 'pg';
import { RecoveryError } from './archive.ts';

const sql = readFileSync(new URL('./catalog.sql', import.meta.url), 'utf8');

export async function schema(db: PoolClient) {
  await db.query('set local search_path = pg_catalog');
  const { rows } = await db.query<{ category: string; digest: string }>(sql);
  return Object.fromEntries(rows.map(row => [row.category, row.digest]));
}

// Regenerate only from a reviewed, freshly bootstrapped fixture.
const expected: Record<string, string> = {
  columns: 'b3b8a5b820cbe1b7efcfa3a6eeebf03ae2a19a2dd3d9c626c8145c92b26e3c2f',
  constraints: '83b618d4b059cebc6b6d6db737b4bd583d50e806897989cbfea8bc6f6a56c96b',
  functions: 'fa4a104c67879d7caab0d2d4cd4f42329a68de27462283f4f03001b6fd7950c9',
  indexes: '3241c8199218b7853ec488c5a03fbe60da605035143ded787c55b5d0fe45ab7b',
  policies: '2e0db35fd008bb526d074972be849dea3a10b59273b006066e9569ac6e94ca40',
  relations: '0f4cf771779f7dc70b1b19184a9eb3740185a8b156d8b4c93ae7c2694a9dc818',
  schemas: '3bc1d35d79ffb70bb2d0c99315d8c942b561a65f89bd0f8d897f01bbc20b91f4',
  triggers: 'befdbe87ef61d6c65d9f434be02ce3452ea6539fe8b2189bd29a1d2fef3810aa',
};

export async function checkCatalog(db: PoolClient) {
  const actual = await schema(db);
  for (const key of new Set([...Object.keys(expected), ...Object.keys(actual)])) {
    if (actual[key] !== expected[key]) throw new RecoveryError('Unexpected Journal schema or grants in ' + key);
  }
  const others = await db.query(`
    select from pg_class c join pg_namespace n on n.oid=c.relnamespace
    where relkind in ('r','v','m','p','f') and nspname not in ('journal','control','information_schema')
      and nspname !~ '^pg_' and not exists (
        select from pg_depend where classid='pg_class'::regclass and objid=c.oid and deptype='e')
    limit 1`);
  if (others.rowCount) throw new RecoveryError('Unexpected relation outside Journal schemas');
  const { rows: [roles] } = await db.query(`
    select count(*) = 6 and bool_and(
      rolcanlogin = (rolname <> 'journal_owner') and rolbypassrls = (rolname = 'journal_dump')
      and not (rolsuper or rolreplication
        or rolcreaterole or rolcreatedb or has_database_privilege(oid,current_database(),'CREATE,TEMP')
        or has_schema_privilege(oid,'public','CREATE'))
      and (not rolcanlogin or has_database_privilege(oid,current_database(),'CONNECT'))
      and (rolname not in ('journal_migrator','journal_dump') or not rolinherit)
      and (rolname in ('journal_owner','journal_migrator') or
        (has_schema_privilege(oid,'journal','USAGE') and
          has_schema_privilege(oid,'control','USAGE') = (rolname = 'journal_dump')))
    ) as safe,
    (select count(*) = 1 and bool_and(member = 'journal_migrator'::regrole
      and roleid = 'journal_owner'::regrole and not inherit_option and set_option and not admin_option)
      from pg_auth_members where member in (select oid from pg_roles where rolname like 'journal_%')
        or roleid in (select oid from pg_roles where rolname like 'journal_%')) as membership
    from pg_roles where rolname in ('journal_migrator','journal_owner','journal_web','journal_worker','journal_importer','journal_dump')`);
  if (!roles.safe || !roles.membership) throw new RecoveryError('Unsafe Journal roles or permissions');
}
