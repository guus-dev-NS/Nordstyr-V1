-- Structuur verwijderen met doorschuiven (besluit 10 dec): afdeling, niveau en laag kunnen weg,
-- wat eraan hangt schuift naar de veilige kant; het laatste stuk kan weg zodra er niets meer aan hangt.
begin;
create extension if not exists pgtap with schema extensions;
set search_path = extensions, public;
select plan(16);

select app.create_tenant('Acme', 'admin@acme.test') as t \gset
select id as adm from app.users where tenant_id = :'t' and email = 'admin@acme.test' \gset
select id as root from app.departments where tenant_id = :'t' and parent_id is null \gset
select id as l1 from app.org_levels where tenant_id = :'t' and rank = 1 \gset
select id as l2 from app.org_levels where tenant_id = :'t' and rank = 2 \gset
select id as l3 from app.org_levels where tenant_id = :'t' and rank = 3 \gset
insert into app.departments (tenant_id, parent_id, name) values (:'t', :'root', 'Sales') returning id as sales \gset
insert into app.departments (tenant_id, parent_id, name) values (:'t', :'sales', 'Sales NL') returning id as nl \gset
insert into app.users (tenant_id, email) values (:'t', 'eigenaar@acme.test') returning id as own \gset
insert into app.users (tenant_id, email) values (:'t', 'lezer@acme.test') returning id as lez \gset
insert into app.user_roles (tenant_id, user_id, role_id, department_id, org_level_id)
  select :'t', :'own', id, :'sales', :'l1' from app.roles where tenant_id = :'t' and name = 'Eigenaar';
insert into app.user_roles (tenant_id, user_id, role_id, department_id, org_level_id)
  select :'t', :'lez', id, :'root', :'l2' from app.roles where tenant_id = :'t' and name = 'Lezer';
insert into gov_library.level_types (tenant_id, name, position) values (:'t', 'Kast', 1) returning id as kast \gset
insert into gov_library.level_types (tenant_id, name, position) values (:'t', 'Boek', 2) returning id as boek \gset
insert into gov_library.nodes (tenant_id, level_type_id, title, owner_user_id, department_id)
  values (:'t', :'kast', 'Sales', :'own', :'sales') returning id as k \gset
insert into gov_library.nodes (tenant_id, parent_id, level_type_id, title, owner_user_id, org_level_id)
  values (:'t', :'k', :'boek', 'Playbook', :'own', :'l2') returning id as p \gset
insert into gov_library.grants (tenant_id, node_id, subject_type, subject_id, permission)
  values (:'t', :'k', 'department', :'sales', 'read');
grant usage on schema extensions to nordstyr_user;

-- Zonder access.manage: niets weg (RLS).
select app.set_context(:'t', :'lez');
set local role nordstyr_user;
with x as (delete from app.departments where id = :'sales' returning 1)
select is((select count(*) from x), 0::bigint, 'zonder access.manage geen afdeling verwijderen');
reset role;

select app.set_context(:'t', :'adm');
set local role nordstyr_user;
select lives_ok(format('delete from app.departments where id = %L', :'sales'), 'beheerder verwijdert afdeling met inhoud');
reset role;
select is((select parent_id from app.departments where id = :'nl'), :'root'::uuid, 'sub-afdeling schuift naar bovenliggende');
select is((select department_id from gov_library.nodes where id = :'k'), :'root'::uuid, 'bibliotheekitem schuift naar bovenliggende afdeling');
select is((select count(*) from app.user_roles where user_id = :'own'), 0::bigint, 'toewijzing in de afdeling vervalt');
select is((select count(*) from gov_library.grants where subject_id = :'sales'), 0::bigint, 'grant op de afdeling vervalt');

select app.set_context(:'t', :'adm');
set local role nordstyr_user;
select lives_ok(format('delete from app.org_levels where id = %L', :'l2'), 'niveau in gebruik verwijderen');
reset role;
select is((select org_level_id from app.user_roles where user_id = :'lez'), :'l3'::uuid, 'persoon schuift naar lager niveau (minder zicht)');
select is((select org_level_id from gov_library.nodes where id = :'p'), :'l1'::uuid, 'item schuift naar hoger niveau (minder zichtbaar)');

select app.set_context(:'t', :'adm');
set local role nordstyr_user;
select lives_ok(format('delete from gov_library.level_types where id = %L', :'boek'), 'laag in gebruik verwijderen');
reset role;
select is((select level_type_id from gov_library.nodes where id = :'p'), :'kast'::uuid, 'item schuift naar de laag erboven');

select app.set_context(:'t', :'adm');
set local role nordstyr_user;
select throws_ok(format('delete from gov_library.level_types where id = %L', :'kast'), '23503', null, 'laatste laag niet zolang er items zijn');
select throws_ok(format('delete from app.departments where id = %L', :'root'), '23503', null, 'hoofdafdeling niet zolang er sub-afdelingen zijn');
reset role;
delete from app.departments where id = :'nl';
select app.set_context(:'t', :'adm');
set local role nordstyr_user;
select throws_ok(format('delete from app.departments where id = %L', :'root'), '23503', null, 'hoofdafdeling niet zolang er items of toewijzingen zijn');
reset role;

-- Als er niets meer aan hangt, kan ook het laatste stuk weg.
delete from gov_library.nodes where tenant_id = :'t';
update app.user_roles set department_id = null where tenant_id = :'t';
select app.set_context(:'t', :'adm');
set local role nordstyr_user;
select lives_ok(format('delete from app.departments where id = %L; delete from gov_library.level_types where id = %L', :'root', :'kast'),
  'hoofdafdeling en laatste laag weg als er niets meer aan hangt');
reset role;
select is((select count(*) from app.departments where tenant_id = :'t') + (select count(*) from gov_library.level_types where tenant_id = :'t'),
  0::bigint, 'alles is echt weg');

select * from finish();
rollback;
