-- Wat AI krijgt: regels beheren alleen met access.manage, andere tenant niets, zonder context niets,
-- ai_exposure geeft per gebruiker/koppeling/rol de juiste ids en modus.
begin;
create extension if not exists pgtap with schema extensions;
set search_path = extensions, public;
select plan(17);

select app.create_tenant('Acme', 'admin@acme.test') as t \gset
select app.create_tenant('Other', 'admin@other.test') as t2 \gset
select id as adm from app.users where tenant_id = :'t' \gset
select id as oth from app.users where tenant_id = :'t2' \gset
insert into app.users (tenant_id, email) values (:'t', 'a@acme.test') returning id as ua \gset
select id as role from app.roles where tenant_id = :'t' and name <> 'Tenantbeheerder' order by name limit 1 \gset
select id as dept from app.departments where tenant_id = :'t' and parent_id is null \gset
insert into app.user_roles (tenant_id, user_id, role_id, department_id) values (:'t', :'ua', :'role', :'dept');

grant usage on schema extensions to nordstyr_user;

select gen_random_uuid() as i1, gen_random_uuid() as i2, gen_random_uuid() as i3, gen_random_uuid() as c1, gen_random_uuid() as c2 \gset

-- Beheerder legt regels vast.
select app.set_context(:'t', :'adm');
set local role nordstyr_user;
select lives_ok(format($$insert into app.ai_exposure_rules (tenant_id, item_id, effect) values (%L, %L, 'block')$$, :'t', :'i1'),
  'beheerder blokkeert een item voor alle AI');
select lives_ok(format($$insert into app.ai_exposure_rules (tenant_id, item_id, client_id, effect) values (%L, %L, %L, 'block')$$, :'t', :'i2', :'c1'),
  'beheerder blokkeert een item voor één koppeling');
select lives_ok(format($$insert into app.ai_exposure_rules (tenant_id, item_id, role_id, effect) values (%L, %L, %L, 'allow')$$, :'t', :'i3', :'role'),
  'beheerder staat een item toe voor één rol');
select throws_ok(format($$insert into app.ai_exposure_rules (tenant_id, item_id, effect) values (%L, %L, 'block')$$, :'t', :'i1'),
  '23505', null, 'dubbele regel kan niet');
select lives_ok(format($$insert into app.ai_client_policies (tenant_id, client_id, mode) values (%L, %L, 'allowlist')$$, :'t', :'c2'),
  'beheerder zet een koppeling op allowlist');
select is((select created_by from app.ai_exposure_rules where item_id = :'i1'), :'adm'::uuid, 'maker uit de context');
select throws_ok(format($$insert into app.ai_exposure_rules (tenant_id, item_id, effect) values (%L, %L, 'block')$$, :'t2', :'i1'),
  '42501', null, 'niet in een andere tenant');
reset role;

-- Gewone gebruiker: leest of beheert de regels niet, maar ai_exposure geeft wat voor hem geldt.
select app.set_context(:'t', :'ua');
set local role nordstyr_user;
select is((select count(*) from app.ai_exposure_rules), 0::bigint, 'gebruiker zonder access.manage leest geen regels');
select throws_ok(format($$insert into app.ai_exposure_rules (tenant_id, item_id, effect) values (%L, %L, 'block')$$, :'t', :'i2'),
  '42501', null, 'gebruiker zonder access.manage maakt geen regel');
select is((select mode || ':' || cardinality(blocked) || ':' || cardinality(allowed) from app.ai_exposure(null)), 'open:1:1',
  'eigen sessie: open, globale blokkade en rolregel');
select is((select blocked @> array[:'i1', :'i2']::uuid[] from app.ai_exposure(:'c1')), true, 'koppeling c1: globale + eigen blokkade');
select is((select mode from app.ai_exposure(:'c2')), 'allowlist', 'koppeling c2 staat op allowlist');
select is((select allowed from app.ai_exposure(:'c2')), array[:'i3']::uuid[], 'allowlist: toegestaan via rol');
reset role;

select app.set_context(:'t', :'adm');
set local role nordstyr_user;
select is((select cardinality(allowed) from app.ai_exposure(:'c2')), 0, 'rolregel geldt niet voor wie de rol niet heeft');
reset role;

select app.set_context(:'t2', :'oth');
set local role nordstyr_user;
select is((select count(*) from app.ai_exposure_rules) + (select count(*) from app.ai_client_policies), 0::bigint, 'andere tenant ziet niets');
select is((select cardinality(blocked) from app.ai_exposure(:'c1')), 0, 'andere tenant krijgt geen regels van Acme');
reset role;

set local role nordstyr_user;
select set_config('app.tenant_id', '', true), set_config('app.user_id', '', true);
select is((select count(*) from app.ai_exposure_rules), 0::bigint, 'zonder context niets');
reset role;

select * from finish();
rollback;
