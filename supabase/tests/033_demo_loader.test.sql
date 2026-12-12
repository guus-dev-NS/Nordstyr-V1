-- Demoloader: alleen platformbeheer en alleen demotenants, stapsgewijs en idempotent laden, herberekening en audit
-- uitgesteld alleen in een demotenant, relatieve tijden, fout = status failed zonder halve batch, beginstand.
begin;
create extension if not exists pgtap with schema extensions;
set search_path = extensions, public;
select plan(37);

select gen_random_uuid() as p \gset
select gen_random_uuid() as notadmin \gset
insert into app.platform_admins values (:'p', 'team@nordstyr.test');
select app.create_tenant('Acme', 'admin@acme.test', null, 'entra', 'tid-acme-loader') as real \gset
select app.platform_demo_create(:'p', 'Demo Loader', 'demo@demo.invalid') as d \gset

\set pack '{"pack": "test", "version": 1, "format": 1, "seed": "x", "company": {"name": "[invullen]", "fictional": true}, "link_kinds": [], "targets": {}, "org": {"departments": [{"key": "svc", "name": "Service"}, {"key": "hr", "name": "HR"}], "users": [{"key": "p.hoofd", "name": "Merel Test", "email": "merel@demo.invalid", "department": "svc", "role": "manager", "persona": "Hoofd Service"}, {"key": "p.monteur", "name": "Joris Test", "email": "joris@demo.invalid", "department": "svc", "role": "employee"}, {"key": "p.hr", "name": "Anna Test", "email": "anna@demo.invalid", "department": "hr", "role": "manager"}], "agents": [{"key": "a.intake", "name": "Intake-agent", "purpose": "Eerste beoordeling"}]}, "library": {"nodes": [{"key": "afd.svc", "parent": null, "level": "afdeling", "title": "Service", "text": "Afdeling service.", "department": "svc"}, {"key": "svc.p", "parent": "afd.svc", "level": "proces", "title": "Storing", "text": "Storing afhandelen.", "department": "svc", "owner": "p.hoofd", "visibility": "tenant", "published_at": "-100d", "review_due": "-5d"}, {"key": "svc.p.t1", "parent": "svc.p", "level": "taak", "title": "Opnemen", "text": "Melding opnemen.", "department": "svc", "performer": "a.intake"}, {"key": "svc.p.t2", "parent": "svc.p", "level": "taak", "title": "Ernst?", "text": "Ernst bepalen.", "department": "svc", "flow_kind": "decision", "performer": "p.monteur"}, {"key": "svc.p.t3", "parent": "svc.p", "level": "taak", "title": "Oplossen", "text": "Oplossen.", "department": "svc"}, {"key": "svc.p.t4", "parent": "svc.p", "level": "taak", "title": "Rapport", "text": "Rapport.", "department": "svc"}, {"key": "svc.p.t1.s1", "parent": "svc.p.t1", "level": "stap", "title": "Bellen", "text": "", "department": "svc"}, {"key": "afd.hr", "parent": null, "level": "afdeling", "title": "HR", "text": "HR.", "department": "hr"}, {"key": "hr.p", "parent": "afd.hr", "level": "proces", "title": "Verzuim", "text": "Vertrouwelijk.", "department": "hr", "owner": "p.hr", "visibility": "restricted"}]}, "flow": {"branches": [{"node": "svc.p.t2", "label": "Ja", "kind": "next"}, {"node": "svc.p.t2", "label": "Nee", "kind": "node", "target": "svc.p.t4"}], "parallel": [{"node": "svc.p.t4", "with": "svc.p.t3"}], "dependencies": [{"node": "svc.p.t3", "after": "svc.p.t1"}]}, "reference": {"cabinets": [{"key": "k.wet", "name": "Wet", "confidential": false}, {"key": "k.hr", "name": "HR-beleid", "confidential": true}], "items": [{"key": "r.avg", "cabinet": "k.wet", "name": "AVG", "owner": "p.hoofd", "text": "Privacy."}, {"key": "r.salaris", "cabinet": "k.hr", "name": "Salaris", "owner": "p.hr"}]}, "links": [{"from": "svc.p", "to": "r.avg", "kind": "complies_with"}, {"from": "svc.p", "to": "hr.p", "kind": "bestaat_niet"}], "activity": {"proposals": [{"key": "v.1", "origin": "colleague", "kind": "edit", "target": "svc.p.t3", "proposer": "p.monteur", "title": "Sneller", "summary": "Korter.", "change": {"text": "Snel oplossen."}, "created": "-2d"}, {"key": "v.ai", "origin": "ai", "kind": "edit", "target": "svc.p.t3", "proposer": "ai", "title": "AI", "summary": "Tip.", "change": {"text": "Oplossen en melden."}, "created": "-1d"}, {"key": "v.o", "origin": "colleague", "kind": "order", "target": "svc.p", "proposer": "p.monteur", "title": "Volgorde", "summary": "x", "change": {"move": "svc.p.t4", "after": "svc.p.t1"}, "created": "-3d"}], "deliveries": [{"client": "Claude", "user": "p.monteur", "question": "Hoe meld ik?", "items": ["svc.p", "r.avg"], "at": "-1d"}], "ai_rules": [{"item": "r.salaris", "effect": "block", "client": null, "note": "Vertrouwelijk"}]}, "demo_hooks": {"refs": ["svc.p", "p.monteur"], "gap": "svc.p", "persona_view": "p.monteur"}}'

-- 1. Wie en waar
select throws_ok(format('select app.platform_demo_stage(%L, %L, %L::jsonb)', :'notadmin', :'d', :'pack'), '42501', null,
  'alleen een platformbeheerder laadt een pakket');
select throws_ok(format('select app.platform_demo_stage(%L, %L, %L::jsonb)', :'p', :'real', :'pack'), '42501', null,
  'een gewone tenant kan nooit geladen worden');
select throws_ok(format('select app.platform_demo_stage(%L, %L, %L::jsonb)', :'p', :'d', '{"pack": "test", "version": 1, "format": 2}'),
  '22023', null, 'onbekend pakketformaat geweigerd');
select is(app.platform_demo_step(:'p', :'real', 500), null, 'stap op een gewone tenant doet niets (404)');
select is(app.platform_demo_status(:'p', :'real'), null, 'status van een gewone tenant bestaat niet');
select is(app.platform_demo_status(:'p', :'d') ->> 'status', 'empty', 'lege demotenant: status empty');

grant usage on schema extensions to nordstyr_user, nordstyr_platform;
set local role nordstyr_user;
select throws_ok(format('select app.platform_demo_step(%L, %L, 500)', :'p', :'d'), '42501', null,
  'klantrol kan de loader niet aanroepen');
reset role;
set local role nordstyr_platform;
select lives_ok(format('select app.platform_demo_status(%L, %L)', :'p', :'d'), 'platformrol mag de loader aanroepen');
reset role;

-- 2. Klaarzetten
select is(app.platform_demo_stage(:'p', :'d', :'pack'::jsonb) ->> 'status', 'loading', 'pakket staat klaar');
select is((app.platform_demo_status(:'p', :'d') -> 'skipped'), '{"bestaat_niet": 1, "order_proposals": 1}'::jsonb,
  'onbekende verbandsoort en volgordevoorstel tellen als overgeslagen');
select is((app.platform_demo_status(:'p', :'d') #>> '{hooks,svc.p}')::uuid, app.demo_uuid(:'d', 'node:svc.p'),
  'haakjes verwijzen naar de vaste ids');

-- 3. Stapsgewijs: kleine batches, fase voor fase
select is(app.platform_demo_step(:'p', :'d', 2) ->> 'done', '2', 'stap laadt precies de gevraagde batch');
select is((select count(*) from app.departments where tenant_id = :'d'), 3::bigint, 'twee afdelingen erbij naast de hoofdafdeling');
select is((select count(*) from app.audit_log a where a.tenant_id = :'d' and a.object_table = 'app.departments' and a.action = 'insert'
           and a.at > now() - interval '1 minute' and (a.after ->> 'parent_id') is not null), 0::bigint,
  'laden schrijft geen auditregels');

select app.platform_demo_step(:'p', :'d', 50) from generate_series(1, 2);
select is(app.platform_demo_status(:'p', :'d') ->> 'phase', '3', 'na de kennisbank door naar de flow');
select is((select count(*) from gov_library.nodes where tenant_id = :'d'), 9::bigint, 'alle knopen geladen');
select is((select count(*) from gov_library.effective_access where tenant_id = :'d'), 0::bigint,
  'toegang nog niet herberekend tijdens het laden');
select is((select (review_interval > interval '0') from gov_library.nodes where id = app.demo_uuid(:'d', 'node:svc.p')), true,
  'reviewtermijn is positief');
select ok((select v.reviewed_at + n.review_interval between now() - interval '6 days' and now() - interval '4 days'
           from gov_library.nodes n join gov_library.node_versions v on v.node_id = n.id and v.status = 'published'
           where n.id = app.demo_uuid(:'d', 'node:svc.p')), 'relatieve reviewdatum klopt (-5d)');
select is((select count(*) from gov_library.node_versions where tenant_id = :'d'), 8::bigint, 'versie alleen bij tekst');
select is((select performer_agent_id from gov_library.nodes where id = app.demo_uuid(:'d', 'node:svc.p.t1')),
  app.demo_uuid(:'d', 'agent:a.intake'), 'uitvoerder agent gekoppeld');

-- 4. Fout in een batch: alles van die batch teruggedraaid, status failed, volgende stap probeert opnieuw
update app.demo_load_rows set data = jsonb_set(data, '{decision_id}', to_jsonb(app.demo_uuid(:'d', 'node:svc.p.t3')))
 where tenant_id = :'d' and phase = 3 and seq = 1;
select is(app.platform_demo_step(:'p', :'d', 50) ->> 'status', 'failed', 'tak op een gewone taak = status failed');
select is((select count(*) from gov_library.flow_branches where tenant_id = :'d'), 0::bigint, 'geen halve batch');
select is(app.platform_demo_status(:'p', :'d') ->> 'done', '0', 'cursor blijft staan');
update app.demo_load_rows set data = jsonb_set(data, '{decision_id}', to_jsonb(app.demo_uuid(:'d', 'node:svc.p.t2')))
 where tenant_id = :'d' and phase = 3 and seq = 1;

select app.platform_demo_step(:'p', :'d', 50) from generate_series(1, 6);
select is(app.platform_demo_status(:'p', :'d') ->> 'status', 'ready', 'pakket geladen');
select is((select count(*) from app.demo_load_rows where tenant_id = :'d'), 0::bigint, 'staging opgeruimd');
select ok((select count(*) from gov_library.effective_access where tenant_id = :'d') > 0, 'toegang aan het eind herberekend');
select ok(exists (select 1 from gov_library.effective_access where tenant_id = :'d' and node_id = app.demo_uuid(:'d', 'node:svc.p')
                    and user_id = app.demo_uuid(:'d', 'user:p.hr') and permission = 'read'),
  'tenantbrede pagina leesbaar voor andere afdeling');
select ok(not exists (select 1 from gov_library.effective_access where tenant_id = :'d' and node_id = app.demo_uuid(:'d', 'node:hr.p')
                        and user_id = app.demo_uuid(:'d', 'user:p.monteur')),
  'besloten pagina niet zichtbaar voor andere afdeling');
select is((select status from app.links where tenant_id = :'d'), 'active', 'verband direct actief');
select is((select count(*) from gov_library.node_versions where tenant_id = :'d' and status = 'proposed'), 2::bigint,
  'twee openstaande voorstellen');
select is((select client_name || '|' || jsonb_array_length(items) from app.deliveries where tenant_id = :'d'), 'Claude|2',
  'leveringslog met naam en items');
select is((select count(*) from app.ai_exposure_rules where tenant_id = :'d' and effect = 'block'), 2::bigint,
  'vertrouwelijke kast en AI-regel blokkeren');
select is(app.platform_demo_step(:'p', :'d', 50) ->> 'status', 'ready', 'stap na klaar verandert niets');

-- 5. Uitzonderingen gelden nooit in een echte tenant, ook niet met de instelling gezet
select set_config('app.demo_load', :'real', true);
select is(app.demo_loading(:'real'), false, 'demo-modus kan een gewone tenant niet openen');
select set_config('app.demo_load', '', true);

-- 6. Al geladen: eerst beginstand. Beginstand = reset + zelfde pakket opnieuw klaar.
select throws_ok(format('select app.platform_demo_stage(%L, %L, %L::jsonb)', :'p', :'d', :'pack'), '55000', null,
  'tweede pakket over een geladen set geweigerd');
select is(app.platform_demo_restore(:'p', :'d', 'Demo Loader') ->> 'phase', '1', 'beginstand zet hetzelfde pakket opnieuw klaar');

select * from finish();
rollback;
