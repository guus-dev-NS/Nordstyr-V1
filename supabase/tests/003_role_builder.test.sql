-- Rollenbouwer: eigen rollen, scopes per afdeling(sboom), beheerrechten, systeemrollen, audit.
begin;
create extension if not exists pgtap with schema extensions;
set search_path = extensions, public;
select plan(22);

select app.create_tenant('Acme', 'admin@acme.test') as t \gset
select id as admin from app.users where tenant_id = :'t' \gset
select id as root from app.departments where tenant_id = :'t' and parent_id is null \gset
select id as lvl_mgmt from app.org_levels where tenant_id = :'t' and rank = 2 \gset
select id as lvl_emp  from app.org_levels where tenant_id = :'t' and rank = 4 \gset
select id as lezer from app.roles where tenant_id = :'t' and name = 'Lezer' \gset
select id as tb_role from app.roles where tenant_id = :'t' and name = 'Tenantbeheerder' \gset

grant usage on schema extensions to nordstyr_user;
do $$ begin
  execute format('grant all on all tables in schema %I to nordstyr_user', pg_my_temp_schema()::regnamespace);
  execute format('grant all on all sequences in schema %I to nordstyr_user', pg_my_temp_schema()::regnamespace);
end $$;

-- Beheerder richt de organisatie in
select app.set_context(:'t', :'admin');
set local role nordstyr_user;
insert into app.departments (tenant_id, parent_id, name) values (:'t', :'root', 'Sales') returning id as sales \gset
insert into app.departments (tenant_id, parent_id, name) values (:'t', :'sales', 'Sales NL') returning id as sales_nl \gset
insert into app.departments (tenant_id, parent_id, name) values (:'t', :'root', 'Support') returning id as support \gset
insert into app.users (tenant_id, email) values (:'t', 'teamlead@acme.test') returning id as lead \gset
insert into app.users (tenant_id, email) values (:'t', 'lezer@acme.test') returning id as reader \gset
insert into app.roles (tenant_id, name) values (:'t', 'Teamlead') returning id as tl \gset
insert into app.role_permissions (tenant_id, role_id, permission_code, scope) values
  (:'t', :'tl', 'proposal.approve', 'department_tree'),
  (:'t', :'tl', 'node.contribute',  'own_department');
insert into app.user_roles (tenant_id, user_id, role_id, department_id, org_level_id)
  values (:'t', :'lead', :'tl', :'sales', :'lvl_mgmt');
insert into app.user_roles (tenant_id, user_id, role_id, department_id, org_level_id)
  values (:'t', :'reader', :'lezer', :'support', :'lvl_emp');

select ok(app.has_permission('access.manage'), 'beheerder heeft access.manage organisatiebreed');
select ok(not app.has_permission('node.read', :'root'), 'beheerder is niet automatisch lezer');
select ok((select count(*) from app.audit_log where object_table = 'app.roles' and actor_user_id = :'admin') >= 1,
  'aanmaken rol staat in audit-log met actor');
select throws_ok(format('delete from app.roles where id = %L', :'tb_role'), '42501', 'system role cannot be deleted',
  'systeemrol niet te verwijderen');
select throws_ok(format('update app.departments set parent_id = %L where id = %L', :'sales_nl', :'sales'), '23514', null,
  'cyclus in afdelingsboom geweigerd');
insert into app.roles (tenant_id, name) values (:'t', 'Tijdelijk') returning id as tmp \gset
select lives_ok(format('delete from app.roles where id = %L', :'tmp'), 'eigen rol wel te verwijderen');
reset role;

-- Teamlead in Sales: department_tree en own_department
select app.set_context(:'t', :'lead');
set local role nordstyr_user;
select ok(app.has_permission('proposal.approve', :'sales'),       'teamlead: approve in eigen afdeling');
select ok(app.has_permission('proposal.approve', :'sales_nl'),    'teamlead: approve in sub-afdeling');
select ok(not app.has_permission('proposal.approve', :'support'), 'teamlead: geen approve in andere afdeling');
select ok(not app.has_permission('proposal.approve'),             'teamlead: geen organisatiebreed recht');
select ok(app.has_permission('node.contribute', :'sales'),        'own_department: eigen afdeling ja');
select ok(not app.has_permission('node.contribute', :'sales_nl'), 'own_department: sub-afdeling nee');
select ok(not app.has_permission('access.manage'),                'teamlead: geen access.manage');
select is((select count(*) from app.audit_log), 0::bigint,        'teamlead ziet geen audit-log');
reset role;

-- Lezer: kan niets beheren en zichzelf geen rechten geven
select app.set_context(:'t', :'reader');
set local role nordstyr_user;
select ok(app.has_permission('node.read', :'support'), 'lezer: node.read in eigen afdeling');
select throws_ok(format('insert into app.roles (tenant_id, name) values (%L, %L)', :'t', 'Hack'), '42501', null,
  'lezer kan geen rol aanmaken');
select throws_ok(format('insert into app.user_roles (tenant_id, user_id, role_id) values (%L, %L, %L)', :'t', :'reader', :'tb_role'),
  '42501', null, 'lezer kan zichzelf geen beheerrol geven');
select throws_ok(format('insert into app.role_permissions (tenant_id, role_id, permission_code, scope) values (%L, %L, %L, %L)',
  :'t', :'lezer', 'access.manage', 'organization'), '42501', null, 'lezer kan rol geen rechten bijgeven');
update app.users set status = 'deactivated' where id = :'admin';
select is((select count(*) from app.permissions), 11::bigint, 'rechtencatalogus is leesbaar');
reset role;
select is((select status from app.users where id = :'admin'), 'active', 'lezer kan gebruikers niet wijzigen');

-- Audit-log is append-only, ook voor de eigenaar
select throws_ok('update app.audit_log set action = ''x''', '42501', 'audit_log is append-only', 'audit-log: geen update');
select throws_ok('delete from app.audit_log', '42501', 'audit_log is append-only', 'audit-log: geen delete');

select * from finish();
rollback;
