-- Bibliotheek: zichtbaarheid via afdeling + niveau, overerving, toekenningen, eigenaarschap, versies.
begin;
create extension if not exists pgtap with schema extensions;
set search_path = extensions, public;
select plan(24);

select app.create_tenant('Acme', 'admin@acme.test') as t \gset
select id as admin from app.users where tenant_id = :'t' \gset
select id as root from app.departments where tenant_id = :'t' and parent_id is null \gset
select id as l1 from app.org_levels where tenant_id = :'t' and rank = 1 \gset
select id as l2 from app.org_levels where tenant_id = :'t' and rank = 2 \gset
select id as l4 from app.org_levels where tenant_id = :'t' and rank = 4 \gset
select id as lezer from app.roles where tenant_id = :'t' and name = 'Lezer' \gset
select id as eigenaar from app.roles where tenant_id = :'t' and name = 'Eigenaar' \gset

grant usage on schema extensions to nordstyr_user;
do $$ begin
  execute format('grant all on all tables in schema %I to nordstyr_user', pg_my_temp_schema()::regnamespace);
  execute format('grant all on all sequences in schema %I to nordstyr_user', pg_my_temp_schema()::regnamespace);
end $$;

-- Organisatie inrichten als beheerder
select app.set_context(:'t', :'admin');
set local role nordstyr_user;
insert into app.departments (tenant_id, parent_id, name) values (:'t', :'root', 'Sales')    returning id as sales \gset
insert into app.departments (tenant_id, parent_id, name) values (:'t', :'sales', 'Sales NL') returning id as sales_nl \gset
insert into app.departments (tenant_id, parent_id, name) values (:'t', :'root', 'HR')       returning id as hr \gset
insert into app.users (tenant_id, email) values (:'t', 'ceo@acme.test')      returning id as ceo \gset
insert into app.users (tenant_id, email) values (:'t', 'salesmgr@acme.test') returning id as smgr \gset
insert into app.users (tenant_id, email) values (:'t', 'salesrep@acme.test') returning id as srep \gset
insert into app.users (tenant_id, email) values (:'t', 'nlrep@acme.test')    returning id as nlrep \gset
insert into app.users (tenant_id, email) values (:'t', 'hrmgr@acme.test')    returning id as hmgr \gset
insert into app.users (tenant_id, email) values (:'t', 'hrrep@acme.test')    returning id as hrep \gset
insert into app.user_roles (tenant_id, user_id, role_id, department_id, org_level_id) values
  (:'t', :'ceo',  :'lezer',    :'root',     :'l1'),
  (:'t', :'smgr', :'eigenaar', :'sales',    :'l2'),
  (:'t', :'srep', :'lezer',    :'sales',    :'l4'),
  (:'t', :'nlrep', :'lezer',   :'sales_nl', :'l4'),
  (:'t', :'hmgr', :'eigenaar', :'hr',       :'l2'),
  (:'t', :'hrep', :'lezer',    :'hr',       :'l4');
insert into gov_library.level_types (tenant_id, name, position) values (:'t', 'Kast', 1) returning id as kast \gset
insert into gov_library.level_types (tenant_id, name, position) values (:'t', 'Boek', 2) returning id as boek \gset
select throws_ok(format('insert into gov_library.nodes (tenant_id, level_type_id, title, owner_user_id, department_id) values (%L, %L, %L, %L, %L)',
  :'t', :'kast', 'Admin-kast', :'admin', :'sales'), '42501', null, 'beheerder zonder node.own kan geen kast maken');
reset role;

-- Salesmanager bouwt de Sales-kast
select app.set_context(:'t', :'smgr');
set local role nordstyr_user;
insert into gov_library.nodes (tenant_id, level_type_id, title, owner_user_id, department_id)
  values (:'t', :'kast', 'Sales', :'smgr', :'sales') returning id as k_sales \gset
insert into gov_library.nodes (tenant_id, parent_id, level_type_id, title, owner_user_id, org_level_id)
  values (:'t', :'k_sales', :'boek', 'Playbook', :'smgr', :'l4') returning id as b_play \gset
insert into gov_library.nodes (tenant_id, parent_id, level_type_id, title, owner_user_id, org_level_id)
  values (:'t', :'k_sales', :'boek', 'Commissies', :'smgr', :'l2') returning id as b_comm \gset
insert into gov_library.node_versions (tenant_id, node_id, version, status, content, created_by)
  values (:'t', :'b_play', 1, 'published', '{"stappen": []}', :'smgr');
insert into gov_library.node_versions (tenant_id, node_id, version, status, content, created_by)
  values (:'t', :'b_play', 2, 'draft', '{"stappen": [1]}', :'smgr');
insert into gov_library.grants (tenant_id, node_id, subject_type, subject_id, permission)
  values (:'t', :'b_play', 'user', :'hrep', 'read');
insert into gov_library.grants (tenant_id, node_id, subject_type, subject_id, min_level_rank, permission)
  values (:'t', :'k_sales', 'department', :'hr', 2, 'read');
select is((select count(*) from gov_library.nodes), 3::bigint, 'salesmanager ziet zijn 3 knopen');
select ok(gov_library.can(:'b_play', 'own'), 'eigenaar van de kast is eigenaar van het boek');
reset role;

-- HR-manager: afgeschermd dossier, alleen op eigen niveau
select app.set_context(:'t', :'hmgr');
set local role nordstyr_user;
insert into gov_library.nodes (tenant_id, level_type_id, title, owner_user_id, department_id)
  values (:'t', :'kast', 'HR', :'hmgr', :'hr') returning id as k_hr \gset
insert into gov_library.nodes (tenant_id, parent_id, level_type_id, title, owner_user_id, org_level_id, inherit, visible_upward)
  values (:'t', :'k_hr', :'boek', 'Dossiers', :'hmgr', :'l2', false, false) returning id as b_dos \gset
select ok((select count(*) from gov_library.nodes where title = 'Sales') = 1, 'HR-manager ziet Sales-kast via afdelingstoekenning vanaf niveau 2');
select ok((select count(*) from gov_library.nodes where title = 'Playbook') = 1, 'toekenning op kast erft naar boek');
select ok((select count(*) from gov_library.nodes where title = 'Dossiers') = 1, 'HR-manager ziet eigen dossiers');
reset role;

-- Salesrep (Sales, werknemer)
select app.set_context(:'t', :'srep');
set local role nordstyr_user;
select ok((select count(*) from gov_library.nodes where title = 'Playbook') = 1,   'salesrep ziet boek op eigen niveau in eigen afdeling');
select is((select count(*) from gov_library.nodes where title = 'Commissies'), 0::bigint, 'salesrep ziet managementboek niet');
select is((select count(*) from gov_library.nodes where title in ('HR', 'Dossiers')), 0::bigint, 'salesrep ziet HR niet');
select is((select count(*) from gov_library.node_versions), 1::bigint, 'lezer ziet alleen de gepubliceerde versie');
select throws_ok(format('insert into gov_library.node_versions (tenant_id, node_id, version, created_by) values (%L, %L, 3, %L)', :'t', :'b_play', :'srep'),
  '42501', null, 'lezer kan geen voorstel/versie maken');
select is((select count(*) from gov_library.nodes where id = :'b_comm'), 0::bigint, 'onzichtbaar op ID = niet gevonden (404)');
reset role;

-- Medewerker in sub-afdeling Sales NL ziet ook bovenliggende afdeling, alleen lezen (besluit 3 dec)
select app.set_context(:'t', :'nlrep');
set local role nordstyr_user;
select ok((select count(*) from gov_library.nodes where title = 'Playbook') = 1, 'sub-afdeling ziet content van bovenliggende afdeling');
select ok(not gov_library.can(:'b_play', 'contribute') and (select count(*) from gov_library.nodes where title = 'Commissies') = 0, 'bovenliggend: alleen lezen en niveau blijft gelden');
reset role;

-- CEO (C-level, hoofdafdeling)
select app.set_context(:'t', :'ceo');
set local role nordstyr_user;
select ok((select count(*) from gov_library.nodes where title in ('Sales', 'Playbook', 'Commissies', 'HR')) = 4, 'C-level ziet alles onder de eigen afdeling');
select is((select count(*) from gov_library.nodes where title = 'Dossiers'), 0::bigint, 'C-level ziet dossier met visible_upward=false niet');
reset role;

-- HR-medewerker
select app.set_context(:'t', :'hrep');
set local role nordstyr_user;
select ok((select count(*) from gov_library.nodes where title = 'Playbook') = 1, 'expliciete toekenning aan gebruiker werkt');
select is((select count(*) from gov_library.nodes where title = 'Sales'), 0::bigint, 'afdelingstoekenning vanaf niveau 2 geldt niet voor werknemer');
select is((select count(*) from gov_library.nodes where title = 'Dossiers'), 0::bigint, 'werknemer ziet dossiers van managementniveau niet');
select ok(not gov_library.can(:'b_play', 'contribute'), 'toekenning lezen geeft geen bijdragen');
reset role;

-- Beheerder is geen lezer
select app.set_context(:'t', :'admin');
set local role nordstyr_user;
select is((select count(*) from gov_library.nodes), 0::bigint, 'beheerder ziet geen content zonder toekenning');
select ok((select count(*) from gov_library.effective_access) > 0, 'beheerder kan wie-ziet-wat inzien');
reset role;

-- Recht intrekken werkt direct door
select app.set_context(:'t', :'smgr');
set local role nordstyr_user;
delete from gov_library.grants where subject_id = :'hrep';
reset role;
select app.set_context(:'t', :'hrep');
set local role nordstyr_user;
select is((select count(*) from gov_library.nodes where title = 'Playbook'), 0::bigint, 'na intrekken toekenning is boek weg');
reset role;

-- Gebruiker gedeactiveerd = geen toegang meer
update app.users set status = 'deactivated' where id = :'srep';
select is((select count(*) from gov_library.effective_access where user_id = :'srep'), 0::bigint, 'gedeactiveerde gebruiker heeft geen rechten');

select * from finish();
rollback;
