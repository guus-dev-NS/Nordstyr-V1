-- Elke tabel in schema app en in moduleschema's: RLS aan + FORCE, tenant_id NOT NULL (behalve platform- en catalogustabellen),
-- en geen rechten voor de Data API-rollen anon/authenticated.
begin;
create extension if not exists pgtap with schema extensions;
set search_path = extensions, public;
select plan(8);

select is(
  array(select c.relname::text from pg_class c join pg_namespace n on n.oid = c.relnamespace
        where n.nspname in ('app', 'gov_library', 'ref_data') and c.relkind = 'r' and not (c.relrowsecurity and c.relforcerowsecurity)
        order by 1),
  '{}'::text[], 'alle tabellen hebben RLS aan en FORCE');

select is(
  array(select c.relname::text from pg_class c join pg_namespace n on n.oid = c.relnamespace
        where n.nspname in ('app', 'gov_library', 'ref_data') and c.relkind = 'r' and c.relname not in ('tenants', 'permissions', 'modules', 'identity_kinds', 'platform_admins')
          and not exists (select 1 from pg_attribute a where a.attrelid = c.oid and a.attname = 'tenant_id'
                          and a.attnotnull and not a.attisdropped)
        order by 1),
  '{}'::text[], 'alle tenanttabellen hebben tenant_id not null');

select is(
  array(select distinct table_name::text from information_schema.role_table_grants
        where table_schema in ('app', 'gov_library', 'ref_data') and grantee in ('anon', 'authenticated', 'PUBLIC') order by 1),
  '{}'::text[], 'geen tabelrechten voor anon, authenticated of public');

select ok(
  (select not rolbypassrls and not rolsuper from pg_roles where rolname = 'nordstyr_user'),
  'nordstyr_user heeft geen BYPASSRLS');

select is(
  array(select p.proname::text from pg_proc p join pg_namespace n on n.oid = p.pronamespace
        where n.nspname in ('app', 'gov_library', 'ref_data') and not exists (select 1 from unnest(coalesce(p.proconfig, '{}')) c where c like 'search_path=%')
        order by 1),
  '{}'::text[], 'alle functies hebben een vaste search_path');

select is(
  array(select m.schema_name::text from app.modules m where m.schema_name is not null
        and to_regprocedure(format('%I.on_access_change(uuid)', m.schema_name)) is null order by 1),
  '{}'::text[], 'elke module met een schema levert on_access_change');

select is(
  array(select m.schema_name::text from app.modules m where m.schema_name is not null
        and (to_regprocedure(format('%I.link_visible(uuid[])', m.schema_name)) is null
             or to_regprocedure(format('%I.link_owns(uuid)', m.schema_name)) is null
             or to_regprocedure(format('%I.link_hidden()', m.schema_name)) is null) order by 1),
  '{}'::text[], 'elke module met een schema levert de verband-hooks (link_visible, link_owns, link_hidden)');

select is(
  array(select table_name::text from information_schema.role_table_grants
        where table_schema = 'app' and table_name in ('tenant_modules', 'platform_admins') and grantee = 'nordstyr_user'),
  '{}'::text[], 'klantgebruikers kunnen moduleschakelaars en platformbeheerders niet lezen');

select * from finish();
rollback;
