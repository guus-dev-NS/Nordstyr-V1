-- Twee tenants; gebruiker van A ziet en raakt nooit iets van B. Zonder context: nul rijen.
begin;
create extension if not exists pgtap with schema extensions;
set search_path = extensions, public;
select plan(16);

select app.create_tenant('Tenant A', 'admin@a.test') as ta \gset
select app.create_tenant('Tenant B', 'admin@b.test') as tb \gset
select id as ua from app.users where tenant_id = :'ta' \gset
select id as ub from app.users where tenant_id = :'tb' \gset

grant usage on schema extensions to nordstyr_user;
do $$ begin
  execute format('grant all on all tables in schema %I to nordstyr_user', pg_my_temp_schema()::regnamespace);
  execute format('grant all on all sequences in schema %I to nordstyr_user', pg_my_temp_schema()::regnamespace);
end $$;

-- Zonder context
set local role nordstyr_user;
select is((select count(*) from app.tenants), 0::bigint, 'zonder context: geen tenants');
select is((select count(*) from app.users),   0::bigint, 'zonder context: geen gebruikers');
select is((select count(*) from app.roles),   0::bigint, 'zonder context: geen rollen');
reset role;

-- Context A
select app.set_context(:'ta', :'ua');
set local role nordstyr_user;
select is((select count(*) from app.tenants), 1::bigint, 'A ziet alleen eigen tenant');
select is((select count(*) from app.users where tenant_id <> :'ta'),            0::bigint, 'geen gebruikers van B');
select is((select count(*) from app.roles where tenant_id <> :'ta'),            0::bigint, 'geen rollen van B');
select is((select count(*) from app.role_permissions where tenant_id <> :'ta'), 0::bigint, 'geen rol-rechten van B');
select is((select count(*) from app.departments where tenant_id <> :'ta'),      0::bigint, 'geen afdelingen van B');
select is((select count(*) from app.org_levels where tenant_id <> :'ta'),       0::bigint, 'geen niveaus van B');
select is((select count(*) from app.user_roles where tenant_id <> :'ta'),       0::bigint, 'geen toewijzingen van B');
select is((select count(*) from app.audit_log where tenant_id <> :'ta'),        0::bigint, 'geen audit van B');
select ok((select count(*) from app.roles) = 4, 'A ziet zijn eigen 4 startrollen');

select throws_ok(
  format('insert into app.roles (tenant_id, name) values (%L, %L)', :'tb', 'Inbreker'),
  '42501', null, 'A kan geen rol in B aanmaken');
update app.roles set name = name || ' x' where tenant_id = :'tb';
reset role;
select is((select count(*) from app.roles where tenant_id = :'tb' and name like '% x'), 0::bigint,
  'A kan rollen van B niet wijzigen');

select throws_ok(
  format('select app.set_context(%L, %L)', :'ta', :'ub'),
  '42501', 'invalid tenant context', 'context met gebruiker van andere tenant wordt geweigerd');
select throws_ok(
  format('select app.set_context(%L, %L)', :'tb', gen_random_uuid()),
  '42501', 'invalid tenant context', 'context met onbekende gebruiker wordt geweigerd');

select * from finish();
rollback;
