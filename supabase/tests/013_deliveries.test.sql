-- Leveringslog: alleen als jezelf schrijven, eigen rijen lezen, audit.read leest alles in de tenant,
-- andere tenant niets, append-only, zonder context niets.
begin;
create extension if not exists pgtap with schema extensions;
set search_path = extensions, public;
select plan(12);

select app.create_tenant('Acme', 'admin@acme.test') as t \gset
select app.create_tenant('Other', 'admin@other.test') as t2 \gset
select id as oth from app.users where tenant_id = :'t2' \gset
select id as adm from app.users where tenant_id = :'t' \gset
insert into app.users (tenant_id, email) values (:'t', 'a@acme.test') returning id as ua \gset
insert into app.users (tenant_id, email) values (:'t', 'b@acme.test') returning id as ub \gset

grant usage on schema extensions to nordstyr_user;

select app.set_context(:'t', :'ua');
set local role nordstyr_user;
select lives_ok($$insert into app.deliveries (tenant_id, user_id, client_id, tool, query, items)
  values (app.current_tenant(), app.current_user_id(), gen_random_uuid(), 'get_context', 'vraag van a', '[{"id":"00000000-0000-0000-0000-000000000001","version":1}]')$$,
  'gebruiker logt een levering als zichzelf');
select throws_ok(format($$insert into app.deliveries (tenant_id, user_id, tool) values (%L, %L, 'get_page')$$, :'t', :'ub'),
  '42501', null, 'niet namens een ander loggen');
select throws_ok(format($$insert into app.deliveries (tenant_id, user_id, tool) values (%L, %L, 'get_page')$$, :'t2', :'oth'),
  '42501', null, 'niet in een andere tenant loggen');
select is((select count(*) from app.deliveries), 1::bigint, 'ziet eigen levering');
select is((select client_name from app.deliveries), null, 'clientnaam komt uit Auth, niet van de aanroeper');
select throws_ok($$update app.deliveries set query = 'gewijzigd'$$, '42501', null, 'append-only: geen update');
select throws_ok($$delete from app.deliveries$$, '42501', null, 'append-only: geen delete');
reset role;

select app.set_context(:'t', :'ub');
set local role nordstyr_user;
select is((select count(*) from app.deliveries), 0::bigint, 'andere gebruiker zonder audit.read ziet niets');
reset role;

select app.set_context(:'t', :'adm');
set local role nordstyr_user;
select is((select count(*) from app.deliveries), 1::bigint, 'audit.read ziet leveringen van de tenant');
reset role;

select app.set_context(:'t2', :'oth');
set local role nordstyr_user;
select is((select count(*) from app.deliveries), 0::bigint, 'andere tenant ziet niets');
reset role;

set local role nordstyr_user;
select set_config('app.tenant_id', '', true), set_config('app.user_id', '', true);
select is((select count(*) from app.deliveries), 0::bigint, 'zonder context niets');
reset role;

select is((select count(*) from app.audit_log where object_table = 'app.deliveries' and tenant_id = :'t'), 1::bigint,
  'levering staat ook in de audit trail');

select * from finish();
rollback;
