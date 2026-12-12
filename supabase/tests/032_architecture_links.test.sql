-- Architectuurplaat stap 2: verbandsoorten exchanges_data_with / uses_system / maintains_data met attributen in
-- app.links; punten moeten het juiste soort item zijn, attributen liggen vast na goedkeuring, andere tenant niets.
begin;
create extension if not exists pgtap with schema extensions;
set search_path = extensions, public;
select plan(11);

select app.create_tenant('Acme', 'admin@acme.test') as t \gset
select app.create_tenant('Other', 'admin@other.test') as t2 \gset
select id as adm from app.users where tenant_id = :'t' \gset
select id as adm2 from app.users where tenant_id = :'t2' \gset
insert into app.users (tenant_id, email) values (:'t', 'it@acme.test') returning id as it \gset
insert into app.users (tenant_id, email) values (:'t', 'collega@acme.test') returning id as col \gset
grant usage on schema extensions to nordstyr_user;

select app.set_context(:'t', :'adm');
set local role nordstyr_user;
insert into ref_data.cabinets (tenant_id, name, category, owner_user_id)
  values (:'t', 'Systemen', 'architecture', :'it') returning id as cab \gset
reset role;

select app.set_context(:'t', :'it');
set local role nordstyr_user;
insert into ref_data.items (tenant_id, cabinet_id, title, kind) values (:'t', :'cab', 'Salesforce', 'system') returning id as crm \gset
insert into ref_data.items (tenant_id, cabinet_id, title, kind) values (:'t', :'cab', 'Klant', 'data_object') returning id as klant \gset
reset role;

-- Verbanden van de plaat. Proces in de kennisbank van een afdelingseigenaar.
select id as root from app.departments where tenant_id = :'t' and parent_id is null \gset
select id as l1 from app.org_levels where tenant_id = :'t' and rank = 1 \gset
insert into app.departments (tenant_id, parent_id, name) values (:'t', :'root', 'Service') returning id as svc \gset
insert into app.user_roles (tenant_id, user_id, role_id, department_id, org_level_id)
  select :'t', :'it', id, :'svc', :'l1' from app.roles where tenant_id = :'t' and name = 'Eigenaar';
select id as lkast from gov_library.level_types where tenant_id = :'t' and position = 2 \gset
select id as lproc from gov_library.level_types where tenant_id = :'t' and position = 3 \gset
select app.set_context(:'t', :'it');
set local role nordstyr_user;
insert into gov_library.nodes (tenant_id, level_type_id, title, owner_user_id, department_id)
  values (:'t', :'lkast', 'Service', :'it', :'svc') returning id as k \gset
insert into gov_library.nodes (tenant_id, parent_id, level_type_id, title, owner_user_id)
  values (:'t', :'k', :'lproc', 'Storing afhandelen', :'it') returning id as proc \gset
insert into ref_data.items (tenant_id, cabinet_id, title, kind) values (:'t', :'cab', 'AFAS', 'system') returning id as erp \gset

select lives_ok(format($$insert into app.links (tenant_id, from_module, from_id, to_module, to_id, kind, attributes)
  values (%L, 'ref_data', %L, 'ref_data', %L, 'exchanges_data_with',
  '{"direction":"two_way","data_objects":["%s"],"frequency":"daily","technique":"middleware","middleware":"Alumio"}')$$,
  :'t', :'crm', :'erp', :'klant'), 'koppeling tussen systemen met attributen');
select throws_ok(format($$insert into app.links (tenant_id, from_module, from_id, to_module, to_id, kind, attributes)
  values (%L, 'ref_data', %L, 'ref_data', %L, 'exchanges_data_with', '{"direction":"two_way","frequency":"soms"}')$$,
  :'t', :'erp', :'crm'), '23514', null, 'onbekende frequentie geweigerd');
select throws_ok(format($$insert into app.links (tenant_id, from_module, from_id, to_module, to_id, kind, attributes)
  values (%L, 'ref_data', %L, 'ref_data', %L, 'exchanges_data_with', '{"direction":"one_way"}')$$,
  :'t', :'erp', :'klant'), '23514', null, 'koppeling alleen tussen systemen');
select throws_ok(format($$insert into app.links (tenant_id, from_module, from_id, to_module, to_id, kind, attributes)
  values (%L, 'ref_data', %L, 'ref_data', %L, 'exchanges_data_with', '{"direction":"one_way","data_objects":["%s"]}')$$,
  :'t', :'erp', :'crm', :'erp'), '23514', null, 'data_objects alleen dataobjecten');
select lives_ok(format($$insert into app.links (tenant_id, from_module, from_id, to_module, to_id, kind, attributes)
  values (%L, 'gov_library', %L, 'ref_data', %L, 'maintains_data', '{"action":"create"}')$$,
  :'t', :'proc', :'klant'), 'proces maakt dataobject');
select throws_ok(format($$insert into app.links (tenant_id, from_module, from_id, to_module, to_id, kind, attributes)
  values (%L, 'gov_library', %L, 'ref_data', %L, 'maintains_data', '{"action":"create"}')$$,
  :'t', :'proc', :'crm'), '23514', null, 'maakt/wijzigt wijst naar een dataobject');
select lives_ok(format($$insert into app.links (tenant_id, from_module, from_id, to_module, to_id, kind)
  values (%L, 'gov_library', %L, 'ref_data', %L, 'uses_system')$$, :'t', :'proc', :'crm'), 'taak/proces gebruikt systeem');
select throws_ok(format($$insert into app.links (tenant_id, from_module, from_id, to_module, to_id, kind)
  values (%L, 'ref_data', %L, 'ref_data', %L, 'uses_system')$$, :'t', :'klant', :'crm'),
  '23514', null, 'gebruikt systeem komt niet uit richtlijnen & bronnen');
select throws_ok(format($$insert into app.links (tenant_id, from_module, from_id, to_module, to_id, kind, attributes)
  values (%L, 'gov_library', %L, 'ref_data', %L, 'see_also', '{"action":"create"}')$$, :'t', :'proc', :'crm'),
  '23514', null, 'andere soorten hebben geen attributen');
-- Eigenaar bron (IT, eigenaar van de kast) keurt goed; daarna liggen attributen vast.
update app.links set status = 'active' where kind = 'exchanges_data_with';
select throws_ok($$update app.links set attributes = '{"direction":"one_way"}' where kind = 'exchanges_data_with'$$,
  '23514', null, 'attributen van een actief verband liggen vast');
reset role;

-- Andere tenant ziet de koppelingen niet
select app.set_context(:'t2', :'adm2');
set local role nordstyr_user;
select is((select count(*) from app.links), 0::bigint, 'andere tenant ziet geen koppelingen');
reset role;

select * from finish();
rollback;
