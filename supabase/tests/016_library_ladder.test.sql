-- Vaste bibliotheekladder (besluit Guus 10 dec 2026): Bibliotheek > Kast > Proces > Taak > Stap.
begin;
create extension if not exists pgtap with schema extensions;
set search_path = extensions, public;
select plan(16);

select app.create_tenant('Acme', 'admin@acme.test') as t \gset
select id as adm from app.users where tenant_id = :'t' and email = 'admin@acme.test' \gset
select id as root from app.departments where tenant_id = :'t' and parent_id is null \gset
select id as l1 from app.org_levels where tenant_id = :'t' and rank = 1 \gset
insert into app.departments (tenant_id, parent_id, name) values (:'t', :'root', 'Sales') returning id as sales \gset
insert into app.users (tenant_id, email) values (:'t', 'eigenaar@acme.test') returning id as own \gset
insert into app.user_roles (tenant_id, user_id, role_id, department_id, org_level_id)
  select :'t', :'own', id, :'sales', :'l1' from app.roles where tenant_id = :'t' and name = 'Eigenaar';
insert into app.user_roles (tenant_id, user_id, role_id, department_id, org_level_id)
  select :'t', :'own', id, :'root', :'l1' from app.roles where tenant_id = :'t' and name = 'Eigenaar';
grant usage on schema extensions to nordstyr_user;

select results_eq($$select name from gov_library.level_types where tenant_id = '$$ || :'t' || $$' order by position$$,
  array['Organisatiebreed', 'Afdeling', 'Proces', 'Taak', 'Stap'], 'nieuwe tenant krijgt de vijf vaste lagen');
select id as bib  from gov_library.level_types where tenant_id = :'t' and position = 1 \gset
select id as kast from gov_library.level_types where tenant_id = :'t' and position = 2 \gset
select id as proc from gov_library.level_types where tenant_id = :'t' and position = 3 \gset
select id as taak from gov_library.level_types where tenant_id = :'t' and position = 4 \gset
select id as stap from gov_library.level_types where tenant_id = :'t' and position = 5 \gset

select app.set_context(:'t', :'own');
set local role nordstyr_user;
select lives_ok(format($$insert into gov_library.nodes (tenant_id, level_type_id, title, owner_user_id, department_id) values (%L, %L, 'Missie', %L, %L)$$,
  :'t', :'bib', :'own', :'root'), 'bibliotheekstuk bovenaan');
insert into gov_library.nodes (tenant_id, level_type_id, title, owner_user_id, department_id)
  values (:'t', :'kast', 'Sales', :'own', :'sales') returning id as k \gset
insert into gov_library.nodes (tenant_id, level_type_id, title, owner_user_id, department_id)
  values (:'t', :'kast', 'Marketing', :'own', :'sales') returning id as k2 \gset
select id as mis from gov_library.nodes where title = 'Missie' \gset
select throws_ok(format($$insert into gov_library.nodes (tenant_id, level_type_id, title, owner_user_id, department_id) values (%L, %L, 'X', %L, %L)$$,
  :'t', :'proc', :'own', :'sales'), '23514', 'Een proces hoort onder een afdeling.', 'proces niet bovenaan');
select throws_ok(format($$insert into gov_library.nodes (tenant_id, parent_id, level_type_id, title, owner_user_id) values (%L, %L, %L, 'X', %L)$$,
  :'t', :'mis', :'kast', :'own'), '23514', null, 'niets onder een bibliotheekstuk');
select throws_ok(format($$insert into gov_library.nodes (tenant_id, parent_id, level_type_id, title, owner_user_id) values (%L, %L, %L, 'X', %L)$$,
  :'t', :'k', :'taak', :'own'), '23514', 'Onder een afdeling hoort een proces.', 'geen taak direct onder een kast');
insert into gov_library.nodes (tenant_id, parent_id, level_type_id, title, owner_user_id)
  values (:'t', :'k', :'proc', 'Offerte', :'own') returning id as pr \gset
select throws_ok(format($$insert into gov_library.nodes (tenant_id, parent_id, level_type_id, title, owner_user_id) values (%L, %L, %L, 'X', %L)$$,
  :'t', :'pr', :'proc', :'own'), '23514', null, 'geen proces onder een proces');
insert into gov_library.nodes (tenant_id, parent_id, level_type_id, title, owner_user_id)
  values (:'t', :'pr', :'taak', 'Offerte maken', :'own') returning id as tk \gset
select throws_ok(format($$insert into gov_library.nodes (tenant_id, parent_id, level_type_id, title, owner_user_id) values (%L, %L, %L, 'X', %L)$$,
  :'t', :'tk', :'proc', :'own'), '23514', null, 'geen proces onder een taak');
insert into gov_library.nodes (tenant_id, parent_id, level_type_id, title, owner_user_id)
  values (:'t', :'tk', :'stap', 'Prijs opzoeken', :'own') returning id as st \gset
select throws_ok(format($$insert into gov_library.nodes (tenant_id, parent_id, level_type_id, title, owner_user_id) values (%L, %L, %L, 'X', %L)$$,
  :'t', :'st', :'stap', :'own'), '23514', 'Onder een stap kan niets meer.', 'niets onder een stap');
select is((select count(*) from gov_library.nodes), 6::bigint, 'vijf lagen gevuld van boven naar beneden');

-- Verplaatsen binnen de ladder mag (proces naar een andere kast), uit de ladder niet.
select lives_ok(format('update gov_library.nodes set parent_id = %L where id = %L', :'k2', :'pr'), 'proces naar andere kast');
select throws_ok(format('update gov_library.nodes set parent_id = %L where id = %L', :'pr', :'st'), '23514', null, 'stap niet onder een proces');
select throws_ok(format('update gov_library.nodes set level_type_id = %L where id = %L', :'kast', :'pr'), '23514', null,
  'laag van een proces met taken eronder wijzigt niet');
reset role;

-- Namen per tenant aan te passen, volgorde en aantal niet.
select app.set_context(:'t', :'adm');
set local role nordstyr_user;
select lives_ok(format($$update gov_library.level_types set name = 'Afdeling' where id = %L$$, :'kast'), 'beheerder hernoemt een laag');
select throws_ok(format($$insert into gov_library.level_types (tenant_id, name, position) values (%L, 'Extra', 5)$$, :'t'),
  '42501', null, 'beheerder voegt geen laag toe');
reset role;
select throws_ok(format('update gov_library.level_types set position = 3 where id = %L', :'stap'), '23514', null, 'volgorde ligt vast');
select throws_ok(format($$insert into gov_library.nodes (tenant_id, parent_id, level_type_id, title, owner_user_id) values (%L, %L, %L, 'X', %L)$$,
  :'t', :'k', :'taak', :'own'), '23514', 'Onder een afdeling hoort een proces.', 'melding gebruikt de eigen laagnamen');

select * from finish();
rollback;
