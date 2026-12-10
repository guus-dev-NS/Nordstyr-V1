-- Rate limit: per gebruiker en per tenant per minuut, plafonds alleen door platform, tellers onzichtbaar voor klanten.
begin;
create extension if not exists pgtap with schema extensions;
set search_path = extensions, public;
select plan(7);

select app.create_tenant('Acme', 'admin@acme.test') as t \gset
select app.create_tenant('Other', 'admin@other.test') as t2 \gset
select id as adm from app.users where tenant_id = :'t' and email = 'admin@acme.test' \gset
select id as oth from app.users where tenant_id = :'t2' \gset
insert into app.users (tenant_id, email) values (:'t', 'a@acme.test') returning id as ua \gset
grant usage on schema extensions to nordstyr_user;

select is((select rate_user_min || '/' || rate_tenant_min from app.tenants where id = :'t'), '180/1200', 'standaard 180 per gebruiker, 1200 per tenant per minuut');
select app.platform_set_rate_limits(:'t', 2, 3);

select app.set_context(:'t', :'ua');
set local role nordstyr_user;
select is((app.rate_hit())->>'ok', 'true', 'eerste verzoek');
select is((app.rate_hit())->>'ok', 'true', 'tweede verzoek');
select is((app.rate_hit())->>'scope', 'user', 'derde: gebruikerslimiet (2) bereikt');
select throws_ok($$select * from app.rate_buckets$$, '42501', null, 'klanten lezen de tellers niet');
reset role;

select app.set_context(:'t', :'adm');
set local role nordstyr_user;
select is((app.rate_hit())->>'scope', 'tenant', 'andere gebruiker: tenantlimiet (3) bereikt');
reset role;

select app.set_context(:'t2', :'oth');
set local role nordstyr_user;
select is((app.rate_hit())->>'ok', 'true', 'andere tenant ongemoeid');
reset role;

select * from finish();
rollback;
