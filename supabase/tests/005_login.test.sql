-- Login: tenant via IdP-claim, koppelen van bestaande gebruiker, JIT zonder rol, weigeren onbekend/inactief.
begin;
create extension if not exists pgtap with schema extensions;
set search_path = extensions, public;
select plan(10);

-- auth.identities: op Supabase van de Auth-service; lokaal/CI een stub uit scripts/db-test.sh.

select app.create_tenant('Acme', 'ADMIN@acme.test', null, 'entra', 'tid-acme') as t \gset
select app.create_tenant('Globex', 'admin@globex.test', null, 'google', 'globex.test') as g \gset
select id as admin from app.users where tenant_id = :'t' \gset

select gen_random_uuid() as a1 \gset
select gen_random_uuid() as a2 \gset
select gen_random_uuid() as a3 \gset
select gen_random_uuid() as a4 \gset
insert into auth.identities values
  (:'a1', 'azure',  '{"sub":"ms-1","email":"admin@acme.test","custom_claims":{"tid":"tid-acme"}}', now()),
  (:'a2', 'azure',  '{"sub":"ms-2","email":"nieuw@acme.test","name":"Nieuw","custom_claims":{"tid":"tid-acme"}}', now()),
  (:'a3', 'azure',  '{"sub":"ms-3","email":"x@other.test","custom_claims":{"tid":"tid-onbekend"}}', now()),
  (:'a4', 'google', '{"sub":"g-1","email":"admin@globex.test","hd":"globex.test"}', now());

select is((select user_id from app.resolve_login(:'a1')), :'admin'::uuid, 'eerste beheerder wordt via IdP-tenant en e-mail gekoppeld');
select is((select auth_user_id from app.users where id = :'admin'), :'a1'::uuid, 'auth-koppeling opgeslagen');
select is((select tenant_id from app.resolve_login(:'a2')), :'t'::uuid, 'nieuwe gebruiker landt in tenant van zijn Entra-tid');
select is((select count(*) from app.user_roles ur join app.users u on u.id = ur.user_id where u.auth_user_id = :'a2'), 0::bigint,
  'just-in-time gebruiker krijgt geen rol');
select throws_ok(format('select * from app.resolve_login(%L)', :'a3'), '42501', 'no organisation for this login',
  'onbekende Entra-tenant geweigerd');
select is((select tenant_id from app.resolve_login(:'a4')), :'g'::uuid, 'Google-login via hd');

select ok((select app.custom_access_token_hook(jsonb_build_object('user_id', :'a1', 'claims', '{"sub":"x"}'::jsonb))
           #>> '{claims,tenant_id}') = :'t', 'hook zet tenant_id in token');
select ok((select app.custom_access_token_hook(jsonb_build_object('user_id', :'a3', 'claims', '{}'::jsonb))
           #>> '{error,http_code}') = '403', 'hook geeft 403 zonder tenant');

update app.users set status = 'deactivated' where id = :'admin';
select ok((select app.custom_access_token_hook(jsonb_build_object('user_id', :'a1', 'claims', '{}'::jsonb))
           #>> '{error,http_code}') = '403', 'gedeactiveerde gebruiker krijgt geen token meer');
select ok(has_function_privilege('nordstyr_user', 'app.resolve_login(uuid)', 'execute') = false,
  'runtime-rol kan login-resolutie niet aanroepen');

select * from finish();
rollback;
