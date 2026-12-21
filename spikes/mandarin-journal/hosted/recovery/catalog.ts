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
  columns: 'fb71b35eeae2f8701b3ec8e2cd27bc42504c4f69f06180ed2fe07da247ba1dc4',
  constraints: '20806564ebddeea068b7816f260a3e2153ff40b527f87c0f03cde25999853b28',
  functions: 'a3f86d493412a8b9c7983253af95b4c9a81488f9c164c5f9dc6274af6e28e677',
  indexes: 'ba5b4b7de62a60d35e784c7c82b35bee48200acf87102cb3ace8c28c549bf2cf',
  policies: '1664af46b1bb3e7cd07aadcc056f75ea499cd6355ad5f119f36b7dd1d097d417',
  relations: '06cf228ef910c9921c2d75635eeeae9d3a8e757a9a20af5d29ce37ba1d22f0b0',
  schemas: '7b40e4b4e94a8bd2b4cf82d3bc03a04c3cd97ef88d3d47e83ee992d73e2a34f0',
  triggers: '2cf23f6e920f888c923e23159718f4f25fd8952682f286cd2930ddc39ceac500',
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
    select count(*) = 5 and bool_and(
      rolcanlogin = (rolname <> 'journal_owner') and not (rolsuper or rolbypassrls or rolreplication
        or rolcreaterole or rolcreatedb or has_database_privilege(oid,current_database(),'CREATE,TEMP')
        or has_schema_privilege(oid,'public','CREATE'))
      and (not rolcanlogin or has_database_privilege(oid,current_database(),'CONNECT'))
      and (rolname <> 'journal_migrator' or not rolinherit)
      and (rolname in ('journal_owner','journal_migrator') or
        (has_schema_privilege(oid,'journal','USAGE') and not has_schema_privilege(oid,'control','USAGE')))
    ) as safe,
    (select count(*) = 1 and bool_and(member = 'journal_migrator'::regrole
      and roleid = 'journal_owner'::regrole and not inherit_option and set_option and not admin_option)
      from pg_auth_members where member in (select oid from pg_roles where rolname like 'journal_%')
        or roleid in (select oid from pg_roles where rolname like 'journal_%')) as membership
    from pg_roles where rolname in ('journal_migrator','journal_owner','journal_web','journal_worker','journal_importer')`);
  if (!roles.safe || !roles.membership) throw new RecoveryError('Unsafe Journal roles or permissions');
}
