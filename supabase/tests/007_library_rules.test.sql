-- Versieregels en verplaatsen: gepubliceerd onveranderlijk, bijdrager raakt alleen concepten/voorstellen,
-- naar de bovenste laag verplaatsen vereist node.own.
begin;
create extension if not exists pgtap with schema extensions;
set search_path = extensions, public;
select plan(7);

select app.create_tenant('Acme', 'admin@acme.test') as t \gset
select id as root from app.departments where tenant_id = :'t' and parent_id is null \gset
select id as l1 from app.org_levels where tenant_id = :'t' and rank = 1 \gset
select id as l4 from app.org_levels where tenant_id = :'t' and rank = 4 \gset
insert into app.departments (tenant_id, parent_id, name) values (:'t', :'root', 'Sales') returning id as sales \gset
insert into app.users (tenant_id, email) values (:'t', 'eigenaar@acme.test') returning id as own \gset
insert into app.users (tenant_id, email) values (:'t', 'bijdrager@acme.test') returning id as con \gset
insert into app.user_roles (tenant_id, user_id, role_id, department_id, org_level_id)
  select :'t', :'own', id, :'sales', :'l1' from app.roles where tenant_id = :'t' and name = 'Eigenaar';
insert into app.user_roles (tenant_id, user_id, role_id, department_id, org_level_id)
  select :'t', :'con', id, :'sales', :'l4' from app.roles where tenant_id = :'t' and name = 'Bijdrager';
select id as kast from gov_library.level_types where tenant_id = :'t' and position = 2 \gset
select id as boek from gov_library.level_types where tenant_id = :'t' and position = 3 \gset
insert into gov_library.nodes (tenant_id, level_type_id, title, owner_user_id, department_id)
  values (:'t', :'kast', 'Sales', :'own', :'sales') returning id as k \gset
insert into gov_library.nodes (tenant_id, parent_id, level_type_id, title, owner_user_id)
  values (:'t', :'k', :'boek', 'Playbook', :'own') returning id as p \gset
insert into gov_library.node_versions (tenant_id, node_id, version, status, content, created_by) values
  (:'t', :'p', 1, 'superseded', '{"v":1}', :'own'), (:'t', :'p', 2, 'published', '{"v":2}', :'own');
grant usage on schema extensions to nordstyr_user;

select app.set_context(:'t', :'con');
set local role nordstyr_user;
with x as (update gov_library.node_versions set status = 'draft' where node_id = :'p' and version = 2 returning 1)
select is((select count(*) from x), 0::bigint, 'bijdrager kan gepubliceerde versie niet terugzetten naar concept');
reset role;

select app.set_context(:'t', :'own');
set local role nordstyr_user;
select throws_ok(format('update gov_library.node_versions set content = %L where node_id = %L and version = 2', '{"v":"x"}', :'p'),
  '23514', null, 'eigenaar kan gepubliceerde inhoud niet wijzigen');
select throws_ok(format('update gov_library.node_versions set status = %L where node_id = %L and version = 1', 'published', :'p'),
  '23514', null, 'superseded is definitief');
select lives_ok(format('update gov_library.node_versions set reviewed_at = now() where node_id = %L and version = 2', :'p'),
  'eigenaar kan review bevestigen');
select lives_ok(format('update gov_library.node_versions set status = %L where node_id = %L and version = 2', 'superseded', :'p'),
  'gepubliceerd mag naar superseded');
reset role;

-- Eigenaar van alleen een sub-knoop (via eigenaarschap) zonder node.own in de afdeling: niet naar boven.
update gov_library.nodes set owner_user_id = :'con' where id = :'p';
select app.set_context(:'t', :'con');
set local role nordstyr_user;
select throws_ok(format('update gov_library.nodes set parent_id = null, level_type_id = %L, department_id = %L where id = %L', :'kast', :'sales', :'p'),
  '42501', null, 'zonder node.own geen nieuwe bovenste laag');
reset role;
select app.set_context(:'t', :'own');
set local role nordstyr_user;
select lives_ok(format('update gov_library.nodes set parent_id = null, level_type_id = %L, department_id = %L where id = %L', :'kast', :'sales', :'p'),
  'met node.own in de afdeling wel');
reset role;

select * from finish();
rollback;
