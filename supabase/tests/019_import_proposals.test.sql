-- Importvoorstel met een hele boom: indienen (bijdrager), zien (indiener + eigenaar), goedkeuren in één keer (eigenaar),
-- ladder, volgorde, beslispunt + takken, tegelijk, pas na, gepubliceerd, bron, afwijzen, eenmalig beslissen, isolatie.
begin;
create extension if not exists pgtap with schema extensions;
set search_path = extensions, public;
select plan(27);

select app.create_tenant('Acme', 'admin@acme.test') as t \gset
select app.create_tenant('Beta', 'admin@beta.test') as tenb \gset
select id as ub from app.users where tenant_id = :'tenb' \gset
select id as root from app.departments where tenant_id = :'t' and parent_id is null \gset
select id as l1 from app.org_levels where tenant_id = :'t' and rank = 1 \gset
select id as l4 from app.org_levels where tenant_id = :'t' and rank = 4 \gset
insert into app.departments (tenant_id, parent_id, name) values (:'t', :'root', 'Finance') returning id as fin \gset
insert into app.users (tenant_id, email) values (:'t', 'eigenaar@acme.test') returning id as own \gset
insert into app.users (tenant_id, email) values (:'t', 'bijdrager@acme.test') returning id as con \gset
insert into app.users (tenant_id, email) values (:'t', 'ander@acme.test') returning id as oth \gset
insert into app.user_roles (tenant_id, user_id, role_id, department_id, org_level_id)
  select :'t', :'own', id, :'fin', :'l1' from app.roles where tenant_id = :'t' and name = 'Eigenaar';
insert into app.user_roles (tenant_id, user_id, role_id, department_id, org_level_id)
  select :'t', :'con', id, :'fin', :'l4' from app.roles where tenant_id = :'t' and name = 'Bijdrager';
grant usage on schema extensions to nordstyr_user;
select id as kast from gov_library.level_types where tenant_id = :'t' and position = 2 \gset

select app.set_context(:'t', :'own');
set local role nordstyr_user;
insert into gov_library.nodes (tenant_id, level_type_id, title, owner_user_id, department_id)
  values (:'t', :'kast', 'Finance & Operations', :'own', :'fin') returning id as k \gset
reset role;

-- Boom zoals het model hem levert (Proces > Taken > Stappen).
\set tree '{"nodes": [{"key": "p", "title": "Inkoopproces", "text": "## Doel\\nBeheerst inkopen.", "children": [{"key": "t1", "title": "Behoefte melden", "text": "Aanvrager dient aanvraag in."}, {"key": "t2", "title": "Bedrag?", "kind": "decision", "text": "Wie keurt goed.", "branches": [{"label": "Tot 2.500", "kind": "next"}, {"label": "Boven 25.000", "kind": "node", "target": "t3"}, {"label": "Afgewezen", "kind": "end", "end_label": "Gestopt"}, {"label": "Fout", "kind": "node", "target": "bestaat-niet"}]}, {"key": "t3", "title": "Goedkeuring directie", "lane": "side", "text": "Directie keurt."}, {"key": "t4", "title": "Offertes", "text": "Drie offertes.", "parallel": false}, {"key": "t5", "title": "Screening", "parallel": true, "children": [{"key": "s1", "title": "Financieel"}, {"key": "s2", "title": "AVG"}]}, {"key": "t6", "title": "Bestellen", "depends_on": ["t5", "onbekend"], "text": "Alleen Inkoop bestelt."}]}], "open_questions": ["Wie is budgethouder?"]}'

-- Indienen als bijdrager.
select app.set_context(:'t', :'con');
set local role nordstyr_user;
insert into gov_library.import_proposals (tenant_id, parent_id, title, tree, note, model, created_by)
  values (:'t', :'k', 'Inkoopproces', :'tree', 'Geïmporteerd uit inkoop.md', 'Mistral test', :'con') returning id as ip \gset
select is((select count(*) from gov_library.import_proposals), 1::bigint, 'indiener ziet eigen voorstel');
select is(gov_library.apply_import(:'ip'), null, 'bijdrager keurt niet goed');
select throws_ok(format($$insert into gov_library.import_proposals (tenant_id, parent_id, title, tree, created_by)
  values (%L, %L, 'X', '{"nodes": []}', %L)$$, :'t', :'k', :'own'), '42501', null, 'niet indienen namens een ander');
select is((select count(*) from gov_library.nodes where parent_id = :'k'), 0::bigint, 'niets in de bibliotheek voor goedkeuring');
reset role;

select app.set_context(:'t', :'oth');
set local role nordstyr_user;
select is((select count(*) from gov_library.import_proposals), 0::bigint, 'zonder rechten onzichtbaar');
select throws_ok(format($$insert into gov_library.import_proposals (tenant_id, parent_id, title, tree, created_by)
  values (%L, %L, 'X', '{"nodes": []}', %L)$$, :'t', :'k', :'oth'), '42501', null, 'zonder bijdragerecht geen voorstel');
select is(gov_library.apply_import(:'ip'), null, 'onzichtbaar = niet goed te keuren');
reset role;

-- Goedkeuren als eigenaar.
select app.set_context(:'t', :'own');
set local role nordstyr_user;
select is((select count(*) from gov_library.import_proposals), 1::bigint, 'eigenaar ziet voorstel');
select is(array_length(gov_library.apply_import(:'ip'), 1), 1, 'eigenaar keurt goed: één proces bovenaan');
select id as p from gov_library.nodes where parent_id = :'k' \gset
select is((select l.position from gov_library.nodes n join gov_library.level_types l on l.id = n.level_type_id where n.id = :'p'), 3, 'proces op laag Proces');
select results_eq(format($$select title from gov_library.nodes where parent_id = %L order by sort_key$$, :'p'),
  array['Behoefte melden', 'Bedrag?', 'Goedkeuring directie', 'Offertes', 'Screening', 'Bestellen'], 'taken op volgorde van het document');
select results_eq(format($$select l.position from gov_library.nodes n join gov_library.level_types l on l.id = n.level_type_id
  join gov_library.nodes t on t.id = n.parent_id where t.title = 'Screening' order by n.sort_key$$), array[5, 5], 'stappen op laag Stap');
select is((select flow_kind from gov_library.nodes where title = 'Bedrag?'), 'decision', 'beslispunt');
select is((select flow_lane from gov_library.nodes where title = 'Goedkeuring directie'), 'side', 'zijtak');
select ok((select flow_parallel from gov_library.nodes where title = 'Screening'), 'tegelijk met de vorige');
select results_eq($$select b.label || ':' || b.kind || ':' || coalesce(t.title, b.end_label, '-') from gov_library.flow_branches b
  left join gov_library.nodes t on t.id = b.target_id order by b.sort_key$$,
  array['Tot 2.500:next:-', 'Boven 25.000:node:Goedkeuring directie', 'Afgewezen:end:Gestopt', 'Fout:next:-'], 'takken, onbekend doel = doorgaan');
select results_eq($$select n.title || '>' || a.title from gov_library.flow_dependencies d join gov_library.nodes n on n.id = d.node_id
  join gov_library.nodes a on a.id = d.after_id$$, array['Bestellen>Screening'], 'pas na; onbekende sleutel overgeslagen');
select is((select status from gov_library.node_versions v join gov_library.nodes n on n.id = v.node_id where n.title = 'Bestellen'),
  'published', 'inhoud gepubliceerd');
select is((select count(*) from gov_library.node_versions v join gov_library.nodes n on n.id = v.node_id where n.title = 'AVG'), 0::bigint,
  'zonder tekst geen versie (gat)');
select is((select status || ':' || decided_by::text from gov_library.import_proposals where id = :'ip'), 'applied:' || :'own', 'voorstel toegepast door eigenaar');
select is(gov_library.apply_import(:'ip'), null, 'tweede keer goedkeuren kan niet');
select throws_ok(format($$update gov_library.import_proposals set status = 'rejected', review_note = 'x' where id = %L$$, :'ip'),
  '23514', 'Over dit importvoorstel is al beslist.', 'beslist is definitief');

-- Afwijzen met reden; te diepe boom wordt geweigerd en laat niets achter.
insert into gov_library.import_proposals (tenant_id, parent_id, title, tree, created_by)
  values (:'t', :'k', 'Te diep', '{"nodes": [{"title": "P", "children": [{"title": "T", "children": [{"title": "S", "children": [{"title": "X"}]}]}]}]}', :'own')
  returning id as deep \gset
select throws_ok(format('select gov_library.apply_import(%L)', :'deep'), '23514', 'Deze boom is dieper dan de bibliotheek toestaat.', 'ladder bewaakt');
select throws_ok(format($$update gov_library.import_proposals set status = 'rejected' where id = %L$$, :'deep'), '23514', null, 'afwijzen vraagt reden');
select lives_ok(format($$update gov_library.import_proposals set status = 'rejected', review_note = 'Te diep' where id = %L$$, :'deep'), 'eigenaar wijst af');
select is((select count(*) from gov_library.nodes where parent_id = :'k'), 1::bigint, 'afgewezen voorstel laat niets achter');
reset role;

-- Andere tenant ziet niets en keurt niets goed.
select app.set_context(:'tenb', :'ub');
set local role nordstyr_user;
select is((select count(*) from gov_library.import_proposals), 0::bigint, 'andere tenant ziet niets');
reset role;

select * from finish();
rollback;
