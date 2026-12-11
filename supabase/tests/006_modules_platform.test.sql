-- Modules per tenant (alleen platform schakelt), SSO via tenant_identity_providers, plan/limieten,
-- platformbeheer gescheiden van tenantbeheer, export en volledig wissen.
begin;
create extension if not exists pgtap with schema extensions;
set search_path = extensions, public;
select plan(23);

select app.create_tenant('Acme', 'admin@acme.test', null, 'entra', 'tid-acme') as t \gset
select app.create_tenant('Globex', 'admin@globex.test') as g \gset
select id as admin from app.users where tenant_id = :'t' \gset
select id as root from app.departments where tenant_id = :'t' and parent_id is null \gset
select id as l1 from app.org_levels where tenant_id = :'t' and rank = 1 \gset
select id as eigenaar from app.roles where tenant_id = :'t' and name = 'Eigenaar' \gset

-- Standaardmodules en IdP
select is(array(select module_code::text from app.tenant_modules where tenant_id = :'t' and enabled order by 1),
  array['connector_mcp', 'gov_library', 'ref_data', 'src_link', 'sso_entra'], 'nieuwe tenant: bibliotheek, referentiedata, MCP, bronverwijzing en eigen SSO aan');
select is((select count(*) from app.tenant_identity_providers where tenant_id = :'t' and kind = 'entra' and ref = 'tid-acme'),
  1::bigint, 'Entra-tid staat in tenant_identity_providers');
select throws_ok(format('select app.create_tenant(%L, %L, null, %L, %L)', 'Kaper', 'x@kaper.test', 'entra', 'tid-acme'),
  '23505', null, 'een IdP-omgeving hoort bij precies één tenant');
select throws_ok(format('insert into app.tenant_modules (tenant_id, module_code, module_kind) values (%L, %L, %L)',
  :'g', 'sso_google', 'connector'), '23503', null, 'modulesoort moet kloppen met de catalogus');

-- Klant (ook tenantbeheerder) kan modules niet zien of schakelen
grant usage on schema extensions to nordstyr_user;
select app.set_context(:'t', :'admin');
set local role nordstyr_user;
select throws_ok('select count(*) from app.tenant_modules', '42501', null, 'tenantbeheerder kan moduleschakelaars niet lezen');
select throws_ok(format('select app.platform_set_module(%L, %L, false)', :'t', 'gov_library'), '42501', null,
  'tenantbeheerder kan geen module uitzetten');
select throws_ok(format('select app.platform_set_plan(%L, %L)', :'t', 'enterprise'), '42501', null,
  'tenantbeheerder kan zijn plan niet wijzigen');
select throws_ok('select app.platform_list_tenants()', '42501', null, 'tenantbeheerder ziet geen andere tenants');
select ok(app.module_enabled('gov_library'), 'kern kan wel vragen of een module aan staat');
reset role;

-- Bibliotheek: module uit = niets zichtbaar, weer aan = terug
insert into app.user_roles (tenant_id, user_id, role_id, department_id, org_level_id) values (:'t', :'admin', :'eigenaar', :'root', :'l1');
select id as kast from gov_library.level_types where tenant_id = :'t' and position = 2 \gset
insert into gov_library.nodes (tenant_id, level_type_id, title, owner_user_id, department_id)
  values (:'t', :'kast', 'Handboek', :'admin', :'root') returning id as n \gset
select app.set_context(:'t', :'admin');
set local role nordstyr_user;
select is((select count(*) from gov_library.nodes), 1::bigint,
  'module aan: knoop zichtbaar');
reset role;
select app.platform_set_module(:'t', 'gov_library', false);
select app.set_context(:'t', :'admin');
set local role nordstyr_user;
select ok(not gov_library.can(:'n', 'read'), 'module uit: geen leesrecht meer');
select ok(not app.has_permission('node.own', :'root'), 'module uit: modulerechten tellen niet');
reset role;
select app.platform_set_module(:'t', 'gov_library', true);
select app.set_context(:'t', :'admin');
set local role nordstyr_user;
select ok(gov_library.can(:'n', 'read'), 'module weer aan: rechten terug');
reset role;

-- Lagen volgen de module (hook on_enable): uit/aan laat bestaande lagen staan, nieuwe module zaait ze
select is((select count(*) from gov_library.level_types where tenant_id = :'t'), 5::bigint, 'tenant met module aan heeft vijf lagen');
select app.platform_set_module(:'t', 'gov_library', false);
select app.platform_set_module(:'t', 'gov_library', true);
select is((select count(*) from gov_library.level_types where tenant_id = :'t'), 5::bigint, 'module uit en aan: lagen blijven, geen dubbele');
insert into app.tenants (name) values ('Zonder module') returning id as z \gset
select is((select count(*) from gov_library.level_types where tenant_id = :'z'), 0::bigint, 'nieuwe tenant zonder module: geen lagen');

-- SSO-module uit = login via die IdP geweigerd
select gen_random_uuid() as a1 \gset
insert into auth.identities values (:'a1', 'azure', '{"sub":"ms-9","email":"nieuw@acme.test","custom_claims":{"tid":"tid-acme"}}', now());
select app.platform_set_module(:'t', 'sso_entra', false);
select throws_ok(format('select * from app.resolve_login(%L)', :'a1'), '42501', null, 'SSO-module uit: login geweigerd');
select app.platform_set_module(:'t', 'sso_entra', true);

-- Limieten
select app.platform_set_plan(:'t', 'standard', '{"max_users": 2}');
insert into app.users (tenant_id, email) values (:'t', 'twee@acme.test');
select throws_ok(format('insert into app.users (tenant_id, email) values (%L, %L)', :'t', 'drie@acme.test'),
  '42501', 'user limit reached', 'gebruikerslimiet wordt afgedwongen');

-- Platformbeheerder: claim in token, ook zonder tenant-account
select gen_random_uuid() as p \gset
insert into app.platform_admins values (:'p', 'team@nordstyr.test');
select ok((app.custom_access_token_hook(jsonb_build_object('user_id', :'p', 'claims', '{}'::jsonb)) #>> '{claims,platform_admin}')::boolean,
  'platformbeheerder krijgt claim platform_admin');

-- Export en wissen
select ok((app.platform_export_tenant(:'t') -> 'gov_library.nodes') @> jsonb_build_array(jsonb_build_object('title', 'Handboek')),
  'export bevat ook data uit moduleschema''s');
select ok(not (app.platform_export_tenant(:'t')::text like '%' || :'g' || '%'), 'export bevat niets van een andere tenant');
select throws_ok(format('select app.platform_delete_tenant(%L, %L)', :'t', 'Acme'), '22023', null,
  'actieve tenant kan niet gewist worden');
select app.platform_set_status(:'t', 'suspended');
select app.platform_delete_tenant(:'t', 'Acme');
select is((select count(*) from app.audit_log where tenant_id = :'t') + (select count(*) from gov_library.nodes where tenant_id = :'t')
  + (select count(*) from app.users where tenant_id = :'t'), 0::bigint, 'gewiste tenant laat niets achter, ook geen audit-log');

select * from finish();
rollback;
