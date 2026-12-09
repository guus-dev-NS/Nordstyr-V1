-- Bron van een import: bijdrager legt vast, eigenaar en uploader lezen, lezer en andere tenant niet; onveranderlijk.
begin;
create extension if not exists pgtap with schema extensions;
set search_path = extensions, public;
select plan(8);

select app.create_tenant('Acme', 'admin@acme.test') as t \gset
select app.create_tenant('Other', 'admin@other.test') as t2 \gset
select id as oth from app.users where tenant_id = :'t2' \gset
select id as root from app.departments where tenant_id = :'t' and parent_id is null \gset
select id as l1 from app.org_levels where tenant_id = :'t' and rank = 1 \gset
select id as l4 from app.org_levels where tenant_id = :'t' and rank = 4 \gset
insert into app.users (tenant_id, email) values (:'t', 'eigenaar@acme.test') returning id as own \gset
insert into app.users (tenant_id, email) values (:'t', 'bijdrager@acme.test') returning id as con \gset
insert into app.users (tenant_id, email) values (:'t', 'lezer@acme.test') returning id as rdr \gset
insert into app.user_roles (tenant_id, user_id, role_id, department_id, org_level_id)
  select :'t', :'own', id, :'root', :'l1' from app.roles where tenant_id = :'t' and name = 'Eigenaar';
insert into app.user_roles (tenant_id, user_id, role_id, department_id, org_level_id)
  select :'t', :'con', id, :'root', :'l4' from app.roles where tenant_id = :'t' and name = 'Bijdrager';
insert into app.user_roles (tenant_id, user_id, role_id, department_id, org_level_id)
  select :'t', :'rdr', id, :'root', :'l4' from app.roles where tenant_id = :'t' and name = 'Lezer';
insert into gov_library.level_types (tenant_id, name, position) values (:'t', 'Kast', 1) returning id as kast \gset
insert into gov_library.nodes (tenant_id, level_type_id, title, owner_user_id, department_id)
  values (:'t', :'kast', 'Support', :'own', :'root') returning id as k \gset
insert into gov_library.node_versions (tenant_id, node_id, version, status, content, created_by)
  values (:'t', :'k', 1, 'proposed', '{"text":"a"}', :'con');
grant usage on schema extensions to nordstyr_user;
\set sha aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa

select app.set_context(:'t', :'rdr');
set local role nordstyr_user;
select throws_ok(format($$insert into gov_library.version_sources (tenant_id, node_id, version, file_name, size_bytes, sha256, storage_path, created_by)
  values (%L, %L, 1, 'x.docx', 1, %L, %L, %L)$$, :'t', :'k', :'sha', :'t' || '/x', :'rdr'), '42501', null, 'lezer kan geen bron vastleggen');
reset role;

select app.set_context(:'t', :'con');
set local role nordstyr_user;
select throws_ok(format($$insert into gov_library.version_sources (tenant_id, node_id, version, file_name, size_bytes, sha256, storage_path, created_by)
  values (%L, %L, 1, 'x.docx', 1, %L, 'ander/pad', %L)$$, :'t', :'k', :'sha', :'con'), '23514', null, 'opslagpad buiten eigen tenantprefix geweigerd');
select lives_ok(format($$insert into gov_library.version_sources (tenant_id, node_id, version, file_name, size_bytes, sha256, storage_path, created_by)
  values (%L, %L, 1, 'x.docx', 1, %L, %L, %L)$$, :'t', :'k', :'sha', :'t' || '/x', :'con'), 'bijdrager legt bron vast');
select is((select count(*)::int from gov_library.version_sources), 1, 'uploader ziet eigen bron');
select throws_ok($$update gov_library.version_sources set file_name = 'y'$$, '42501', null, 'bron is niet te wijzigen');
reset role;

select app.set_context(:'t', :'own');
set local role nordstyr_user;
select is((select count(*)::int from gov_library.version_sources), 1, 'eigenaar ziet de bron');
reset role;

select app.set_context(:'t', :'rdr');
set local role nordstyr_user;
select is((select count(*)::int from gov_library.version_sources), 0, 'lezer ziet geen bron');
reset role;

select app.set_context(:'t2', :'oth');
set local role nordstyr_user;
select is((select count(*)::int from gov_library.version_sources), 0, 'andere tenant ziet niets');
reset role;

select * from finish();
rollback;
