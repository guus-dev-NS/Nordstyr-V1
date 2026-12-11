-- Eigenaar (mens) en uitvoerder (collega of AI-agent) per niveau: agents beheren alleen met tenant.settings, uitvoerder
-- zetten alleen met own, nooit beide tegelijk, geen agent van een andere tenant, overerving van boven en stop bij onzichtbaar.
begin;
create extension if not exists pgtap with schema extensions;
set search_path = extensions, public;
select plan(17);

select app.create_tenant('Acme', 'admin@acme.test') as t \gset
select app.create_tenant('Beta', 'admin@beta.test') as tenb \gset
select id as admin from app.users where tenant_id = :'t' \gset
select id as ub from app.users where tenant_id = :'tenb' \gset
select id as root from app.departments where tenant_id = :'t' and parent_id is null \gset
select id as l1 from app.org_levels where tenant_id = :'t' and rank = 1 \gset
insert into app.departments (tenant_id, parent_id, name) values (:'t', :'root', 'Inkoop') returning id as ink \gset
insert into app.users (tenant_id, email, display_name) values (:'t', 'eigenaar@acme.test', 'Eva Eigenaar') returning id as own \gset
insert into app.users (tenant_id, email) values (:'t', 'lezer@acme.test') returning id as rd \gset
insert into app.user_roles (tenant_id, user_id, role_id, department_id, org_level_id)
  select :'t', :'own', id, :'ink', :'l1' from app.roles where tenant_id = :'t' and name = 'Eigenaar';
insert into app.user_roles (tenant_id, user_id, role_id, department_id, org_level_id)
  select :'t', :'rd', id, :'ink', :'l1' from app.roles where tenant_id = :'t' and name = 'Lezer';
grant usage on schema extensions to nordstyr_user;
select id as kast from gov_library.level_types where tenant_id = :'t' and position = 2 \gset
select id as proc from gov_library.level_types where tenant_id = :'t' and position = 3 \gset
select id as taak from gov_library.level_types where tenant_id = :'t' and position = 4 \gset

-- Agents: beheerder (tenant.settings) maakt aan; lezer niet; andere tenant ziet niets.
select app.set_context(:'t', :'admin');
set local role nordstyr_user;
insert into app.agents (tenant_id, name, model) values (:'t', 'Inkoopbot', 'Copilot Studio') returning id as bot \gset
insert into app.agents (tenant_id, name, status) values (:'t', 'Oudbot', 'retired') returning id as old \gset
select is((select count(*) from app.agents), 2::bigint, 'beheerder maakt agents');
select app.set_context(:'tenb', :'ub');
insert into app.agents (tenant_id, name) values (:'tenb', 'Betabot') returning id as bbot \gset
select is((select count(*) from app.agents), 1::bigint, 'andere tenant ziet alleen eigen agents');
select app.set_context(:'t', :'rd');
select is((select count(*) from app.agents), 2::bigint, 'lezer ziet agents (namen)');
select throws_ok($$insert into app.agents (tenant_id, name) values (app.current_tenant(), 'Stiekem')$$, '42501', null, 'lezer maakt geen agent');
update app.agents set name = 'x';
select is((select count(*) from app.agents where name = 'x'), 0::bigint, 'lezer wijzigt geen agent');

-- Boom: eigenaar op kast en proces; uitvoerder op proces erft naar taak.
select app.set_context(:'t', :'own');
insert into gov_library.nodes (tenant_id, level_type_id, title, owner_user_id, department_id) values (:'t', :'kast', 'Inkoop', :'own', :'ink') returning id as k \gset
insert into gov_library.nodes (tenant_id, parent_id, level_type_id, title, owner_user_id) values (:'t', :'k', :'proc', 'Bestellen', :'own') returning id as p \gset
insert into gov_library.nodes (tenant_id, parent_id, level_type_id, title, owner_user_id) values (:'t', :'p', :'taak', 'Aanvragen', :'own') returning id as t1 \gset
reset role;
update gov_library.nodes set owner_user_id = null where id = :'t1';   -- taak zonder eigen eigenaar (bijv. na import)
set local role nordstyr_user;

update gov_library.nodes set performer_agent_id = :'bot' where id = :'p';
select is((select performer_agent_id from gov_library.nodes where id = :'p'), :'bot'::uuid, 'eigenaar zet agent als uitvoerder');
select is(gov_library.node_people(:'p')->'performer'->>'kind', 'agent', 'uitvoerder is een agent');
select is(gov_library.node_people(:'p')->'performer'->>'name', 'Inkoopbot', 'naam van de agent');
select is(gov_library.node_people(:'t1')->'performer'->>'via', 'Proces', 'taak erft uitvoerder van proces');
select is(gov_library.node_people(:'t1')->'owner'->>'name', 'Eva Eigenaar', 'taak erft eigenaar');
select is(gov_library.node_people(:'p')->'owner'->>'via', null, 'eigen eigenaar: geen via');
select throws_ok(format('update gov_library.nodes set performer_user_id = %L where id = %L', :'rd', :'p'), '23514', null, 'niet mens én agent tegelijk');
update gov_library.nodes set performer_agent_id = null, performer_user_id = :'rd' where id = :'t1';
select is(gov_library.node_people(:'t1')->'performer'->>'kind', 'user', 'collega als uitvoerder op taak');
select throws_ok(format('update gov_library.nodes set performer_agent_id = %L where id = %L', :'old', :'p'), '23514', null, 'buiten dienst gestelde agent niet toewijzen');
select throws_ok(format('update gov_library.nodes set performer_agent_id = %L where id = %L', :'bbot', :'p'), '23514', null, 'agent van andere tenant kan niet');

-- Lezer wijzigt uitvoerder niet (geen own); verwijderde agent laat uitvoerder leeg.
select app.set_context(:'t', :'rd');
update gov_library.nodes set performer_agent_id = null where id = :'p';
reset role;
select is((select performer_agent_id from gov_library.nodes where id = :'p'), :'bot'::uuid, 'lezer wijzigt uitvoerder niet');
delete from app.agents where id = :'bot';
select is((select performer_agent_id from gov_library.nodes where id = :'p'), null, 'agent weg = uitvoerder leeg, eigenaar blijft');
select * from finish();
rollback;
