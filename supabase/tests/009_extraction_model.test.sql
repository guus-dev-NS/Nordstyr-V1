-- Modelkeuze voor import: alleen tenant.settings, alleen de eigen tenant, ongeldige invoer geweigerd.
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
select throws_ok($$select app.set_extraction_model('mistral', 'x')$$, '42501', null, 'gebruiker zonder tenant.settings kan niet kiezen');
reset role;

select app.set_context(:'t', :'adm');
set local role nordstyr_user;
select is(app.set_extraction_model('azure_openai', 'gpt-eu'), '{"provider":"azure_openai","model":"gpt-eu"}'::jsonb, 'tenantbeheerder kiest aanbieder en model');
select throws_ok($$select app.set_extraction_model('Mistral; drop', null)$$, '22023', null, 'ongeldige aanbieder geweigerd');
select is((select settings -> 'extraction' from app.tenants where id = app.current_tenant()), '{"provider":"azure_openai","model":"gpt-eu"}'::jsonb, 'opgeslagen in eigen tenant');
select is(app.set_extraction_model(null), null, 'null zet terug naar standaard');
reset role;
select is((select settings -> 'extraction' from app.tenants where id = :'t2'), null, 'andere tenant ongemoeid');

select * from finish();
rollback;
