-- Documenten in Richtlijnen & bronnen: eigenaar van het onderwerp voegt toe en verwijdert; iedereen in de tenant leest;
-- lezer voegt niets toe en verwijdert niets; pad moet onder de eigen tenant liggen; andere tenant ziet niets.
begin;
create extension if not exists pgtap with schema extensions;
set search_path = extensions, public;
select plan(10);

select app.create_tenant('Acme', 'admin@acme.test') as t \gset
select app.create_tenant('Other', 'admin@other.test') as t2 \gset
select id as oth from app.users where tenant_id = :'t2' \gset
select id as adm from app.users where tenant_id = :'t' \gset
insert into app.users (tenant_id, email) values (:'t', 'lezer@acme.test') returning id as rdr \gset
insert into app.users (tenant_id, email) values (:'t', 'hr@acme.test') returning id as hro \gset
grant usage on schema extensions to nordstyr_user;

select app.set_context(:'t', :'adm');
set local role nordstyr_user;
insert into ref_data.cabinets (tenant_id, name, category, owner_user_id) values (:'t', 'HR', 'hr', :'hro') returning id as cab \gset
reset role;

select app.set_context(:'t', :'hro');
set local role nordstyr_user;
insert into ref_data.items (tenant_id, cabinet_id, title) values (:'t', :'cab', 'Verlofregeling') returning id as itm \gset
select lives_ok(format($$insert into ref_data.documents (tenant_id, item_id, file_name, mime_type, size_bytes, sha256, storage_path, created_by)
  values (%L, %L, 'verlof.pdf', 'application/pdf', 10, repeat('a', 64), %L, %L)$$, :'t', :'itm', :'t' || '/a', :'hro'),
  'eigenaar hangt document aan onderwerp');
select throws_ok(format($$insert into ref_data.documents (tenant_id, item_id, file_name, size_bytes, sha256, storage_path, created_by)
  values (%L, %L, 'x.pdf', 1, repeat('b', 64), %L, %L)$$, :'t', :'itm', :'t2' || '/b', :'hro'),
  '23514', null, 'pad buiten de eigen tenant kan niet');
reset role;

select app.set_context(:'t', :'rdr');
set local role nordstyr_user;
select is((select count(*) from ref_data.documents where item_id = :'itm'), 1::bigint, 'lezer ziet het document');
select throws_ok(format($$insert into ref_data.documents (tenant_id, item_id, file_name, size_bytes, sha256, storage_path, created_by)
  values (%L, %L, 'x.pdf', 1, repeat('c', 64), %L, %L)$$, :'t', :'itm', :'t' || '/c', :'rdr'),
  '42501', null, 'lezer hangt geen document op');
delete from ref_data.documents where item_id = :'itm';
select throws_ok(format($$update ref_data.documents set file_name = 'gekaapt.pdf' where item_id = %L$$, :'itm'),
  '42501', null, 'niemand wijzigt een document');
reset role;
select is((select count(*) from ref_data.documents where item_id = :'itm'), 1::bigint, 'lezer verwijdert geen document');

select app.set_context(:'t2', :'oth');
set local role nordstyr_user;
select is((select count(*) from ref_data.documents), 0::bigint, 'andere tenant ziet geen documenten');
select throws_ok(format($$insert into ref_data.documents (tenant_id, item_id, file_name, size_bytes, sha256, storage_path, created_by)
  values (%L, %L, 'x.pdf', 1, repeat('d', 64), %L, %L)$$, :'t', :'itm', :'t' || '/d', :'oth'),
  '42501', null, 'andere tenant hangt niets op');
reset role;

select app.set_context(:'t', :'hro');
set local role nordstyr_user;
delete from ref_data.documents where item_id = :'itm';
select is((select count(*) from ref_data.documents), 0::bigint, 'eigenaar verwijdert document');
reset role;
select is((select count(*) from app.audit_log where object_table = 'ref_data.documents'), 2::bigint, 'toevoegen en verwijderen staan in de audit trail');

select * from finish();
rollback;
