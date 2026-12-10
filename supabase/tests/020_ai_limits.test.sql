-- AI-limieten: plafond per tenant (platform), limiet per gebruiker binnen dat maximum (tenantbeheerder),
-- reservering vóór de aanroep, tenantisolatie van het log, geblokkeerde pogingen tellen niet mee.
begin;
create extension if not exists pgtap with schema extensions;
set search_path = extensions, public;
select plan(13);

select app.create_tenant('Acme', 'admin@acme.test') as t \gset
select app.create_tenant('Other', 'admin@other.test') as t2 \gset
select id as adm from app.users where tenant_id = :'t' and email = 'admin@acme.test' \gset
select id as oth from app.users where tenant_id = :'t2' \gset
insert into app.users (tenant_id, email) values (:'t', 'a@acme.test') returning id as ua \gset
grant usage on schema extensions to nordstyr_user;

select is((select ai_daily_tenant || '/' || ai_daily_user_max from app.tenants where id = :'t'), '50/20', 'standaard 50 per tenant, 20 per gebruiker');
select app.platform_set_ai_limits(:'t', 3, 2);

select app.set_context(:'t', :'ua');
set local role nordstyr_user;
select throws_ok($$select app.set_ai_user_limit(1)$$, '42501', null, 'gebruiker zonder tenant.settings kan limiet niet zetten');
select is((app.ai_reserve('import', 'mistral', 'm', 100))->>'ok', 'true', 'eerste aanroep mag');
select is((app.ai_reserve('import', 'mistral', 'm', 100))->>'ok', 'true', 'tweede aanroep mag');
select is((app.ai_reserve('import', 'mistral', 'm', 100))->>'reason', 'user_limit', 'derde: gebruikerslimiet (2) bereikt');
select is((app.ai_usage())->>'user_used', '2', 'geblokkeerde poging telt niet mee');
select lives_ok($$select app.ai_finish((select max(id) from app.ai_runs where status = 'started'), true, 50)$$, 'afronden');
reset role;

select app.set_context(:'t', :'adm');
set local role nordstyr_user;
select throws_ok($$select app.set_ai_user_limit(5)$$, '22023', null, 'niet boven het maximum van team NordStyr');
select is(app.set_ai_user_limit(1), 1, 'tenantbeheerder verlaagt binnen het maximum');
select is((app.ai_reserve('import', 'mistral', 'm', 1))->>'ok', 'true', 'beheerder: eigen eerste aanroep (tenant 3e)');
select is((app.ai_reserve('import', 'mistral', 'm', 1))->>'reason', 'tenant_limit', 'tenantplafond (3) bereikt');
reset role;

select app.set_context(:'t2', :'oth');
set local role nordstyr_user;
select is((select count(*) from app.ai_runs), 0::bigint, 'andere tenant ziet het log niet');
reset role;
select is((select used_today from app.platform_ai_overview() where tenant_id = :'t'), 3::bigint, 'platformoverzicht telt gebruik');

select * from finish();
rollback;
