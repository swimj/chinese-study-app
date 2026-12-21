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
  columns: 'bbaaec3b453946b3d988c2f5a50e47a0f4ec06ada671e09abe5ca74458866bca',
  constraints: '4962a18936be95824e3719be811ca94c525ffc3a075ef73873c1e3f735c941b6',
  functions: '790afbb205b8bd586e615d9853012e659fda8e368e87372c0ffbbd54dd486695',
  indexes: 'ed03e0041ae810b2298b4e9ebc9e88216b514b184b35793c45cc1cea4d05a5cf',
  policies: '13005531430b9d42c01bacb9c3d8e68ae2e6c2bb37227a42e790f53a56e06129',
  relations: '37ad4528fcfcf79afa0caa55f3ff871405b82be70612d972015d15429d646fa2',
  schemas: '3bc1d35d79ffb70bb2d0c99315d8c942b561a65f89bd0f8d897f01bbc20b91f4',
  triggers: '16b6849406e7a4461398310c3b35dcf0bc8bb9e05b692b1b0bbf798fb4d663f7',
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
