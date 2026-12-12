-- Architectuurplaat: systemen en dataobjecten als soorten onderwerp in ref_data, plus de verbandsoorten
-- exchanges_data_with / uses_system / maintains_data met attributen in app.links.
-- Velden per soort worden gecontroleerd, gaan via versies (voorstel -> eigenaar publiceert), soort ligt vast,
-- NordStyr max. één keer per tenant, bron van waarheid alleen een systeem uit dezelfde tenant.
begin;
create extension if not exists pgtap with schema extensions;
set search_path = extensions, public;
select plan(26);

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
select lives_ok(format($$insert into ref_data.item_versions (tenant_id, item_id, version, status, content, created_by)
  values (%L, %L, 1, 'published', '{"text":"CRM","system":{"catalog_name":"Salesforce","vendor":"Salesforce","layer":"front_office","role":"Bron klantdata","hosting":"SaaS","eu":true,"status":"in_use"}}', %L)$$,
  :'t', :'crm', :'it'), 'eigenaar publiceert systeem met velden');
select throws_ok(format($$insert into ref_data.item_versions (tenant_id, item_id, version, status, content, created_by)
  values (%L, %L, 2, 'draft', '{"text":"","system":{"layer":"cloud","status":"in_use"}}', %L)$$, :'t', :'crm', :'it'),
  '23514', null, 'onbekende laag geweigerd');
select throws_ok(format($$insert into ref_data.item_versions (tenant_id, item_id, version, status, content, created_by)
  values (%L, %L, 2, 'draft', '{"text":"","system":{"layer":"data"}}', %L)$$, :'t', :'crm', :'it'),
  '23514', null, 'status verplicht');
select throws_ok(format($$insert into ref_data.item_versions (tenant_id, item_id, version, status, content, created_by)
  values (%L, %L, 2, 'draft', '{"text":"","system":{"layer":"data","status":"in_use","prijs":5}}', %L)$$, :'t', :'crm', :'it'),
  '23514', null, 'onbekend veld geweigerd');
select throws_ok(format($$insert into ref_data.item_versions (tenant_id, item_id, version, status, content, created_by)
  values (%L, %L, 2, 'draft', '{"system":{"layer":"data","status":"in_use"}}', %L)$$, :'t', :'crm', :'it'),
  '23514', null, 'tekst verplicht (AI leest content.text)');
select lives_ok(format($$insert into ref_data.item_versions (tenant_id, item_id, version, status, content, created_by)
  values (%L, %L, 1, 'published', '{"text":"","data_object":{"description":"Klantgegevens","source_system":"%s"}}', %L)$$,
  :'t', :'klant', :'crm', :'it'), 'dataobject met bron van waarheid');
select throws_ok(format($$insert into ref_data.item_versions (tenant_id, item_id, version, status, content, created_by)
  values (%L, %L, 2, 'draft', '{"text":"","data_object":{"source_system":"%s"}}', %L)$$,
  :'t', :'klant', :'klant', :'it'), '23514', null, 'bron van waarheid moet een systeem zijn');
select throws_ok(format($$update ref_data.items set kind = 'topic' where id = %L$$, :'crm'),
  '23514', null, 'soort ligt vast');
reset role;

-- Collega stelt een wijziging voor; die is niet gepubliceerd tot de eigenaar beslist
select app.set_context(:'t', :'col');
set local role nordstyr_user;
select lives_ok(format($$insert into ref_data.item_versions (tenant_id, item_id, version, status, content, created_by)
  values (%L, %L, 2, 'proposed', '{"text":"","system":{"layer":"front_office","status":"phasing_out"}}', %L)$$,
  :'t', :'crm', :'col'), 'collega stelt wijziging voor');
select throws_ok(format($$insert into ref_data.item_versions (tenant_id, item_id, version, status, content, created_by)
  values (%L, %L, 3, 'published', '{"text":"","system":{"layer":"data","status":"in_use"}}', %L)$$,
  :'t', :'crm', :'col'), '42501', null, 'collega publiceert niet');
select is((select content #>> '{system,status}' from ref_data.item_versions where item_id = :'crm' and status = 'published'),
  'in_use', 'gepubliceerd blijft tot goedkeuring');
reset role;

-- NordStyr als systeem: één per tenant, alleen soort system
select app.set_context(:'t', :'it');
set local role nordstyr_user;
select lives_ok(format($$insert into ref_data.items (tenant_id, cabinet_id, title, kind, is_nordstyr) values (%L, %L, 'NordStyr', 'system', true)$$,
  :'t', :'cab'), 'NordStyr als systeem');
select throws_ok(format($$insert into ref_data.items (tenant_id, cabinet_id, title, kind, is_nordstyr) values (%L, %L, 'NordStyr 2', 'system', true)$$,
  :'t', :'cab'), '23505', null, 'NordStyr maar één keer');
select throws_ok(format($$insert into ref_data.items (tenant_id, cabinet_id, title, kind, is_nordstyr) values (%L, %L, 'X', 'topic', true)$$,
  :'t', :'cab'), '23514', null, 'NordStyr is altijd een systeem');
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

-- Andere tenant: ziet niets en kan geen systeem van Acme als bron van waarheid gebruiken
select app.set_context(:'t2', :'adm2');
set local role nordstyr_user;
select is((select count(*) from ref_data.items where kind <> 'topic'), 0::bigint, 'andere tenant ziet geen systemen');
insert into ref_data.cabinets (tenant_id, name, category, owner_user_id)
  values (:'t2', 'Systemen', 'architecture', :'adm2') returning id as cab2 \gset
insert into ref_data.items (tenant_id, cabinet_id, title, kind) values (:'t2', :'cab2', 'Order', 'data_object') returning id as ord \gset
select throws_ok(format($$insert into ref_data.item_versions (tenant_id, item_id, version, status, content, created_by)
  values (%L, %L, 1, 'published', '{"text":"","data_object":{"source_system":"%s"}}', %L)$$,
  :'t2', :'ord', :'crm', :'adm2'), '23514', null, 'systeem uit andere tenant geweigerd');
reset role;

select * from finish();
rollback;
