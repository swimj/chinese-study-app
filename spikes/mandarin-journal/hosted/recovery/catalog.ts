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
  columns: 'a63db0cb202a3bfd085e960975b7ada6a09f21be47da262ebfa2f8869c15c8d0',
  constraints: '5ec4d738d15ad33a5a99b4149dd6d4a5da34bc7ffa6229bb5ac79e3390dbd07e',
  functions: '790afbb205b8bd586e615d9853012e659fda8e368e87372c0ffbbd54dd486695',
  indexes: 'c1d91ceeb849dcab234ff9224a13f9b449ba526a970d2585578e03e740afec8c',
  policies: '225b1067e45979e5d6fb6e020cadcf2d36a57ec6b4d30f3b3d372d170a662375',
  relations: '704cea796fba673ffbc45d7fca9b272fa580bedebbe341652c1c59eef2d3115d',
  schemas: '3bc1d35d79ffb70bb2d0c99315d8c942b561a65f89bd0f8d897f01bbc20b91f4',
  triggers: '46e5ab1ca6477ebad5dd3aff3983cff2babf38d48408a02f406d2e5f742cee10',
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
