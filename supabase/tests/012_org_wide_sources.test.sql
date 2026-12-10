-- Organisatiebrede kennis: alleen access.manage zet het aan; iedereen met leesrecht leest mee, over afdelingen heen.
-- Externe bronnen: lezer ziet de verwijzing, alleen eigenaar legt vast, andere tenant niets.
begin;
create extension if not exists pgtap with schema extensions;
set search_path = extensions, public;
select plan(13);

select app.create_tenant('Acme', 'admin@acme.test') as t \gset
select app.create_tenant('Other', 'admin@other.test') as t2 \gset
select id as oth from app.users where tenant_id = :'t2' \gset
select id as adm from app.users where tenant_id = :'t' \gset
select id as root from app.departments where tenant_id = :'t' and parent_id is null \gset
insert into app.departments (tenant_id, name, parent_id) values (:'t', 'Sales', :'root') returning id as sales \gset
insert into app.departments (tenant_id, name, parent_id) values (:'t', 'HR', :'root') returning id as hr \gset
select id as l4 from app.org_levels where tenant_id = :'t' and rank = 4 \gset
select id as l1 from app.org_levels where tenant_id = :'t' and rank = 1 \gset
insert into app.users (tenant_id, email) values (:'t', 'lezer@acme.test') returning id as rdr \gset
insert into app.users (tenant_id, email) values (:'t', 'hr@acme.test') returning id as hro \gset
insert into app.user_roles (tenant_id, user_id, role_id, department_id, org_level_id)
  select :'t', :'rdr', id, :'sales', :'l4' from app.roles where tenant_id = :'t' and name = 'Lezer';
insert into app.user_roles (tenant_id, user_id, role_id, department_id, org_level_id)
  select :'t', :'hro', id, :'hr', :'l1' from app.roles where tenant_id = :'t' and name = 'Eigenaar';
insert into gov_library.level_types (tenant_id, name, position) values (:'t', 'Kast', 1), (:'t', 'Boek', 2);
select id as kast from gov_library.level_types where tenant_id = :'t' and position = 1 \gset
select id as boek from gov_library.level_types where tenant_id = :'t' and position = 2 \gset
grant usage on schema extensions to nordstyr_user;

-- Eigenaar van een afdeling kan geen organisatiebrede kast maken
select app.set_context(:'t', :'hro');
set local role nordstyr_user;
select throws_ok(format($$insert into gov_library.nodes (tenant_id, level_type_id, title, owner_user_id, org_wide)
  values (%L, %L, 'Eigen beleid', %L, true)$$, :'t', :'kast', :'hro'), '42501', null, 'eigenaar zonder access.manage maakt geen organisatiebrede kast');
insert into gov_library.nodes (tenant_id, level_type_id, title, owner_user_id, department_id)
  values (:'t', :'kast', 'HR intern', :'hro', :'hr') returning id as hrk \gset
select throws_ok(format($$update gov_library.nodes set org_wide = true, department_id = null where id = %L$$, :'hrk'),
  '42501', null, 'eigenaar zet een eigen kast niet organisatiebreed');
reset role;

-- Beheerder maakt de organisatiebrede kast, met een boek per onderwerp en een eigen eigenaar
select app.set_context(:'t', :'adm');
set local role nordstyr_user;
select lives_ok(format($$insert into gov_library.nodes (tenant_id, level_type_id, title, owner_user_id, org_wide)
  values (%L, %L, 'Organisatiebreed', %L, true)$$, :'t', :'kast', :'adm'), 'beheerder maakt organisatiebrede kast zonder afdeling');
select id as ow from gov_library.nodes where title = 'Organisatiebreed' \gset
insert into gov_library.nodes (tenant_id, parent_id, level_type_id, title, owner_user_id)
  values (:'t', :'ow', :'boek', 'HR-beleid', :'adm') returning id as hrb \gset
insert into gov_library.nodes (tenant_id, parent_id, level_type_id, title, owner_user_id, inherit)
  values (:'t', :'ow', :'boek', 'Vertrouwelijk', :'adm', false) returning id as conf \gset
select throws_ok(format($$update gov_library.nodes set org_wide = true where id = %L$$, :'hrb'), '23514', null,
  'alleen de bovenste laag kan organisatiebreed zijn');
update gov_library.nodes set owner_user_id = :'hro' where id = :'hrb';
reset role;

select app.set_context(:'t', :'rdr');
set local role nordstyr_user;
select ok(gov_library.can(:'ow', 'read') and gov_library.can(:'hrb', 'read'), 'lezer uit Sales leest organisatiebrede kennis');
select ok(not gov_library.can(:'hrb', 'contribute'), 'lezer draagt niet bij');
select ok(not gov_library.can(:'conf', 'read'), 'inherit=false begrenst organisatiebreed lezen');
select ok(not gov_library.can(:'hrk', 'read'), 'gewone HR-kast blijft binnen HR');
reset role;

select app.set_context(:'t', :'hro');
set local role nordstyr_user;
select ok(gov_library.can(:'hrb', 'own'), 'onderwerp-eigenaar beheert eigen boek');
select lives_ok(format($$insert into gov_library.node_sources (tenant_id, node_id, adapter, system, label, ref, created_by)
  values (%L, %L, 'link', 'Personio', 'Verlofregeling', 'https://example.test/verlof', %L)$$, :'t', :'hrb', :'hro'), 'eigenaar legt externe bron vast');
reset role;

select app.set_context(:'t', :'rdr');
set local role nordstyr_user;
select is((select count(*) from gov_library.node_sources where node_id = :'hrb'), 1::bigint, 'lezer ziet de bronverwijzing');
select throws_ok(format($$insert into gov_library.node_sources (tenant_id, node_id, adapter, system, label, ref, created_by)
  values (%L, %L, 'link', 'X', 'Y', 'https://x.test', %L)$$, :'t', :'hrb', :'rdr'), '42501', null, 'lezer legt geen bron vast');
reset role;

select app.set_context(:'t2', :'oth');
set local role nordstyr_user;
select is((select count(*) from gov_library.node_sources), 0::bigint, 'andere tenant ziet geen bronnen');
reset role;

select * from finish();
rollback;
