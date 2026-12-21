-- PostgreSQL 17, search_path = pg_catalog. Stable across system identifiers,
-- OID assignment and locale. ACLs include PUBLIC, column and function grants.
with relations as (
  select c.*, n.nspname::text || '.' || c.relname as name from pg_class c
  join pg_namespace n on n.oid = c.relnamespace
  where n.nspname in ('control','journal') and relkind in ('r','v','m','f','p','S')
), items(category, item) as (
  select 'relations', jsonb_build_array(name, relkind, relowner::regrole, relacl::text,
    relrowsecurity, relforcerowsecurity) from relations
  union all select 'schemas', jsonb_build_array(nspname, nspowner::regrole, nspacl::text)
    from pg_namespace where nspname in ('journal','control')
  union all select 'columns', jsonb_build_array(name, attname, attnum, format_type(atttypid, atttypmod),
    attacl::text, attnotnull, attgenerated, attidentity, pg_get_expr(adbin,adrelid))
    from relations join pg_attribute a on a.attrelid = relations.oid
    left join pg_attrdef on adrelid = attrelid and adnum = attnum
    where attnum > 0 and not attisdropped
  union all select 'policies', to_jsonb(p) from pg_policies p where schemaname in ('journal','control')
  union all select 'functions', jsonb_build_array(pg_get_functiondef(oid), proowner::regrole, proacl::text)
    from pg_proc where pronamespace in ('journal'::regnamespace,'control'::regnamespace)
  union all select 'constraints', jsonb_build_array(name, conname, convalidated, pg_get_constraintdef(k.oid))
    from relations join pg_constraint k on k.conrelid = relations.oid
  union all select 'triggers', jsonb_build_array(name, tgenabled, tgisinternal,
    case when not tgisinternal then pg_get_triggerdef(t.oid) end)
    from relations join pg_trigger t on t.tgrelid = relations.oid
  union all select 'indexes', jsonb_build_array(name, pg_get_indexdef(indexrelid), indisvalid, indisready)
    from relations join pg_index i on i.indrelid = relations.oid
)
select category, encode(sha256(convert_to(string_agg(item::text, E'\n' order by item::text collate "C"),'UTF8')), 'hex') as digest
from items group by category order by category
