-- Tellers voor eigenaren: leveringen van eigen items door wie dan ook, niets van andermans items,
-- andere tenant en zonder context nul.
begin;
create extension if not exists pgtap with schema extensions;
set search_path = extensions, public;
select plan(5);

select app.create_tenant('Acme', 'admin@acme.test') as t \gset
select app.create_tenant('Beta', 'admin@beta.test') as tenb \gset
select id as admin from app.users where tenant_id = :'t' \gset
select id as ob from app.users where tenant_id = :'tenb' \gset
insert into app.users (tenant_id, email) values (:'t', 'eigenaar@acme.test') returning id as own \gset
insert into app.users (tenant_id, email) values (:'t', 'collega@acme.test') returning id as col \gset
grant usage on schema extensions to nordstyr_user;
select id as kast from gov_library.level_types where tenant_id = :'t' and position = 2 \gset
insert into gov_library.nodes (tenant_id, level_type_id, title, owner_user_id) values (:'t', :'kast', 'Inkoop', :'own') returning id as k \gset
insert into gov_library.nodes (tenant_id, level_type_id, title, owner_user_id) values (:'t', :'kast', 'Verkoop', :'admin') returning id as k2 \gset

-- Collega krijgt via AI de pagina van eigenaar (2x) en die van de beheerder (1x).
select app.set_context(:'t', :'col');
set local role nordstyr_user;
insert into app.deliveries (tenant_id, user_id, tool, items) values
  (app.current_tenant(), app.current_user_id(), 'get_page', jsonb_build_array(jsonb_build_object('id', :'k', 'version', 1))),
  (app.current_tenant(), app.current_user_id(), 'get_page', jsonb_build_array(jsonb_build_object('id', :'k', 'version', 1), jsonb_build_object('id', :'k2', 'version', 1)));
select is((select count(*) from app.deliveries), 2::bigint, 'collega ziet alleen eigen leveringen (RLS)');
select is((select now_n from gov_library.my_delivery_counts()), 0, 'collega is geen eigenaar: nul');
reset role;

select app.set_context(:'t', :'own');
set local role nordstyr_user;
select is((select now_n from gov_library.my_delivery_counts()), 2, 'eigenaar telt leveringen van eigen item door een ander');
reset role;

select app.set_context(:'tenb', :'ob');
set local role nordstyr_user;
select is((select now_n from gov_library.my_delivery_counts()), 0, 'andere tenant telt niets');
reset role;

set local role nordstyr_user;
select set_config('app.tenant_id', '', true), set_config('app.user_id', '', true);
select is((select now_n from gov_library.my_delivery_counts()), 0, 'zonder context nul');
reset role;

select * from finish();
rollback;
