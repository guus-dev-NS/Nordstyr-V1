-- Modelkeuze per functie (import/govern): alleen tenant.settings, eigen tenant, ongeldige invoer geweigerd.
begin;
create extension if not exists pgtap with schema extensions;
set search_path = extensions, public;
select plan(6);

select app.create_tenant('Acme', 'admin@acme.test') as t \gset
select app.create_tenant('Other', 'admin@other.test') as t2 \gset
select id as adm from app.users where tenant_id = :'t' and email = 'admin@acme.test' \gset
insert into app.users (tenant_id, email) values (:'t', 'lezer@acme.test') returning id as rdr \gset
grant usage on schema extensions to nordstyr_user;

select app.set_context(:'t', :'rdr');
set local role nordstyr_user;
select throws_ok($$select app.set_ai_function_model('govern', 'mistral', 'x')$$, '42501', null, 'zonder tenant.settings geen keuze');
reset role;

select app.set_context(:'t', :'adm');
set local role nordstyr_user;
select is(app.set_ai_function_model('govern', 'azure_openai', 'gpt-eu'), '{"provider":"azure_openai","model":"gpt-eu"}'::jsonb, 'govern-model gekozen');
select throws_ok($$select app.set_ai_function_model('onzin', 'mistral', null)$$, '22023', null, 'onbekende functie geweigerd');
select is(app.set_ai_function_model('import', 'mistral', 'm'), '{"provider":"mistral","model":"m"}'::jsonb, 'import loopt via bestaande instelling');
select is(app.set_ai_function_model('govern', null), null, 'null zet govern terug naar standaard');
reset role;
select is((select settings #> '{ai_models,govern}' from app.tenants where id = :'t2'), null, 'andere tenant ongemoeid');

select * from finish();
rollback;
