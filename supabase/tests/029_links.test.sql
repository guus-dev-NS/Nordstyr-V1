-- Kennisverbanden: zien = beide punten zichtbaar, altijd voorstel, bron-eigenaar beslist, doel-eigenaar bezwaar,
-- soort/bron/doel vast, opruimen bij verwijderen, anonieme punten als aantal, isolatie en audit.
begin;
create extension if not exists pgtap with schema extensions;
set search_path = extensions, public;
select plan(25);

select app.create_tenant('Acme', 'admin@acme.test') as t \gset
select app.create_tenant('Beta', 'admin@beta.test') as tenb \gset
select id as ub from app.users where tenant_id = :'tenb' \gset
select id as adm from app.users where tenant_id = :'t' \gset
select id as root from app.departments where tenant_id = :'t' and parent_id is null \gset
select id as l1 from app.org_levels where tenant_id = :'t' and rank = 1 \gset
insert into app.departments (tenant_id, parent_id, name) values (:'t', :'root', 'Inkoop') returning id as ink \gset
insert into app.departments (tenant_id, parent_id, name) values (:'t', :'root', 'Juridisch') returning id as jur \gset
insert into app.users (tenant_id, email) values (:'t', 'eigenaar@acme.test') returning id as own \gset
insert into app.users (tenant_id, email) values (:'t', 'lezer@acme.test') returning id as rd \gset
insert into app.users (tenant_id, email) values (:'t', 'jurist@acme.test') returning id as jo \gset
insert into app.user_roles (tenant_id, user_id, role_id, department_id, org_level_id)
  select :'t', :'own', id, :'ink', :'l1' from app.roles where tenant_id = :'t' and name = 'Eigenaar';
insert into app.user_roles (tenant_id, user_id, role_id, department_id, org_level_id)
  select :'t', :'rd', id, :'ink', :'l1' from app.roles where tenant_id = :'t' and name = 'Lezer';
insert into app.user_roles (tenant_id, user_id, role_id, department_id, org_level_id)
  select :'t', :'jo', id, :'jur', :'l1' from app.roles where tenant_id = :'t' and name = 'Eigenaar';
grant usage on schema extensions to nordstyr_user;
select id as kast from gov_library.level_types where tenant_id = :'t' and position = 2 \gset
select id as proc from gov_library.level_types where tenant_id = :'t' and position = 3 \gset

select app.set_context(:'t', :'own');
set local role nordstyr_user;
insert into gov_library.nodes (tenant_id, level_type_id, title, owner_user_id, department_id)
  values (:'t', :'kast', 'Inkoop', :'own', :'ink') returning id as k \gset
insert into gov_library.nodes (tenant_id, parent_id, level_type_id, title, owner_user_id) values (:'t', :'k', :'proc', 'Bestellen', :'own') returning id as p1 \gset
insert into gov_library.nodes (tenant_id, parent_id, level_type_id, title, owner_user_id) values (:'t', :'k', :'proc', 'Leveranciers', :'own') returning id as p2 \gset
reset role;
select app.set_context(:'t', :'jo');
set local role nordstyr_user;
insert into gov_library.nodes (tenant_id, level_type_id, title, owner_user_id, department_id)
  values (:'t', :'kast', 'Juridisch', :'jo', :'jur') returning id as kj \gset
insert into gov_library.nodes (tenant_id, parent_id, level_type_id, title, owner_user_id) values (:'t', :'kj', :'proc', 'Contracten', :'jo') returning id as pj \gset
reset role;
-- Richtlijn (ref_data) van de beheerder; iedereen in de tenant ziet hem.
select app.set_context(:'t', :'adm');
set local role nordstyr_user;
insert into ref_data.cabinets (tenant_id, name, owner_user_id) values (:'t', 'Beleid', :'adm') returning id as cab \gset
insert into ref_data.items (tenant_id, cabinet_id, title) values (:'t', :'cab', 'Inkoopbeleid') returning id as ri \gset
reset role;
-- Jurist ziet Inkoop niet (en omgekeerd): zet doel-eigenaar voor bezwaar in via een gedeeld item: geef jurist leesrecht op p2.
select app.set_context(:'t', :'own');
set local role nordstyr_user;
insert into gov_library.grants (tenant_id, node_id, subject_type, subject_id, permission) values (:'t', :'p2', 'user', :'jo', 'read');
reset role;

-- 1. Voorstellen: lezer stelt verband voor tussen twee zichtbare items; status en voorsteller worden gezet.
select app.set_context(:'t', :'rd');
set local role nordstyr_user;
select lives_ok(format($$insert into app.links (tenant_id, from_module, from_id, to_module, to_id, kind, status)
  values (%L, 'gov_library', %L, 'ref_data', %L, 'governed_by', 'active')$$, :'t', :'p1', :'ri'), 'lezer stelt verband voor');
select is((select status || ':' || (proposed_by = :'rd'::uuid)::text from app.links where from_id = :'p1'), 'proposed:true',
  'altijd voorstel, voorsteller uit context (status active wordt genegeerd)');
select throws_ok(format($$insert into app.links (tenant_id, from_module, from_id, to_module, to_id, kind)
  values (%L, 'gov_library', %L, 'ref_data', %L, 'governed_by')$$, :'t', :'p1', :'ri'), '23505', null, 'dubbel levend verband kan niet');
select throws_ok(format($$insert into app.links (tenant_id, from_module, from_id, to_module, to_id, kind)
  values (%L, 'gov_library', %L, 'gov_library', %L, 'refers_to')$$, :'t', :'p1', :'pj'), '42501', null, 'naar onzichtbaar item kan niet');
select throws_ok(format($$insert into app.links (tenant_id, from_module, from_id, to_module, to_id, kind)
  values (%L, 'gov_library', %L, 'gov_library', %L, 'refers_to')$$, :'t', :'p1', gen_random_uuid()), '42501', null, 'naar onbestaand item kan niet');
select throws_ok(format($$insert into app.links (tenant_id, from_module, from_id, to_module, to_id, kind)
  values (%L, 'gov_library', %L, 'gov_library', %L, 'lijkt_op')$$, :'t', :'p1', :'p2'), '23514', null, 'onbekende soort kan niet');
select lives_ok(format($$update app.links set note = 'zie paragraaf 3' where from_id = %L$$, :'p1'), 'voorsteller past toelichting aan');
select throws_ok(format($$update app.links set status = 'active' where from_id = %L$$, :'p1'), 'P0001', null, 'lezer keurt niet goed');
reset role;

-- 2. Bron-eigenaar beslist; soort/bron/doel liggen vast.
select app.set_context(:'t', :'own');
set local role nordstyr_user;
select throws_ok(format($$update app.links set kind = 'refers_to' where from_id = %L$$, :'p1'), 'P0001', null, 'soort ligt vast');
select lives_ok(format($$update app.links set status = 'active' where from_id = %L$$, :'p1'), 'bron-eigenaar keurt goed');
select is((select decided_by from app.links where from_id = :'p1'), :'own'::uuid, 'beslisser uit context');
select lives_ok(format($$insert into app.links (tenant_id, from_module, from_id, to_module, to_id, kind)
  values (%L, 'gov_library', %L, 'gov_library', %L, 'depends_on')$$, :'t', :'p1', :'p2'), 'eigenaar stelt p1 hangt af van p2 voor');
select lives_ok(format($$update app.links set status = 'active' where from_id = %L and to_id = %L$$, :'p1', :'p2'), 'en keurt goed');
select throws_ok(format($$update app.links set status = 'proposed' where from_id = %L and to_id = %L$$, :'p1', :'p2'), 'P0001', null, 'terug naar voorstel kan niet');
reset role;

-- 3. Zicht: jurist ziet p2 maar niet p1, dus geen van beide verbanden; lezer ziet ze wel.
select app.set_context(:'t', :'jo');
set local role nordstyr_user;
select is((select count(*) from app.links), 0::bigint, 'verband met onzichtbaar punt is onzichtbaar');
select is((select hidden from app.link_hidden() where module = 'gov_library'), 2::bigint, 'jurist: 2 anonieme punten (kast Inkoop, Bestellen)');
reset role;
select app.set_context(:'t', :'rd');
set local role nordstyr_user;
select is((select count(*) from app.links), 2::bigint, 'lezer ziet beide verbanden');
select is((select hidden from app.link_hidden() where module = 'gov_library'), 2::bigint, 'lezer: Juridisch-kast en Contracten verborgen');
reset role;

-- 4. Doel-eigenaar (jurist, eigenaar van pj) maakt bezwaar: verband p2 -> pj, voorgesteld en goedgekeurd door eigenaar p2.
select app.set_context(:'t', :'jo');
set local role nordstyr_user;
select lives_ok(format($$insert into app.links (tenant_id, from_module, from_id, to_module, to_id, kind)
  values (%L, 'gov_library', %L, 'gov_library', %L, 'conflicts_with')$$, :'t', :'p2', :'pj'), 'jurist stelt verband voor vanaf gedeeld item');
reset role;
select app.set_context(:'t', :'own');
set local role nordstyr_user;
update app.links set status = 'active' where from_id = :'p2' and to_id = :'pj';  -- eigenaar ziet pj niet: 0 rijen
select is((select status from app.links where from_id = :'p2'), null, 'bron-eigenaar ziet het verband niet als hij het doel niet ziet');
reset role;
-- Beheerder voorbeeld: doel-eigenaar mag alleen bezwaar op actief verband (p1 -> ri; eigenaar ri = adm).
select app.set_context(:'t', :'adm');
set local role nordstyr_user;
select lives_ok(format($$update app.links set status = 'objected', review_note = 'verouderd beleid' where from_id = %L and to_id = %L$$, :'p1', :'ri'),
  'doel-eigenaar maakt bezwaar');
reset role;

-- 5. Isolatie: andere tenant ziet niets en maakt niets aan in Acme.
select app.set_context(:'tenb', :'ub');
set local role nordstyr_user;
select is((select count(*) from app.links), 0::bigint, 'andere tenant ziet geen verbanden');
select throws_ok(format($$insert into app.links (tenant_id, from_module, from_id, to_module, to_id, kind)
  values (%L, 'gov_library', %L, 'gov_library', %L, 'refers_to')$$, :'t', :'p1', :'p2'), '42501', null, 'niet in een andere tenant');
reset role;

-- 6. Opruimen en audit.
select ok((select count(*) from app.audit_log where object_table like '%links') >= 4, 'wijzigingen staan in de audit trail');
delete from gov_library.nodes where id = :'p2';
select is((select count(*) from app.links where from_id = :'p2' or to_id = :'p2'), 0::bigint, 'item weg = verbanden weg');

select * from finish();
rollback;
