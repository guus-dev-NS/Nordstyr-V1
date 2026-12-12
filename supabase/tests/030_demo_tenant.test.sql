-- Demotenant: is_demo onveranderlijk, reset wist alles van de demotenant en niets van een ander,
-- dubbele guard (alleen nordstyr_platform én platformbeheerder), platformlog.
begin;
create extension if not exists pgtap with schema extensions;
set search_path = extensions, public;
select plan(31);

-- Telling per tabel met tenant_id (app + moduleschema's), als jsonb {schema.tabel: aantal}.
create function pg_temp.counts(p_tenant uuid) returns jsonb language plpgsql as $$
declare r record; v bigint; res jsonb := '{}';
begin
  for r in select c.table_schema, c.table_name from information_schema.columns c
    join information_schema.tables tb on tb.table_schema = c.table_schema and tb.table_name = c.table_name
    where c.column_name = 'tenant_id' and tb.table_type = 'BASE TABLE'
      and (c.table_schema = 'app' or c.table_schema in (select schema_name from app.modules where schema_name is not null))
      and c.table_name <> 'platform_demo_events'   -- platformlog, groeit bewust
  loop
    execute format('select count(*) from %I.%I where tenant_id = $1', r.table_schema, r.table_name) into v using p_tenant;
    res := res || jsonb_build_object(r.table_schema || '.' || r.table_name, v);
  end loop;
  return res;
end $$;

-- Fixtures
select gen_random_uuid() as p \gset
select gen_random_uuid() as notadmin \gset
insert into app.platform_admins values (:'p', 'team@nordstyr.test');
select app.create_tenant('Acme', 'admin@acme.test', null, 'entra', 'tid-acme') as real \gset

-- 1. is_demo
select has_column('app', 'tenants', 'is_demo', 'tenants heeft is_demo');
select is((select is_demo from app.tenants where id = :'real'), false, 'gewone tenant is geen demo');
select throws_ok(format('update app.tenants set is_demo = true where id = %L', :'real'), '42501', null,
  'gewone tenant kan geen demotenant worden');
select throws_ok($$insert into app.tenants (name, is_demo) values ('Stiekem', true)$$, '42501', null,
  'demotenant alleen via platform_demo_create');

select app.platform_demo_create(:'p', 'Demo Installatie', 'demo@demo.invalid', 'Demo Beheer') as d \gset
select is((select is_demo from app.tenants where id = :'d'), true, 'platform_demo_create maakt een demotenant');
select throws_ok(format('update app.tenants set is_demo = false where id = %L', :'d'), '42501', null,
  'demotenant kan geen gewone tenant worden');
select throws_ok(format('select app.platform_demo_create(%L, %L, %L)', :'notadmin', 'Demo X', 'x@demo.invalid'),
  '42501', null, 'alleen een platformbeheerder maakt een demotenant');
select is((select count(*) from app.tenant_identity_providers where tenant_id = :'d'), 0::bigint, 'demotenant heeft geen IdP');
select is((select count(*) from gov_library.level_types where tenant_id = :'d'), 5::bigint, 'demotenant krijgt de ladder');
select is((select count(*) from app.platform_demo_events where tenant_id = :'d' and action = 'create' and actor_auth_id = :'p'),
  1::bigint, 'aanmaken staat in de platformlog');

-- Vullen: zelfde soort data in demo en echte tenant
select id as d_admin from app.users where tenant_id = :'d' \gset
select pg_temp.counts(:'d') - 'app.audit_log' as d_base \gset
update app.users set auth_user_id = gen_random_uuid() where id = :'d_admin' returning auth_user_id as d_auth \gset

create function pg_temp.fill(p_tenant uuid) returns void language plpgsql as $$
declare v_root uuid; v_l1 uuid; v_u uuid; v_dep uuid; v_kast uuid; v_proc uuid; v_k uuid;
begin
  select id into v_root from app.departments where tenant_id = p_tenant and parent_id is null;
  select id into v_l1 from app.org_levels where tenant_id = p_tenant and rank = 1;
  insert into app.departments (tenant_id, name, parent_id) values (p_tenant, 'Service', v_root) returning id into v_dep;
  insert into app.users (tenant_id, email) values (p_tenant, 'monteur@' || p_tenant || '.test') returning id into v_u;
  insert into app.user_roles (tenant_id, user_id, role_id, department_id, org_level_id)
    select p_tenant, v_u, id, v_dep, v_l1 from app.roles where tenant_id = p_tenant and name = 'Eigenaar';
  insert into app.roles (tenant_id, name) values (p_tenant, 'Planner');
  select id into v_k from gov_library.level_types where tenant_id = p_tenant and position = 2;
  insert into gov_library.nodes (tenant_id, level_type_id, title, owner_user_id, department_id)
    values (p_tenant, v_k, 'Service', v_u, v_dep) returning id into v_kast;
  insert into gov_library.nodes (tenant_id, parent_id, level_type_id, title, owner_user_id)
    select p_tenant, v_kast, id, 'Storing verhelpen', v_u from gov_library.level_types where tenant_id = p_tenant and position = 3
    returning id into v_proc;
  insert into gov_library.nodes (tenant_id, parent_id, level_type_id, title)
    select p_tenant, v_proc, id, 'Monteur inplannen' from gov_library.level_types where tenant_id = p_tenant and position = 4;
  insert into gov_library.node_versions (tenant_id, node_id, version, status, content, created_by)
    values (p_tenant, v_proc, 1, 'published', '{"tekst": "x"}', v_u), (p_tenant, v_proc, 2, 'proposed', '{"tekst": "y"}', v_u);
  insert into gov_library.grants (tenant_id, node_id, subject_type, subject_id, permission)
    values (p_tenant, v_kast, 'user', v_u, 'read');
  insert into ref_data.cabinets (tenant_id, name, owner_user_id) values (p_tenant, 'HR-beleid', v_u);
  update app.tenants set settings = '{"language": "en"}' where id = p_tenant;
end $$;
select pg_temp.fill(:'d');
select pg_temp.fill(:'real');
select pg_temp.counts(:'real') as real_before \gset
select ok((select count(*) from gov_library.nodes where tenant_id = :'d') = 3
  and (select count(*) from app.audit_log where tenant_id = :'d') > 0, 'demotenant is gevuld (incl. audit-log)');

-- 2. Guards van de reset
select throws_ok(format('select app.platform_demo_reset(%L, %L, %L)', :'p', :'real', 'Acme'), '42501', null,
  'reset weigert een gewone tenant, ook met de juiste naam');
select throws_ok(format('select app.platform_demo_reset(%L, %L, %L)', :'p', :'d', 'Demo installatie'), '42501', null,
  'reset weigert bij een verkeerde naam');
select throws_ok(format('select app.platform_demo_reset(%L, %L, %L)', :'notadmin', :'d', 'Demo Installatie'), '42501', null,
  'reset weigert een aanroeper die geen platformbeheerder is');
select throws_ok(format('select app.platform_demo_reset(%L, %L, %L)', null, :'d', 'Demo Installatie'), '42501', null,
  'reset weigert zonder aanroeper');
select throws_ok(format('select app.platform_demo_reset(%L, %L, %L)', :'p', gen_random_uuid(), 'Demo Installatie'), '42501', null,
  'reset weigert een onbekende tenant');

-- Klant (ook tenantbeheerder van de demotenant) kan de platformfuncties niet aanroepen
grant usage on schema extensions to nordstyr_user;
select app.set_context(:'d', :'d_admin');
set local role nordstyr_user;
select throws_ok(format('select app.platform_demo_reset(%L, %L, %L)', :'p', :'d', 'Demo Installatie'), '42501', null,
  'tenantbeheerder kan niet resetten, ook niet met een platform-id');
select throws_ok(format('select app.platform_demo_create(%L, %L, %L)', :'p', 'Demo Y', 'y@demo.invalid'), '42501', null,
  'tenantbeheerder kan geen demotenant maken');
select throws_ok('select count(*) from app.platform_demo_events', '42501', null, 'klant leest de platformlog niet');
select throws_ok(format('update app.tenants set is_demo = false where id = %L', :'d'), '42501', null,
  'klant kan is_demo niet wijzigen');
reset role;

-- 3. Reset als platform (rol nordstyr_platform)
set local role nordstyr_platform;
select app.platform_demo_reset(:'p', :'d', 'Demo Installatie', 'installatie') as deleted \gset
reset role;
select ok(:deleted > 0, 'reset als platformbeheerder lukt');

select is(pg_temp.counts(:'d') - 'app.audit_log', :'d_base'::jsonb, 'na reset: precies de beginstand, in elke tabel (ook modules)');
select is((select count(*) from app.audit_log where tenant_id = :'d'), 0::bigint, 'na reset: audit-log van de demo leeg');
select is(pg_temp.counts(:'real'), :'real_before'::jsonb, 'reset raakt geen enkele rij van een andere tenant');
select is((select count(*) from gov_library.nodes where tenant_id = :'real'), 3::bigint, 'andere tenant houdt zijn knopen');
select ok((select is_demo and name = 'Demo Installatie' and settings = '{}' from app.tenants where id = :'d'),
  'zelfde tenant-id, nog steeds demo, instellingen leeg');
select is((select auth_user_id from app.users where id = :'d_admin' and tenant_id = :'d'), :'d_auth'::uuid,
  'beheerder blijft met hetzelfde id en dezelfde login');
select ok(exists (select 1 from app.user_roles ur join app.roles r on r.id = ur.role_id
  where ur.user_id = :'d_admin' and r.name = 'Tenantbeheerder'), 'beheerder is weer Tenantbeheerder');
select is((select count(*) from gov_library.level_types where tenant_id = :'d'), 5::bigint, 'ladder opnieuw gezaaid');
select ok((select set_code = 'installatie' and rows_deleted > 0 from app.platform_demo_events
  where tenant_id = :'d' and action = 'reset'), 'reset staat in de platformlog met set en aantal rijen');
select throws_ok('delete from app.platform_demo_events', '42501', null, 'platformlog is append-only');

select * from finish();
rollback;
