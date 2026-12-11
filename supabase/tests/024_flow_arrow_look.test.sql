-- Uiterlijk van pijlen: eigenaar zet label/kanten/knik, vorm wordt gecontroleerd, lezer en andere tenant niet (false = 404).
begin;
create extension if not exists pgtap with schema extensions;
set search_path = extensions, public;
select plan(11);

select app.create_tenant('Acme', 'admin@acme.test') as t \gset
select app.create_tenant('Beta', 'admin@beta.test') as tenb \gset
select id as ub from app.users where tenant_id = :'tenb' \gset
select id as root from app.departments where tenant_id = :'t' and parent_id is null \gset
select id as l1 from app.org_levels where tenant_id = :'t' and rank = 1 \gset
insert into app.departments (tenant_id, parent_id, name) values (:'t', :'root', 'Inkoop') returning id as ink \gset
insert into app.users (tenant_id, email) values (:'t', 'eigenaar@acme.test') returning id as own \gset
insert into app.users (tenant_id, email) values (:'t', 'lezer@acme.test') returning id as rd \gset
insert into app.user_roles (tenant_id, user_id, role_id, department_id, org_level_id)
  select :'t', :'own', id, :'ink', :'l1' from app.roles where tenant_id = :'t' and name = 'Eigenaar';
insert into app.user_roles (tenant_id, user_id, role_id, department_id, org_level_id)
  select :'t', :'rd', id, :'ink', :'l1' from app.roles where tenant_id = :'t' and name = 'Lezer';
grant usage on schema extensions to nordstyr_user;
select id as kast from gov_library.level_types where tenant_id = :'t' and position = 2 \gset
select id as proc from gov_library.level_types where tenant_id = :'t' and position = 3 \gset
select id as taak from gov_library.level_types where tenant_id = :'t' and position = 4 \gset

select app.set_context(:'t', :'own');
set local role nordstyr_user;
insert into gov_library.nodes (tenant_id, level_type_id, title, owner_user_id, department_id) values (:'t', :'kast', 'Inkoop', :'own', :'ink') returning id as k \gset
insert into gov_library.nodes (tenant_id, parent_id, level_type_id, title, owner_user_id) values (:'t', :'k', :'proc', 'Bestellen', :'own') returning id as p \gset
insert into gov_library.nodes (tenant_id, parent_id, level_type_id, title, owner_user_id) values (:'t', :'p', :'taak', 'Aanvragen', :'own') returning id as t1 \gset

insert into gov_library.nodes (tenant_id, parent_id, level_type_id, title, owner_user_id) values (:'t', :'p', :'taak', 'Keuren', :'own') returning id as t2 \gset
insert into gov_library.flow_dependencies (tenant_id, node_id, after_id) values (:'t', :'t2', :'t1') returning id as dep \gset

select is(gov_library.set_flow_look(:'t1', '{"label":"klaar","from":"r","to":"l","bx":10,"by":20}'), true, 'eigenaar zet pijl van onderdeel');
select is((select flow_look->>'label' from gov_library.nodes where id = :'t1'), 'klaar', 'label bewaard');
select is(gov_library.set_dependency_look(:'dep', '{"to":"t"}'), true, 'eigenaar zet pas-na-pijl');
select is((select look->>'to' from gov_library.flow_dependencies where id = :'dep'), 't', 'kant bewaard');
select throws_ok($$select gov_library.set_flow_look((select id from gov_library.nodes where title = 'Aanvragen'), '{"from":"x"}')$$, '23514', null, 'onbekende kant mag niet');
select throws_ok($$select gov_library.set_flow_look((select id from gov_library.nodes where title = 'Aanvragen'), '{"bx":1}')$$, '23514', null, 'knik zonder by mag niet');
select throws_ok($$select gov_library.set_flow_look((select id from gov_library.nodes where title = 'Aanvragen'), '{"kleur":"rood"}')$$, '23514', null, 'onbekende sleutel mag niet');
select is(gov_library.set_flow_look(:'t1', null), true, 'wissen = automatisch');

select app.set_context(:'t', :'rd');
select is(gov_library.set_flow_look(:'t1', '{"label":"x"}'), false, 'lezer: false');
select is(gov_library.set_dependency_look(:'dep', '{"label":"x"}'), false, 'lezer: false (pas na)');

select app.set_context(:'tenb', :'ub');
select is(gov_library.set_flow_look(:'t1', '{"label":"x"}'), false, 'andere tenant: false');
select * from finish();
rollback;
