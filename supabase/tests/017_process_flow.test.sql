-- Procesvolgorde en beslispunten (stap 1): volgorde, soort/baan, takken, klaar voor AI, rechten, 404-regel, audit, isolatie.
begin;
create extension if not exists pgtap with schema extensions;
set search_path = extensions, public;
select plan(37);

select app.create_tenant('Acme', 'admin@acme.test') as t \gset
select app.create_tenant('Beta', 'admin@beta.test') as tenb \gset
select id as ub from app.users where tenant_id = :'tenb' \gset
select id as root from app.departments where tenant_id = :'t' and parent_id is null \gset
select id as l1 from app.org_levels where tenant_id = :'t' and rank = 1 \gset
insert into app.departments (tenant_id, parent_id, name) values (:'t', :'root', 'Inkoop') returning id as ink \gset
insert into app.departments (tenant_id, parent_id, name) values (:'t', :'root', 'Juridisch') returning id as jur \gset
insert into app.users (tenant_id, email) values (:'t', 'eigenaar@acme.test') returning id as own \gset
insert into app.users (tenant_id, email) values (:'t', 'lezer@acme.test') returning id as rd \gset
insert into app.users (tenant_id, email) values (:'t', 'ander@acme.test') returning id as oth \gset
insert into app.user_roles (tenant_id, user_id, role_id, department_id, org_level_id)
  select :'t', :'own', id, :'ink', :'l1' from app.roles where tenant_id = :'t' and name = 'Eigenaar';
insert into app.user_roles (tenant_id, user_id, role_id, department_id, org_level_id)
  select :'t', :'rd', id, :'ink', :'l1' from app.roles where tenant_id = :'t' and name = 'Lezer';
grant usage on schema extensions to nordstyr_user;
select id as kast from gov_library.level_types where tenant_id = :'t' and position = 2 \gset
select id as proc from gov_library.level_types where tenant_id = :'t' and position = 3 \gset
select id as taak from gov_library.level_types where tenant_id = :'t' and position = 4 \gset

-- Fractionele index
select ok(gov_library.key_between(null, null) is not null, 'eerste sleutel');
select ok(gov_library.key_between('a', 'b') collate "C" > 'a' and gov_library.key_between('a', 'b') collate "C" < 'b', 'sleutel tussen buren');
select ok(gov_library.key_between('a', 'a1') collate "C" > 'a' and gov_library.key_between('a', 'a1') collate "C" < 'a1', 'sleutel tussen krappe buren');
select ok(gov_library.key_between(null, '1') collate "C" < '1', 'sleutel vooraan');
select throws_ok($$select gov_library.key_between('b', 'a')$$, 'P0001', null, 'verkeerde volgorde geweigerd');

-- Structuur als eigenaar: nieuwe knopen komen achteraan.
select app.set_context(:'t', :'own');
set local role nordstyr_user;
insert into gov_library.nodes (tenant_id, level_type_id, title, owner_user_id, department_id)
  values (:'t', :'kast', 'Inkoop', :'own', :'ink') returning id as k \gset
insert into gov_library.nodes (tenant_id, parent_id, level_type_id, title, owner_user_id) values (:'t', :'k', :'proc', 'Bestellen', :'own') returning id as p \gset
insert into gov_library.nodes (tenant_id, parent_id, level_type_id, title, owner_user_id) values (:'t', :'k', :'proc', 'Retour', :'own') returning id as p2 \gset
insert into gov_library.nodes (tenant_id, parent_id, level_type_id, title, owner_user_id) values (:'t', :'p', :'taak', 'Zoeken', :'own') returning id as t1 \gset
insert into gov_library.nodes (tenant_id, parent_id, level_type_id, title, owner_user_id) values (:'t', :'p', :'taak', 'Budget', :'own') returning id as t2 \gset
insert into gov_library.nodes (tenant_id, parent_id, level_type_id, title, owner_user_id) values (:'t', :'p', :'taak', 'Afronden', :'own') returning id as t3 \gset
insert into gov_library.nodes (tenant_id, parent_id, level_type_id, title, owner_user_id) values (:'t', :'p2', :'taak', 'Elders', :'own') returning id as tx \gset
select results_eq(format($$select title from gov_library.nodes where parent_id = %L order by sort_key$$, :'p'),
  array['Zoeken', 'Budget', 'Afronden'], 'nieuwe taken achteraan, niet op titel');

-- Volgorde wijzigen
select ok(gov_library.set_flow(:'t3', true, null, null, null), 'eigenaar zet taak vooraan');
select ok(gov_library.set_flow(:'t1', true, :'t2', null, null), 'eigenaar zet taak na een andere');
select results_eq(format($$select title from gov_library.nodes where parent_id = %L order by sort_key$$, :'p'),
  array['Afronden', 'Budget', 'Zoeken'], 'volgorde gewijzigd');
select ok(not gov_library.set_flow(:'t1', true, :'tx', null, null), 'na een taak uit een ander proces: geweigerd');
select ok(not gov_library.set_flow(:'t1', true, :'t1', null, null), 'na zichzelf: geweigerd');

-- Soort en baan
select ok(gov_library.set_flow(:'t2', false, null, 'decision', null), 'taak wordt beslispunt');
select ok(gov_library.set_flow(:'t1', false, null, null, 'side'), 'taak in zijtak');
select throws_ok(format($$select gov_library.set_flow(%L, false, null, 'decision', null)$$, :'p'), '23514',
  'Beslispunten en zijtakken horen bij taken en stappen.', 'proces is geen beslispunt');

-- Takken
select lives_ok(format($$insert into gov_library.flow_branches (tenant_id, decision_id, label, kind) values (%L, %L, 'Ja', 'next')$$, :'t', :'t2'),
  'tak doorgaan');
select lives_ok(format($$insert into gov_library.flow_branches (tenant_id, decision_id, label, kind, target_id) values (%L, %L, 'Nee', 'node', %L)$$,
  :'t', :'t2', :'t1'), 'tak naar zijtak');
select lives_ok(format($$insert into gov_library.flow_branches (tenant_id, decision_id, label, kind, end_label) values (%L, %L, 'Te duur', 'end', 'Afgewezen')$$,
  :'t', :'t2'), 'tak naar einde');
select results_eq(format($$select label from gov_library.flow_branches where decision_id = %L order by sort_key$$, :'t2'),
  array['Ja', 'Nee', 'Te duur'], 'takken op volgorde');
select throws_ok(format($$insert into gov_library.flow_branches (tenant_id, decision_id, label) values (%L, %L, 'X')$$, :'t', :'t3'),
  '23514', 'Takken horen bij een beslispunt.', 'geen tak op een gewone taak');
select throws_ok(format($$insert into gov_library.flow_branches (tenant_id, decision_id, label, kind, target_id) values (%L, %L, 'X', 'node', %L)$$,
  :'t', :'t2', :'tx'), '23514', null, 'tak niet naar een ander proces');
select throws_ok(format($$insert into gov_library.flow_branches (tenant_id, decision_id, label, kind) values (%L, %L, 'X', 'node')$$,
  :'t', :'t2'), '23514', null, 'tak naar onderdeel zonder doel');

-- Klaar voor AI
insert into gov_library.node_versions (tenant_id, node_id, version, status, content, created_by)
  values (:'t', :'t2', 1, 'published', '{}', :'own'), (:'t', :'t3', 1, 'proposed', '{}', :'own');
select results_eq(format($$select gov_library.readiness(id) from gov_library.nodes where parent_id = %L order by sort_key$$, :'p'),
  array['waiting', 'ready', 'gap'], 'klaar / wacht / gat uit versies');
reset role;

-- Audit-trail
select ok(exists (select 1 from app.audit_log where object_table = 'gov_library.flow_branches' and action = 'insert' and actor_user_id = :'own'),
  'tak in audit-trail');
select ok(exists (select 1 from app.audit_log where object_table = 'gov_library.nodes' and action = 'update' and object_id = :'t3'
  and before ->> 'sort_key' is distinct from after ->> 'sort_key'), 'volgordewijziging in audit-trail');

-- Lezer ziet volgorde en takken, wijzigt niets.
select app.set_context(:'t', :'rd');
set local role nordstyr_user;
select is((select count(*) from gov_library.flow_branches), 3::bigint, 'lezer ziet takken');
select ok(not gov_library.set_flow(:'t1', true, null, null, null), 'lezer verplaatst niet');
select throws_ok(format($$insert into gov_library.flow_branches (tenant_id, decision_id, label) values (%L, %L, 'Misschien')$$, :'t', :'t2'),
  '42501', null, 'lezer maakt geen tak');
update gov_library.flow_branches set label = 'Hack';
select is((select count(*) from gov_library.flow_branches where label = 'Hack'), 0::bigint, 'lezer wijzigt geen tak');
reset role;

-- Onzichtbaar (andere afdeling, geen overerving, andere eigenaar): eigenaar van het proces ziet en raakt hem niet.
insert into gov_library.nodes (tenant_id, parent_id, level_type_id, title, owner_user_id, inherit, department_id)
  values (:'t', :'p', :'taak', 'Geheim', :'oth', false, :'jur') returning id as hid \gset
select app.set_context(:'t', :'own');
set local role nordstyr_user;
select ok(not gov_library.set_flow(:'hid', true, null, null, null), 'onzichtbare taak verplaatsen: als onbekend');
select ok(not gov_library.set_flow(:'t1', true, :'hid', null, null), 'plaatsen na onzichtbare taak: als onbekend');
select is(gov_library.readiness(:'hid'), null, 'geen status voor onzichtbare taak');
select throws_ok(format($$insert into gov_library.flow_branches (tenant_id, decision_id, label, kind, target_id) values (%L, %L, 'Stil', 'node', %L)$$,
  :'t', :'t2', :'hid'), '42501', null, 'geen tak naar onzichtbare taak');

-- Opruimen: beslispunt terug naar taak wist takken; doel weg = doorgaan.
select lives_ok(format('delete from gov_library.nodes where id = %L', :'t1'), 'zijtak verwijderd');
select is((select kind from gov_library.flow_branches where label = 'Nee'), 'next', 'tak naar verwijderde taak wordt doorgaan');
select ok(gov_library.set_flow(:'t2', false, null, 'task', null), 'beslispunt wordt taak');
select is((select count(*) from gov_library.flow_branches), 0::bigint, 'takken vervallen');
reset role;

-- Andere tenant ziet en raakt niets.
select app.set_context(:'tenb', :'ub');
set local role nordstyr_user;
select ok(not gov_library.set_flow(:'t3', true, null, null, null), 'andere tenant verplaatst niet');
reset role;

select * from finish();
rollback;
