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
  columns: '7bf98909ed8c7dac1dfd476a900b905085c734bd165c8fa40e48991be4296e81',
  constraints: 'e5f9f6d884c463bf16f843898e9c83f63f33106aabff14cf9a97f6e1a011bce6',
  functions: 'dd4d8887e331c6f41e935332cc26724984a56e6763b3dd4e66d38b3f7b7d08fc',
  indexes: '5a8d0681d9f4506fc278491d9eec0706b0d3ff60dff41990b8319d797d704fbf',
  policies: '9d389a27ad86d53d78d7c96c13ec2f3ded3da864f6c226aa77c630054234872d',
  relations: '6dd0ac336339dacc912429b70ba3072f9cf56da4e8cc8eebb43dd09719dd3ddf',
  schemas: '3bc1d35d79ffb70bb2d0c99315d8c942b561a65f89bd0f8d897f01bbc20b91f4',
  triggers: '9b99763494552f4d177ff938707a25fcc2488289f99279693b0e2258b2bcbe90',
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
