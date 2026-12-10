-- Procesvolgorde stap 2: tegelijk starten en "pas na"-afhankelijkheden: lagen, kring, rechten, 404-regel, audit, isolatie.
begin;
create extension if not exists pgtap with schema extensions;
set search_path = extensions, public;
select plan(27);

select app.create_tenant('Acme', 'admin@acme.test') as t \gset
select app.create_tenant('Beta', 'admin@beta.test') as tenb \gset
select id as ub from app.users where tenant_id = :'tenb' \gset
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
select id as taak from gov_library.level_types where tenant_id = :'t' and position = 4 \gset

-- Structuur: Inkoop (eigenaar) en Juridisch (jurist, onzichtbaar voor de eigenaar van Inkoop).
select app.set_context(:'t', :'own');
set local role nordstyr_user;
insert into gov_library.nodes (tenant_id, level_type_id, title, owner_user_id, department_id)
  values (:'t', :'kast', 'Inkoop', :'own', :'ink') returning id as k \gset
insert into gov_library.nodes (tenant_id, parent_id, level_type_id, title, owner_user_id) values (:'t', :'k', :'proc', 'Bestellen', :'own') returning id as p \gset
insert into gov_library.nodes (tenant_id, parent_id, level_type_id, title, owner_user_id) values (:'t', :'k', :'proc', 'Leveranciers', :'own') returning id as p2 \gset
insert into gov_library.nodes (tenant_id, parent_id, level_type_id, title, owner_user_id) values (:'t', :'p', :'taak', 'Offertes', :'own') returning id as t1 \gset
insert into gov_library.nodes (tenant_id, parent_id, level_type_id, title, owner_user_id) values (:'t', :'p', :'taak', 'Budget', :'own') returning id as t2 \gset
insert into gov_library.nodes (tenant_id, parent_id, level_type_id, title, owner_user_id) values (:'t', :'p', :'taak', 'Bestellen', :'own') returning id as t3 \gset
insert into gov_library.nodes (tenant_id, parent_id, level_type_id, title, owner_user_id) values (:'t', :'p2', :'taak', 'Screenen', :'own') returning id as s1 \gset
reset role;
select app.set_context(:'t', :'jo');
set local role nordstyr_user;
insert into gov_library.nodes (tenant_id, level_type_id, title, owner_user_id, department_id)
  values (:'t', :'kast', 'Juridisch', :'jo', :'jur') returning id as kj \gset
insert into gov_library.nodes (tenant_id, parent_id, level_type_id, title, owner_user_id, inherit)
  values (:'t', :'kj', :'proc', 'Contracten', :'jo', true) returning id as pj \gset
insert into gov_library.nodes (tenant_id, parent_id, level_type_id, title, owner_user_id) values (:'t', :'pj', :'taak', 'Toetsen', :'jo') returning id as j1 \gset
reset role;

-- Tegelijk
select app.set_context(:'t', :'own');
set local role nordstyr_user;
select ok(gov_library.set_flow(:'t2', false, null, null, null, true), 'eigenaar zet taak tegelijk met de vorige');
select is((select flow_parallel from gov_library.nodes where id = :'t2'), true, 'tegelijk opgeslagen');
select ok(gov_library.set_flow(:'t2', false, null, 'decision', null), 'oude vorm van set_flow werkt nog');
select is((select flow_parallel from gov_library.nodes where id = :'t2'), true, 'oude vorm laat tegelijk staan');
select throws_ok(format($$select gov_library.set_flow(%L, false, null, null, null, true)$$, :'p'), '23514', null, 'proces start niet tegelijk');

-- Pas na: binnen en over processen heen
select lives_ok(format($$insert into gov_library.flow_dependencies (tenant_id, node_id, after_id) values (%L, %L, %L)$$, :'t', :'t3', :'s1'),
  'taak pas na taak in ander proces');
select lives_ok(format($$insert into gov_library.flow_dependencies (tenant_id, node_id, after_id) values (%L, %L, %L)$$, :'t', :'p', :'p2'),
  'proces pas na proces');
select throws_ok(format($$insert into gov_library.flow_dependencies (tenant_id, node_id, after_id) values (%L, %L, %L)$$, :'t', :'t1', :'t1'),
  '23514', null, 'niet pas na zichzelf');
select throws_ok(format($$insert into gov_library.flow_dependencies (tenant_id, node_id, after_id) values (%L, %L, %L)$$, :'t', :'t1', :'k'),
  '23514', 'Afhankelijkheden horen bij processen, taken en stappen.', 'niet op een kast');
select throws_ok(format($$insert into gov_library.flow_dependencies (tenant_id, node_id, after_id) values (%L, %L, %L)$$, :'t', :'t3', :'s1'),
  '23505', null, 'dubbele afhankelijkheid geweigerd');
reset role;

-- Kring, ook via een schakel die de maker niet ziet (Toetsen in Juridisch). Opgezet buiten RLS: t1 pas na j1, j1 pas na t3.
insert into gov_library.flow_dependencies (tenant_id, node_id, after_id) values (:'t', :'t1', :'j1'), (:'t', :'j1', :'t3');
select app.set_context(:'t', :'own');
set local role nordstyr_user;
select throws_ok(format($$insert into gov_library.flow_dependencies (tenant_id, node_id, after_id) values (%L, %L, %L)$$, :'t', :'s1', :'t3'),
  '23514', null, 'directe kring geweigerd');
select throws_ok(format($$insert into gov_library.flow_dependencies (tenant_id, node_id, after_id) values (%L, %L, %L)$$, :'t', :'t3', :'t1'),
  '23514', null, 'kring via onzichtbare taak geweigerd');
select is((select count(*) from gov_library.flow_dependencies where :'j1' in (node_id, after_id)), 0::bigint,
  'eigenaar ziet afhankelijkheden met onzichtbare taak niet');
select throws_ok(format($$insert into gov_library.flow_dependencies (tenant_id, node_id, after_id) values (%L, %L, %L)$$, :'t', :'t2', :'j1'),
  '42501', null, 'geen afhankelijkheid op onzichtbare taak');
delete from gov_library.flow_dependencies where node_id = :'t1';
reset role;
select is((select count(*) from gov_library.flow_dependencies where node_id = :'t1'), 1::bigint, 'eigenaar verwijdert onzichtbare afhankelijkheid niet');
select app.set_context(:'t', :'jo');
set local role nordstyr_user;
select is((select count(*) from gov_library.flow_dependencies where node_id = :'t3'), 0::bigint, 'jurist ziet afhankelijkheden binnen Inkoop niet');
reset role;

-- Audit
select ok(exists (select 1 from app.audit_log where object_table = 'gov_library.flow_dependencies' and action = 'insert' and actor_user_id = :'own'),
  'afhankelijkheid in audit-trail');
select ok(exists (select 1 from app.audit_log where object_table = 'gov_library.nodes' and action = 'update' and object_id = :'t2'
  and after ->> 'flow_parallel' = 'true'), 'tegelijk in audit-trail');

-- Lezer ziet, wijzigt niets.
select app.set_context(:'t', :'rd');
set local role nordstyr_user;
select is((select count(*) from gov_library.flow_dependencies), 2::bigint, 'lezer ziet afhankelijkheden in Inkoop');
select ok(not gov_library.set_flow(:'t1', false, null, null, null, true), 'lezer zet niets tegelijk');
select throws_ok(format($$insert into gov_library.flow_dependencies (tenant_id, node_id, after_id) values (%L, %L, %L)$$, :'t', :'t1', :'t2'),
  '42501', null, 'lezer maakt geen afhankelijkheid');
delete from gov_library.flow_dependencies;
reset role;
select is((select count(*) from gov_library.flow_dependencies), 4::bigint, 'lezer verwijdert niets');

-- Opruimen: verwijderde taak neemt afhankelijkheden mee.
select app.set_context(:'t', :'own');
set local role nordstyr_user;
select lives_ok(format('delete from gov_library.nodes where id = %L', :'s1'), 'taak verwijderd');
reset role;
select is((select count(*) from gov_library.flow_dependencies where after_id = :'s1'), 0::bigint, 'afhankelijkheid vervalt mee');

-- Andere tenant ziet en raakt niets.
select app.set_context(:'tenb', :'ub');
set local role nordstyr_user;
select is((select count(*) from gov_library.flow_dependencies), 0::bigint, 'andere tenant ziet niets');
select throws_ok(format($$insert into gov_library.flow_dependencies (tenant_id, node_id, after_id) values (%L, %L, %L)$$, :'t', :'t1', :'t2'),
  '42501', null, 'andere tenant maakt niets');
select ok(not gov_library.set_flow(:'t2', false, null, null, null, false), 'andere tenant zet niets');
reset role;

select * from finish();
rollback;
