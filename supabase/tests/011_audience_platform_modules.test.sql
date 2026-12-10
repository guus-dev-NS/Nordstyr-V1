-- Wie ziet deze knoop: eigenaar en access.manage wel, lezer en andere tenant niet. Modulecatalogus alleen voor platform.
begin;
create extension if not exists pgtap with schema extensions;
set search_path = extensions, public;
select plan(7);

select app.create_tenant('Acme', 'admin@acme.test') as t \gset
select app.create_tenant('Other', 'admin@other.test') as t2 \gset
select id as oth from app.users where tenant_id = :'t2' \gset
select id as adm from app.users where tenant_id = :'t' \gset
select id as root from app.departments where tenant_id = :'t' and parent_id is null \gset
select id as l1 from app.org_levels where tenant_id = :'t' and rank = 1 \gset
select id as l4 from app.org_levels where tenant_id = :'t' and rank = 4 \gset
insert into app.users (tenant_id, email) values (:'t', 'eigenaar@acme.test') returning id as own \gset
insert into app.users (tenant_id, email) values (:'t', 'lezer@acme.test') returning id as rdr \gset
insert into app.user_roles (tenant_id, user_id, role_id, department_id, org_level_id)
  select :'t', :'own', id, :'root', :'l1' from app.roles where tenant_id = :'t' and name = 'Eigenaar';
insert into app.user_roles (tenant_id, user_id, role_id, department_id, org_level_id)
  select :'t', :'rdr', id, :'root', :'l4' from app.roles where tenant_id = :'t' and name = 'Lezer';
insert into gov_library.level_types (tenant_id, name, position) values (:'t', 'Kast', 1) returning id as kast \gset
insert into gov_library.nodes (tenant_id, level_type_id, title, owner_user_id, department_id)
  values (:'t', :'kast', 'Support', :'own', :'root') returning id as k \gset

grant usage on schema extensions to nordstyr_user, nordstyr_platform;

select app.set_context(:'t', :'own');
set local role nordstyr_user;
select is((select permission from gov_library.node_audience(:'k') where user_id = :'rdr'), 'read', 'eigenaar ziet dat de lezer kan lezen');
select is((select permission from gov_library.node_audience(:'k') where user_id = :'own'), 'own', 'eigenaar ziet zichzelf als eigenaar (hoogste recht)');
reset role;

select app.set_context(:'t', :'rdr');
set local role nordstyr_user;
select is((select count(*) from gov_library.node_audience(:'k')), 0::bigint, 'lezer ziet niet wie er nog meer leest');
reset role;

select app.set_context(:'t', :'adm');
set local role nordstyr_user;
select ok((select count(*) from gov_library.node_audience(:'k')) >= 2, 'access.manage ziet het publiek');
reset role;

select app.set_context(:'t2', :'oth');
set local role nordstyr_user;
select is((select count(*) from gov_library.node_audience(:'k')), 0::bigint, 'andere tenant ziet niets');
select throws_ok('select * from app.platform_list_modules()', '42501', null, 'klant kan modulecatalogus van platform niet aanroepen');
reset role;

set local role nordstyr_platform;
select ok((select count(*) from app.platform_list_modules()) >= 5, 'platform leest de modulecatalogus');
reset role;

select * from finish();
rollback;
