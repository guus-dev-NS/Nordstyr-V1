-- Kompas (laag 1): alleen beheerder (access.manage) maakt een stuk zonder afdeling; gewone eigenaar niet.
begin;
create extension if not exists pgtap with schema extensions;
set search_path = extensions, public;
select plan(3);

select app.create_tenant('Acme', 'admin@acme.test') as t \gset
select id as adm from app.users where tenant_id = :'t' and email = 'admin@acme.test' \gset
select id as bib from gov_library.level_types where tenant_id = :'t' and position = 1 \gset
select id as kast from gov_library.level_types where tenant_id = :'t' and position = 2 \gset
select is((select name from gov_library.level_types where id = :'bib'), 'Kompas', 'laag 1 heet Kompas');

grant usage on schema extensions to nordstyr_user;
select app.set_context(:'t', :'adm');
set local role nordstyr_user;
select lives_ok(format($$insert into gov_library.nodes (tenant_id, level_type_id, title, owner_user_id) values (%L, %L, 'Missie', %L)$$,
  :'t', :'bib', :'adm'), 'beheerder maakt Kompas-stuk zonder afdeling');
select throws_ok(format($$insert into gov_library.nodes (tenant_id, level_type_id, title, owner_user_id) values (%L, %L, 'Sales', %L)$$,
  :'t', :'kast', :'adm'), '42501', null, 'zonder afdeling geen afdelingslaag');

select * from finish();
rollback;
