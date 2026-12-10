-- Referentiedata (module ref_data, vervangt organisatiebrede kasten in de bibliotheek):
-- alleen access.manage maakt een referentiekast; eigenaar per kast/onderwerp publiceert; iedereen in de tenant leest
-- gepubliceerde inhoud en bronverwijzingen, over afdelingen heen; concepten blijven bij maker en eigenaar; andere tenant niets.
-- Bronverwijzingen bij gewone bibliotheekpagina's: eigenaar legt vast, lezer niet.
begin;
create extension if not exists pgtap with schema extensions;
set search_path = extensions, public;
select plan(24);

select app.create_tenant('Acme', 'admin@acme.test') as t \gset
select app.create_tenant('Other', 'admin@other.test') as t2 \gset
select id as oth from app.users where tenant_id = :'t2' \gset
select id as adm from app.users where tenant_id = :'t' \gset
select id as root from app.departments where tenant_id = :'t' and parent_id is null \gset
insert into app.departments (tenant_id, name, parent_id) values (:'t', 'Sales', :'root') returning id as sales \gset
insert into app.departments (tenant_id, name, parent_id) values (:'t', 'HR', :'root') returning id as hr \gset
select id as l4 from app.org_levels where tenant_id = :'t' and rank = 4 \gset
select id as l1 from app.org_levels where tenant_id = :'t' and rank = 1 \gset
insert into app.users (tenant_id, email) values (:'t', 'lezer@acme.test') returning id as rdr \gset
insert into app.users (tenant_id, email) values (:'t', 'hr@acme.test') returning id as hro \gset
insert into app.users (tenant_id, email) values (:'t', 'nieuw@acme.test') returning id as norole \gset
insert into app.user_roles (tenant_id, user_id, role_id, department_id, org_level_id)
  select :'t', :'rdr', id, :'sales', :'l4' from app.roles where tenant_id = :'t' and name = 'Lezer';
insert into app.user_roles (tenant_id, user_id, role_id, department_id, org_level_id)
  select :'t', :'hro', id, :'hr', :'l1' from app.roles where tenant_id = :'t' and name = 'Eigenaar';
select id as kast from gov_library.level_types where tenant_id = :'t' and position = 2 \gset
grant usage on schema extensions to nordstyr_user;

select is((select count(*) from app.tenant_modules where tenant_id = :'t' and module_code = 'ref_data' and enabled), 1::bigint,
  'nieuwe tenant heeft referentiedata aan');
select hasnt_column('gov_library', 'nodes', 'org_wide', 'bibliotheek kent geen organisatiebrede kasten meer');

-- Eigenaar van een afdeling (geen access.manage) maakt geen referentiekast
select app.set_context(:'t', :'hro');
set local role nordstyr_user;
select throws_ok(format($$insert into ref_data.cabinets (tenant_id, name, owner_user_id) values (%L, 'Eigen beleid', %L)$$,
  :'t', :'hro'), '42501', null, 'zonder access.manage geen referentiekast');
reset role;

-- Beheerder maakt de kast en wijst HR als eigenaar aan
select app.set_context(:'t', :'adm');
set local role nordstyr_user;
insert into ref_data.cabinets (tenant_id, name, category, owner_user_id) values (:'t', 'HR', 'hr', :'hro') returning id as cab \gset
select is((select count(*) from ref_data.cabinets), 1::bigint, 'beheerder maakt referentiekast');
reset role;

-- Eigenaar beheert onderwerpen, publiceert en legt bronnen vast
select app.set_context(:'t', :'hro');
set local role nordstyr_user;
update ref_data.cabinets set name = 'X' where id = :'cab';
select is((select name from ref_data.cabinets where id = :'cab'), 'HR', 'kasteigenaar wijzigt de kast zelf niet');
insert into ref_data.items (tenant_id, cabinet_id, title) values (:'t', :'cab', 'Verlofregeling') returning id as itm \gset
select lives_ok(format($$insert into ref_data.item_versions (tenant_id, item_id, version, status, content, created_by)
  values (%L, %L, 1, 'published', '{"text":"25 dagen"}', %L)$$, :'t', :'itm', :'hro'), 'eigenaar publiceert');
select lives_ok(format($$insert into ref_data.item_versions (tenant_id, item_id, version, status, content, created_by)
  values (%L, %L, 2, 'draft', '{"text":"concept"}', %L)$$, :'t', :'itm', :'hro'), 'eigenaar maakt concept');
select lives_ok(format($$insert into ref_data.sources (tenant_id, item_id, adapter, system, label, ref, created_by)
  values (%L, %L, 'link', 'Personio', 'Verlof', 'https://example.test/verlof', %L)$$, :'t', :'itm', :'hro'), 'eigenaar legt bron vast');
select throws_ok(format($$update ref_data.item_versions set content = '{"text":"x"}' where item_id = %L and version = 1$$, :'itm'),
  '23514', null, 'gepubliceerde versie is onveranderlijk');
reset role;

-- Lezer uit Sales en een gebruiker zonder rol lezen organisatiebreed, maar zien geen concepten en publiceren niet
select app.set_context(:'t', :'rdr');
set local role nordstyr_user;
select is((select count(*) from ref_data.item_versions where item_id = :'itm'), 1::bigint, 'lezer ziet alleen gepubliceerde versie');
select is((select count(*) from ref_data.sources where item_id = :'itm'), 1::bigint, 'lezer ziet de bronverwijzing');
select throws_ok(format($$insert into ref_data.item_versions (tenant_id, item_id, version, status, created_by)
  values (%L, %L, 3, 'published', %L)$$, :'t', :'itm', :'rdr'), '42501', null, 'lezer publiceert niet');
select lives_ok(format($$insert into ref_data.item_versions (tenant_id, item_id, version, status, content, created_by)
  values (%L, %L, 3, 'proposed', '{"text":"voorstel"}', %L)$$, :'t', :'itm', :'rdr'), 'lezer dient voorstel in');
select throws_ok(format($$insert into ref_data.sources (tenant_id, item_id, adapter, system, label, ref, created_by)
  values (%L, %L, 'link', 'X', 'Y', 'https://x.test', %L)$$, :'t', :'itm', :'rdr'), '42501', null, 'lezer legt geen bron vast');
select is((select count(*) from ref_data.items where id = :'itm'
  and exists (select 1 from ref_data.items i where i.id = :'itm')), 1::bigint, 'lezer ziet het onderwerp');
update ref_data.items set title = 'Gekaapt' where id = :'itm';
reset role;
select is((select title from ref_data.items where id = :'itm'), 'Verlofregeling', 'lezer wijzigt geen onderwerp');

select app.set_context(:'t', :'norole');
set local role nordstyr_user;
select is((select count(*) from ref_data.item_versions where item_id = :'itm'), 1::bigint, 'gebruiker zonder rol leest gepubliceerde referentiedata');
reset role;

-- Eigenaar ziet het voorstel en wijst af; afgewezen is definitief
select app.set_context(:'t', :'hro');
set local role nordstyr_user;
select is((select count(*) from ref_data.item_versions where item_id = :'itm'), 3::bigint, 'eigenaar ziet concept en voorstel');
update ref_data.item_versions set status = 'rejected', review_note = 'nee' where item_id = :'itm' and version = 3;
select throws_ok(format($$update ref_data.item_versions set status = 'proposed' where item_id = %L and version = 3$$, :'itm'),
  '23514', null, 'afgewezen is definitief');
reset role;

-- Bronverwijzing bij een gewone bibliotheekpagina: alleen eigenaar
select app.set_context(:'t', :'hro');
set local role nordstyr_user;
insert into gov_library.nodes (tenant_id, level_type_id, title, owner_user_id, department_id)
  values (:'t', :'kast', 'HR intern', :'hro', :'hr') returning id as hrk \gset
select lives_ok(format($$insert into gov_library.node_sources (tenant_id, node_id, adapter, system, label, ref, created_by)
  values (%L, %L, 'link', 'AFAS', 'Dossier', 'https://example.test/d', %L)$$, :'t', :'hrk', :'hro'), 'pagina-eigenaar legt bron vast');
reset role;
select app.set_context(:'t', :'rdr');
set local role nordstyr_user;
select ok(not gov_library.can(:'hrk', 'read'), 'gewone HR-kast blijft binnen HR');
select is((select count(*) from gov_library.node_sources), 0::bigint, 'lezer buiten HR ziet die bron niet');
reset role;

-- Andere tenant ziet niets
select app.set_context(:'t2', :'oth');
set local role nordstyr_user;
select is((select count(*) from ref_data.cabinets) + (select count(*) from ref_data.items)
  + (select count(*) from ref_data.item_versions) + (select count(*) from ref_data.sources), 0::bigint, 'andere tenant ziet geen referentiedata');
select throws_ok(format($$insert into ref_data.items (tenant_id, cabinet_id, title) values (%L, %L, 'X')$$, :'t', :'cab'),
  '42501', null, 'andere tenant voegt niets toe');
reset role;

select * from finish();
rollback;
