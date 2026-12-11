-- Verwijderen van een kast/proces met beslispunten, takken en afhankelijkheden: alles verdwijnt in één keer (usertest #1).
begin;
create extension if not exists pgtap with schema extensions;
set search_path = extensions, public;
select plan(7);

select app.create_tenant('Acme', 'admin@acme.test') as t \gset
select id as root from app.departments where tenant_id = :'t' and parent_id is null \gset
select id as l1 from app.org_levels where tenant_id = :'t' and rank = 1 \gset
insert into app.departments (tenant_id, parent_id, name) values (:'t', :'root', 'Inkoop') returning id as ink \gset
insert into app.users (tenant_id, email) values (:'t', 'eigenaar@acme.test') returning id as own \gset
insert into app.user_roles (tenant_id, user_id, role_id, department_id, org_level_id)
  select :'t', :'own', id, :'ink', :'l1' from app.roles where tenant_id = :'t' and name = 'Eigenaar';
grant usage on schema extensions to nordstyr_user;
select id as kast from gov_library.level_types where tenant_id = :'t' and position = 2 \gset
select id as proc from gov_library.level_types where tenant_id = :'t' and position = 3 \gset
select id as taak from gov_library.level_types where tenant_id = :'t' and position = 4 \gset
select id as stap from gov_library.level_types where tenant_id = :'t' and position = 5 \gset

select app.set_context(:'t', :'own');
set local role nordstyr_user;

-- Kast met proces; beslispunt staat ná zijn doelen en ervóór, zodat de verwijdervolgorde beide kanten op gaat.
insert into gov_library.nodes (tenant_id, level_type_id, title, owner_user_id, department_id)
  values (:'t', :'kast', 'Inkoop', :'own', :'ink') returning id as k \gset
insert into gov_library.nodes (tenant_id, parent_id, level_type_id, title, owner_user_id) values (:'t', :'k', :'proc', 'Bestellen', :'own') returning id as p \gset
insert into gov_library.nodes (tenant_id, parent_id, level_type_id, title, owner_user_id) values (:'t', :'p', :'taak', 'Aanvragen', :'own') returning id as t1 \gset
insert into gov_library.nodes (tenant_id, parent_id, level_type_id, title, owner_user_id, flow_kind) values (:'t', :'p', :'taak', 'Akkoord?', :'own', 'decision') returning id as d1 \gset
insert into gov_library.nodes (tenant_id, parent_id, level_type_id, title, owner_user_id) values (:'t', :'p', :'taak', 'Bestellen', :'own') returning id as t2 \gset
insert into gov_library.nodes (tenant_id, parent_id, level_type_id, title, owner_user_id, flow_kind) values (:'t', :'p', :'taak', 'Nogmaals?', :'own', 'decision') returning id as d2 \gset
insert into gov_library.flow_branches (tenant_id, decision_id, label, kind, target_id) values
  (:'t', :'d1', 'Ja', 'node', :'t2'), (:'t', :'d1', 'Terug', 'node', :'t1'),
  (:'t', :'d2', 'Ja', 'node', :'t1'), (:'t', :'d2', 'Nee', 'node', :'d1');
insert into gov_library.flow_branches (tenant_id, decision_id, label, kind, end_label) values (:'t', :'d1', 'Nee', 'end', 'Afgewezen');
-- Beslispunt op stapniveau met tak.
insert into gov_library.nodes (tenant_id, parent_id, level_type_id, title, owner_user_id) values (:'t', :'t2', :'stap', 'Invullen', :'own') returning id as s1 \gset
insert into gov_library.nodes (tenant_id, parent_id, level_type_id, title, owner_user_id, flow_kind) values (:'t', :'t2', :'stap', 'Compleet?', :'own', 'decision') returning id as sd \gset
insert into gov_library.flow_branches (tenant_id, decision_id, label, kind, target_id) values (:'t', :'sd', 'Nee', 'node', :'s1');
-- Afhankelijkheid binnen de kast.
insert into gov_library.flow_dependencies (tenant_id, node_id, after_id) values (:'t', :'t2', :'t1');

-- Tweede kast met een tak die blijft; een afhankelijkheid naar de te verwijderen kast verdwijnt mee.
insert into gov_library.nodes (tenant_id, level_type_id, title, owner_user_id, department_id)
  values (:'t', :'kast', 'Verkoop', :'own', :'ink') returning id as k2 \gset
insert into gov_library.nodes (tenant_id, parent_id, level_type_id, title, owner_user_id) values (:'t', :'k2', :'proc', 'Offreren', :'own') returning id as p2 \gset
insert into gov_library.nodes (tenant_id, parent_id, level_type_id, title, owner_user_id, flow_kind) values (:'t', :'p2', :'taak', 'Korting?', :'own', 'decision') returning id as d3 \gset
insert into gov_library.nodes (tenant_id, parent_id, level_type_id, title, owner_user_id) values (:'t', :'p2', :'taak', 'Versturen', :'own') returning id as t3 \gset
insert into gov_library.flow_branches (tenant_id, decision_id, label, kind, target_id) values (:'t', :'d3', 'Ja', 'node', :'t3');
insert into gov_library.flow_dependencies (tenant_id, node_id, after_id) values (:'t', :'p2', :'p');

-- Alleen het doel verwijderen: tak wordt "doorgaan" (bestaand gedrag blijft).
select lives_ok(format($$delete from gov_library.nodes where id = %L$$, :'t3'), 'doel verwijderen lukt');
select is((select kind from gov_library.flow_branches where decision_id = :'d3'), 'next', 'tak naar verwijderd doel wordt doorgaan');

-- Proces met beslispunten verwijderen.
select lives_ok(format($$delete from gov_library.nodes where id = %L$$, :'p'), 'proces met beslispunten verwijderen lukt');
select is((select count(*)::int from gov_library.flow_branches where decision_id in (:'d1', :'d2', :'sd')), 0, 'takken zijn weg');
select is((select count(*)::int from gov_library.flow_dependencies where node_id in (:'t2', :'p2') or after_id = :'p'), 0, 'afhankelijkheden zijn weg');

-- Kast met beslispunt verwijderen (zoals in de app).
select lives_ok(format($$delete from gov_library.nodes where id = %L$$, :'k2'), 'kast met beslispunt verwijderen lukt');
select is((select count(*)::int from gov_library.nodes where id in (:'k', :'k2', :'p2', :'d3')), 1, 'alleen de lege kast Inkoop blijft');

select * from finish();
rollback;
