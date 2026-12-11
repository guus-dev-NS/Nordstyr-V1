-- Tekst van documenten (voor AI): iedereen in de tenant leest, alleen de eigenaar van het onderwerp schrijft of wist;
-- geen update; andere tenant leest en schrijft niets; tekst verdwijnt met het document.
begin;
create extension if not exists pgtap with schema extensions;
set search_path = extensions, public;
select plan(9);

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
insert into ref_data.documents (tenant_id, item_id, file_name, size_bytes, sha256, storage_path, created_by)
  values (:'t', :'itm', 'verlof.pdf', 10, repeat('a', 64), :'t' || '/a', :'hro') returning id as doc \gset
select lives_ok(format($$insert into ref_data.document_texts (tenant_id, document_id, status, text)
  values (%L, %L, 'ok', '25 vakantiedagen')$$, :'t', :'doc'), 'eigenaar bewaart de tekst');
select throws_ok(format($$insert into ref_data.document_texts (tenant_id, document_id, status, text)
  values (%L, %L, 'empty', 'toch tekst')$$, :'t', :'doc'), '23514', null, 'zonder status ok geen tekst');
reset role;

select app.set_context(:'t', :'rdr');
set local role nordstyr_user;
select is((select text from ref_data.document_texts where document_id = :'doc'), '25 vakantiedagen', 'lezer leest de tekst');
delete from ref_data.document_texts where document_id = :'doc';
select throws_ok(format($$update ref_data.document_texts set text = 'gekaapt' where document_id = %L$$, :'doc'),
  '42501', null, 'niemand wijzigt tekst');
reset role;
select is((select count(*) from ref_data.document_texts), 1::bigint, 'lezer wist geen tekst');

select app.set_context(:'t2', :'oth');
set local role nordstyr_user;
select is((select count(*) from ref_data.document_texts), 0::bigint, 'andere tenant leest geen tekst');
select throws_ok(format($$insert into ref_data.document_texts (tenant_id, document_id, status, text)
  values (%L, %L, 'ok', 'ingeschoven')$$, :'t2', :'doc'), '42501', null, 'andere tenant hangt geen tekst aan een vreemd document');
reset role;

select app.set_context(:'t', :'rdr');
set local role nordstyr_user;
select throws_ok(format($$insert into ref_data.document_texts (tenant_id, document_id, status, text)
  values (%L, %L, 'ok', 'ingeschoven')$$, :'t', :'doc'), '42501', null, 'lezer schuift geen tekst in');
reset role;

select app.set_context(:'t', :'hro');
set local role nordstyr_user;
delete from ref_data.documents where id = :'doc';
reset role;
select is((select count(*) from ref_data.document_texts), 0::bigint, 'tekst verdwijnt met het document');

select * from finish();
rollback;
