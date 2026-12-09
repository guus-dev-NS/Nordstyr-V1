-- Voorstellen: bijdrager dient in maar kan niet afwijzen of publiceren; eigenaar wijst af met reden; afgewezen is definitief.
begin;
create extension if not exists pgtap with schema extensions;
set search_path = extensions, public;
select plan(6);

select app.create_tenant('Acme', 'admin@acme.test') as t \gset
select id as root from app.departments where tenant_id = :'t' and parent_id is null \gset
select id as l1 from app.org_levels where tenant_id = :'t' and rank = 1 \gset
select id as l4 from app.org_levels where tenant_id = :'t' and rank = 4 \gset
insert into app.users (tenant_id, email) values (:'t', 'eigenaar@acme.test') returning id as own \gset
insert into app.users (tenant_id, email) values (:'t', 'bijdrager@acme.test') returning id as con \gset
insert into app.user_roles (tenant_id, user_id, role_id, department_id, org_level_id)
  select :'t', :'own', id, :'root', :'l1' from app.roles where tenant_id = :'t' and name = 'Eigenaar';
insert into app.user_roles (tenant_id, user_id, role_id, department_id, org_level_id)
  select :'t', :'con', id, :'root', :'l4' from app.roles where tenant_id = :'t' and name = 'Bijdrager';
insert into gov_library.level_types (tenant_id, name, position) values (:'t', 'Kast', 1) returning id as kast \gset
insert into gov_library.nodes (tenant_id, level_type_id, title, owner_user_id, department_id)
  values (:'t', :'kast', 'Support', :'own', :'root') returning id as k \gset
grant usage on schema extensions to nordstyr_user;

select app.set_context(:'t', :'con');
set local role nordstyr_user;
select lives_ok(format($$insert into gov_library.node_versions (tenant_id, node_id, version, status, content, created_by, note)
  values (%L, %L, 1, 'proposed', '{"text":"a"}', %L, 'eerste opzet')$$, :'t', :'k', :'con'), 'bijdrager dient voorstel in met toelichting');
select throws_ok(format($$update gov_library.node_versions set status = 'rejected' where node_id = %L and version = 1$$, :'k'),
  '42501', null, 'bijdrager kan niet afwijzen');
reset role;

select app.set_context(:'t', :'own');
set local role nordstyr_user;
select lives_ok(format($$update gov_library.node_versions set status = 'rejected', review_note = 'te vaag'
  where node_id = %L and version = 1$$, :'k'), 'eigenaar wijst af met reden');
select throws_ok(format($$update gov_library.node_versions set status = 'published' where node_id = %L and version = 1$$, :'k'),
  '23514', null, 'afgewezen is definitief');
select lives_ok(format($$insert into gov_library.node_versions (tenant_id, node_id, version, status, content, created_by)
  values (%L, %L, 2, 'draft', '{"text":"b"}', %L)$$, :'t', :'k', :'own'), 'eigenaar maakt concept');
select throws_ok(format($$update gov_library.node_versions set status = 'rejected' where node_id = %L and version = 2$$, :'k'),
  '23514', null, 'alleen een voorstel kan worden afgewezen');
reset role;

select * from finish();
rollback;
