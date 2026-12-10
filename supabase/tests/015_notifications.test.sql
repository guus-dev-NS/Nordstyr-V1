-- Meldingen: "gezien tot" alleen eigen rij, andere tenant/gebruiker niets; besluittijdstip komt van de database.
begin;
create extension if not exists pgtap with schema extensions;
set search_path = extensions, public;
select plan(7);

select app.create_tenant('Acme', 'admin@acme.test') as t \gset
select app.create_tenant('Other', 'admin@other.test') as t2 \gset
select id as oth from app.users where tenant_id = :'t2' \gset
insert into app.users (tenant_id, email) values (:'t', 'a@acme.test') returning id as ua \gset
insert into app.users (tenant_id, email) values (:'t', 'b@acme.test') returning id as ub \gset
select id as dept from app.departments where tenant_id = :'t' and parent_id is null \gset
insert into gov_library.level_types (tenant_id, name, position) values (:'t', 'Kast', 1) returning id as lt \gset
insert into gov_library.nodes (tenant_id, level_type_id, title, owner_user_id, department_id)
  values (:'t', :'lt', 'Handboek', :'ub', :'dept') returning id as n \gset
insert into gov_library.node_versions (tenant_id, node_id, version, status, content, created_by)
  values (:'t', :'n', 1, 'proposed', '{}', :'ua'), (:'t', :'n', 2, 'proposed', '{}', :'ua');

-- Besluittijdstip: gezet bij publiceren/afwijzen, niet door de aanroeper te vervalsen.
select is((select decided_at from gov_library.node_versions where version = 1), null, 'voorstel zonder besluit heeft geen decided_at');
update gov_library.node_versions set status = 'rejected', decided_at = '2001-01-01' where version = 1;
select ok((select decided_at > now() - interval '1 minute' from gov_library.node_versions where version = 1), 'afwijzen zet decided_at (niet door aanroeper)');
update gov_library.node_versions set status = 'published' where version = 2;
select ok((select decided_at is not null from gov_library.node_versions where version = 2), 'publiceren zet decided_at');

grant usage on schema extensions to nordstyr_user;
select app.set_context(:'t', :'ua');
set local role nordstyr_user;
select lives_ok($$insert into app.notification_state (tenant_id, user_id) values (app.current_tenant(), app.current_user_id())$$, 'eigen gezien-marker');
select throws_ok(format($$insert into app.notification_state (tenant_id, user_id) values (%L, %L)$$, :'t', :'ub'), '42501', null, 'niet namens een ander');
reset role;

select app.set_context(:'t', :'ub');
set local role nordstyr_user;
select is((select count(*) from app.notification_state), 0::bigint, 'andere gebruiker ziet de marker niet');
reset role;

select app.set_context(:'t2', :'oth');
set local role nordstyr_user;
select is((select count(*) from app.notification_state), 0::bigint, 'andere tenant ziet niets');
reset role;

select * from finish();
rollback;
