# Schema's `app` (kern) en `gov_library` (module) — samenvatting

Alle tabellen: RLS enable+force, audit-trigger, `tenant_id` (behalve `tenants`, `permissions`).

| Tabel | Kern | Schrijven vereist |
|---|---|---|
| tenants | name, status, plan, limits (max_users), settings (o.a. `extraction` = {provider, model} voor import) | platform (`app.create_tenant`, `app.platform_*`); `settings.extraction` via `app.set_extraction_model` (tenant.settings) |
| modules | catalogus: code, kind (governance/identity/connector), schema_name | alleen migraties |
| tenant_modules | tenant × module aan/uit + config; één governance tegelijk; klant leest niet | alleen platform |
| identity_kinds | IdP-soort: provider-patroon + claimpad voor de tenant-ref | alleen migraties |
| tenant_identity_providers | tenant × kind × ref (Entra tid, Google hd, SSO-id); ref uniek | platform |
| platform_admins | auth-gebruikers van team NordStyr (geen tenant) | alleen platform |
| users | auth_user_id, idp_type, external_id, email, status | users.manage |
| groups, group_members | IdP- of handmatige groepen | users.manage |
| permissions | vaste catalogus (code, category) | alleen migraties |
| departments | boom via parent_id, geen cycli | access.manage |
| org_levels | name, rank (1 = hoogst) | access.manage |
| roles | name, is_system (startsjabloon, niet te verwijderen) | access.manage |
| role_permissions | role × permission × scope (own_department, department_tree, organization) | access.manage |
| user_roles | user × role × department (null = org) × org_level | access.manage |
| gov_library.level_types | vaste ladder, position 1..5: Bibliotheek, Kast, Proces, Taak, Stap; gezaaid door `gov_library.on_enable` zodra de module aan gaat (kern roept `<schema>.on_enable(tenant)` aan) | alleen naam, access.manage |
| gov_library.nodes | boom; owner, department, org_level, inherit, visible_upward, review_interval; `sort_key` (fractionele index, collatie C, volgorde van broers/zussen), `flow_kind` task/decision en `flow_lane` main/side (alleen Taak en Stap) | own op parent (root: node.own in afdeling) |
| gov_library.flow_branches | takken van een beslispunt: label, kind (next = doorgaan, node = naar broer/zus `target_id`, end + `end_label`), sort_key | own op de ouder van het beslispunt (`can_edit_flow`) |
| gov_library.node_versions | version, status (draft/proposed/published/superseded/rejected), content, note (voorsteller), review_note (afwijsreden) | contribute (concept), own (publiceren) |
| gov_library.version_sources | origineel importbestand bij een versie: file_name, mime, size, sha256, storage_path (`<tenant_id>/...` in privé bucket `imports`, EU); onveranderlijk; lezen = eigenaar of uploader | contribute (als zichzelf) |
| gov_library.grants | node × subject (user/group/role/department[+min_level_rank]) × read/contribute/own | own op knoop of access.manage |
| gov_library.effective_access | user × node × permission, vooraf berekend; RLS op content leest alleen dit | alleen `gov_library.recompute_access` |
| ref_data.cabinets | referentiekast: name, category (hr/legal/compliance/brand/other), owner | access.manage |
| ref_data.items | onderwerp in kast (kind topic/system/data_object); owner leeg = kasteigenaar | kasteigenaar of access.manage |
| ref_data.item_versions | zoals node_versions; gepubliceerd leest iedereen, concept/voorstel alleen maker + eigenaar | iedereen draft/proposed; eigenaar publiceert/wijst af |
| ref_data.sources | bron in ander systeem (adapter, system, label, ref) | eigenaar onderwerp |
| ref_data.documents | bestand bij onderwerp (pdf, docx, xlsx, md, ...), privé bucket `reference` onder `<tenant_id>/`; geen update | eigenaar onderwerp; iedereen leest |
| ref_data.document_texts | tekst uit het document voor AI (status ok/unsupported/empty/unreadable/too_large, max 300k tekens); afgeleid, geen audit, geen update | eigenaar onderwerp (bij upload); iedereen leest |
| agents | benoemde AI-agents (name uniek, description, model, status active/retired); alleen weergave van wie uitvoert, geen rechten of data | lezen iedereen; tenant.settings |
| ai_runs | log van elke taalmodelaanroep: route, provider/model, tekens in/uit, status (started/ok/failed/blocked); nooit inhoud of sleutels. Schrijven alleen via `app.ai_reserve`/`ai_finish` | functies |
| audit_log | actor, action, object, before/after; append-only | alleen triggers |

## Functies
- `app.set_context(tenant, user)` context voor de transactie; weigert onbekende/inactieve gebruiker.
- `app.current_tenant()`, `app.current_user_id()`.
- `app.has_permission(code, department default null)`: null = organisatiebreed (scope organization).
- `app.department_subtree(dept)` afdeling + sub-afdelingen.
- `app.create_tenant(name, admin_email, ...)` maakt niveaus (C-level, Management, Lower management, Werknemer), hoofdafdeling, 4 startrollen en de eerste Tenantbeheerder.

- `gov_library.can(node, permission)` leest effective_access voor de huidige gebruiker.
- `gov_library.recompute_access(tenant)` draait via statement-triggers bij elke wijziging in knopen, grants, rollen, afdelingen, niveaus, groepen, gebruikers.

- `app.resolve_login(auth_user)` + `app.custom_access_token_hook(event)`: tenant via IdP-claim, koppelt bestaande gebruiker (external_id of e-mail binnen die tenant) of maakt hem JIT aan zonder rol; inactief = 403.

## Ladder bibliotheek (10 dec 2026)
Bovenaan alleen Bibliotheek (organisatie: strategie, missie, visie, bestuursbesluiten; geen kinderen) of Kast (afdeling). Elk kind precies één laag onder zijn ouder: Kast > Proces > Taak > Stap. Trigger `gov_library.ladder_check` (melding met hint 'user'). Organisatiebrede kasten (`org_wide`) zijn vrijgesteld tot ze naar referentiedata verhuizen. API: `POST /v1/library/nodes` zonder `level_type_id` kiest de volgende laag (bovenaan: Kast). `get` geeft `level` en `trail` (kruimelpad: id, titel, laag).

## Zichtregels bibliotheek
Recht = (rolrecht node.* met scope die de afdeling van de knoop dekt ∩ niveau gelijk of hoger) ∪ (grant op knoop/voorouder ∩ rolrecht ergens) ∪ eigenaar van knoop/voorouder. `inherit=false` stopt grants en eigenaarschap van boven; `visible_upward=false` laat alleen het eigen niveau toe. Scope department_tree geeft ook leesrecht op content van bovenliggende afdelingen (besluit 3 dec). Afdeling en niveau erven van boven als ze leeg zijn. Lezers zien alleen published versies.

## Besluiten
- Zicht loopt via eigen afdeling + sub-afdelingen, ook voor C-level (Guus, 3 dec 2026).
- Beheer van rollen en toewijzingen is voorlopig alleen organisatiebreed; gedelegeerd beheer per afdeling volgt (risico op escalatie).

## Modules en platform (6-9 dec 2026)
- `app.module_enabled(code)`, `app.active_modules()`: kern en API vragen op of een module aan staat. Rechten van een uitgeschakelde module (`permissions.module_code`) tellen niet.
- `app.notify_access_change(tenant)` roept `<schema>.on_access_change` aan van elke ingeschakelde module (statement-triggers op rollen, afdelingen, niveaus, groepen, gebruikers).
- Platform (execute alleen `nordstyr_platform`): `platform_set_module`, `platform_add_identity_provider`, `platform_set_plan`, `platform_set_status`, `platform_list_tenants`, `platform_export_tenant` (alle schema's), `platform_delete_tenant` (alleen gepauzeerd + naam als bevestiging; wist ook audit-log).
- Versies (9 dec): bijdrager wijzigt alleen draft/proposed; gepubliceerd is onveranderlijk behalve -> superseded en reviewed_at/by; superseded is definitief (trigger `gov_library.versions_immutable`). Naar de bovenste laag verplaatsen vereist `node.own` in de afdeling.

## Pilotblokkers (10 dec 2026)
- Audit trail: `/v1/audit` (filters table/actor/object/from/to, cursor `before` = id, `format=csv`), recht `audit.read`. Inhoudsvelden van moduletabellen (content, title, note, ...) worden afgeschermd.
- `gov_library.node_audience(node)`: wie leest/draagt bij/beheert nu (eigenaar of access.manage). API `/v1/library/nodes/:id/audience`, keuzelijsten `/v1/library/directory`.
- `app.platform_list_modules()` (nordstyr_platform); platform-API `/platform/modules`, `POST /platform/tenants/:id/identity-providers`.

## Organisatiebrede kennis en externe bronnen (10 dec 2026)
- `gov_library.nodes.org_wide`: alleen bovenste laag, geen afdeling nodig; aan/uit alleen met access.manage (trigger `org_wide_guard` + insert-policy). `recompute_access` geeft iedereen met een node.*-rol leesrecht op de subboom (via_org), begrensd door inherit=false en een niveau op de knoop. Eigenaar per onderwerp via owner_user_id.
- `gov_library.node_sources`: verwijzing (adapter, system, label, ref) naar PIM/DAM/HR/legal zonder inhoud op te slaan. Lezen = leesrecht op knoop, schrijven = eigenaar. Adapter = connectormodule (`src_link`, standaard aan); registry `apps/api/src/sources/registry.ts`.
- MCP `get_guardrails`: organisatiebrede goedgekeurde pagina's + bronnen als basiscontext; list_library zet ze bovenaan.
- Principe hybride second brain (Guus 10 dec): NordStyr slaat op wat nergens anders een thuis heeft, verwijst naar wat al in systemen staat; één gecontroleerde laag naar AI.

## Contextlevering en leveringslog (10 dec 2026)
- `app.deliveries`: append-only log per MCP-levering: user, client_id (OAuth-client uit token), client_name (trigger leest `auth.oauth_clients`), tool, query, items `[{id, version}]` (geen inhoud, geen FK naar module). Lezen = eigen rijen of `audit.read`; insert alleen als jezelf; geen update/delete. API `/v1/deliveries` (+ `/facets`): titels via `GovernanceModule.titles`, dus alleen voor wie de pagina mag lezen.
- API `GET /v1/overview/capture` (via withContext, geen opslag): geïmporteerde documenten (30 dgn), eigen open voorstellen, lege plekken (proces zonder taken, taak zonder stappen, alleen waar je mag bijdragen), stilstaande eigen concepten (`GovernanceModule.captureOverview`); webapp `#/capture` (importpagina nu `#/import`). Geen origin-kolom nodig.
- API `GET /v1/overview/govern` (via withContext, geen opslag): voorstellen die op jou wachten, verlopen reviews, taken zonder gepubliceerde versie en voortgang per kast (`GovernanceModule.overview`); webapp `#/govern`.
- API `GET /v1/overview/deliver` (laatste 7 dagen, via withContext, geen opslag): leveringen per AI-toepassing, vragen zonder context, meest geleverde pagina's, geleverde pagina's met open voorstel (`GovernanceModule.openProposals`). Webapp `#/deliver` (pijlerkop Deliver).
- MCP `get_context(question, max_pages)`: guardrails eerst, dan `GovernanceModule.relevant` (termen uit de vraag, titel telt 3, inhoud 1; Fase 2: hybride zoeken + reranker), budget 40k tekens. get_context, get_page en get_guardrails loggen in dezelfde transactie.

## Verwijderen met doorschuiven (10 dec 2026)
BEFORE DELETE-triggers (kern `app.*_before_delete`, module `gov_library.*_before_delete`) schuiven naar de veilige kant: afdeling → sub-afdelingen en items naar bovenliggende, toewijzingen en grants op de afdeling vervallen; niveau → personen naar lager niveau, items naar hoger; laag → items naar laag erboven. Hoofdafdeling/laatste laag alleen als er niets meer aan hangt. Eigen meldingen met `hint = 'user'` toont de API letterlijk; andere DB-fouten worden een vaste Nederlandse tekst (`apps/api/src/errors.ts`).

## Meldingen (10 dec 2026)
- `app.notification_state`: per gebruiker "gezien tot" (eigen rij). De meldingen zelf worden niet opgeslagen maar afgeleid (API `/v1/library/notifications`, laatste 30 dagen): nieuw voorstel en verlopen review voor eigenaren, goedgekeurd/afgewezen voor de voorsteller. Titel alleen als de gebruiker de pagina mag lezen. `node_versions.decided_at` (trigger `set_decided_at`) = moment van publiceren/afwijzen. E-maildigest: nog niet.

## Referentiedata (module ref_data, 10 dec 2026)
- Vervangt organisatiebrede kasten (`org_wide`, verwijderd uit `gov_library.nodes`). Bedrijfsbrede kennis los van de governance-module; AI krijgt gepubliceerde onderwerpen als guardrails (`get_guardrails`, `get_context`).
- `ref_data.owns_item(item)`, `ref_data.owns_cabinet(cab)`, `ref_data.next_version(item)`; `on_access_change` doet niets (rechten hangen niet af van rollen).

## Architectuurplaat (ref_data + app.links, 12 dec 2026)
- `ref_data.items.kind` = `topic` | `system` | `data_object` (vast na aanmaken); kastcategorie `architecture`. `items.is_nordstyr` = NordStyr zelf als systeem (max. 1 per tenant).
- Velden in `item_versions.content` (dus versies, voorstel, eigenaar publiceert), gecontroleerd door `ref_data.profile_error`; geen andere sleutels:
  - system: `{"text", "system": {"catalog_name" (naam uit connections/catalog.ts of leeg), "vendor", "layer" (front_office|back_office|data|ai), "role", "hosting", "eu" (bool), "status" (in_use|phasing_out)}}`
  - data_object: `{"text", "data_object": {"description", "source_system" (id systeem = bron van waarheid)}}`
- Verbandsoorten (besluit Guus 12 dec), punten bewaakt door `ref_data.links_check_architecture`: `exchanges_data_with` (systeem-systeem; `links.attributes` = `{direction: one_way|two_way, data_objects: [id], frequency: realtime|hourly|daily|weekly|monthly|on_demand, technique: api|file|middleware|other, middleware?: tekst}`), `uses_system` (taak-systeem), `maintains_data` (proces-dataobject; `{action: create|update}`).

## Procesvolgorde (10 dec 2026, stap 1 van 5)
- Volgorde is de bron, het schema wordt afgeleid (geen x/y). Lijsten sorteren op `sort_key`. Nieuwe of verhuisde knoop komt achteraan.
- `gov_library.set_flow(node, move, after, kind, lane)` (security definer): volgorde/soort/baan; vereist `own` op de ouder en zicht op de knoop, anders false (= 404). Onzichtbare broers/zussen houden hun plek.
- `gov_library.readiness(node)`: ready (gepubliceerd) / waiting (voorstel) / gap; null als onzichtbaar. `gov_library.visible_target(target)`: doel van een tak of de eerstvolgende zichtbare erna (pijl springt over onzichtbaar).
- Opruimen: doel verwijderd = tak wordt `next`; beslispunt terug naar taak of verhuisd = takken weg. Rechtenherberekening alleen bij zichtkolommen (niet bij volgorde).
- `nodes.flow_x/flow_y` (null = elkjs plaatst): alleen weergave van de schema-editor; volgorde (`sort_key`) blijft bron voor get_context. `set_flow_pos(node,x,y)` (`can_edit_flow`), via PATCH flow `{x,y}`.
- Uiterlijk van pijlen (alleen weergave): `nodes.flow_look` (volgordepijl uit dit onderdeel), `flow_branches.look`, `flow_dependencies.look`; jsonb `{label?, from?, to? (t|r|b|l), bx?+by? (knik)}`, gecontroleerd door `valid_look`. Zetten: `set_flow_look(node, look)` / `set_dependency_look(dep, look)` (security definer, `can_edit_flow`), tak via branch_write. API: PATCH flow `{look}`, PATCH branch `{look}`, `PATCH /nodes/:id/dependencies/:did {look}`.
- API: `GET/PATCH /v1/library/nodes/:id/flow` (Proces of Taak), `POST/PATCH/DELETE /v1/library/nodes/:id/branches[/:bid]`.
- Stap 2: `nodes.flow_parallel` (Taak/Stap) = start tegelijk met de vorige; volgende wacht op de groep. `set_flow(..., p_parallel)` (6 args; 5-args-vorm = doorgeefluik).
- `gov_library.flow_dependencies (node_id pas na after_id)`: Proces/Taak/Stap, over processen en afdelingen binnen de tenant; kringcheck-trigger (ziet alles, tenantlock). Zien = beide kanten zichtbaar; maken/verwijderen = `can_edit_flow(node_id)` + zicht op after_id. Geen `for all`-policy (lekt anders).
- API: flow-items hebben `flow_parallel` en `depends_on`; `GET/POST /v1/library/nodes/:id/dependencies`, `DELETE .../dependencies/:did`. Kring = 400 met melding.
- Stap 5: `get_context` (MCP en /v1/context-test) geeft bij een Taak/Stap-pagina `process`: positie n van m, daarvoor/daarna (groep bij tegelijk), pas na, beslispunt-takken en via welk beslispunt bereikt, als tekst. Via `GovernanceModule.processText`; onzichtbare buren ontbreken (RLS), geen migratie.

## Importvoorstel met boom (10 dec 2026)
- `gov_library.import_proposals`: doelpagina (`parent_id`), `tree` (jsonb: `nodes[]` met key, title, text, kind, lane, parallel, branches[label, kind next|node|end, target = key, end_label], depends_on[key], children[]; plus `open_questions`), status proposed/applied/rejected (afwijzen met `review_note`), bronbestand, model. Zien = indiener of eigenaar doelpagina; indienen = bijdrager als zichzelf; beslissen = eigenaar, eenmalig (trigger `import_proposal_guard`).
- `gov_library.apply_import(id, tree default null)` (security invoker): eigenaar keurt (eventueel aangepaste) boom in één transactie goed: knopen op volgorde onder de doelpagina (ladder bewaakt), tekst = gepubliceerde versie 1, takken (onbekend doel = doorgaan), pas na (onbekende sleutel overgeslagen), bronbestand aan eerste nieuwe pagina. Geeft ids van de bovenste nieuwe knopen, null = 404.
- API: `POST /v1/library/nodes/:id/import` met `mode=tree` (alleen op Kast of Proces): model (`capture/tree.ts`, `extractProcess`) -> gecontroleerde boom -> importvoorstel (201: id, tasks, decisions, steps); geen model = 503, modelfout = 502. `GET /v1/library/import-proposals[?status=proposed|applied|rejected|all]`, `GET .../:id` (met tree), `POST .../:id/apply` (optioneel `{tree}`), `POST .../:id/reject` (`{reason}`). Eval met echt model: `apps/api/eval/import-tree.eval.ts`.

- AI-limieten (10 dec): `tenants.ai_daily_tenant` (50) en `ai_daily_user_max` (20) zet team NordStyr (`platform_set_ai_limits`); tenantbeheerder zet `settings.ai_daily_user` binnen dat maximum (`set_ai_user_limit`). `ai_reserve` vóór elke modelaanroep (dag = Europe/Amsterdam, geblokkeerd telt niet mee), `ai_usage()` voor het scherm.

## Eigenaar en uitvoerder (11 dec 2026)
- Eigenaar (`nodes.owner_user_id`) blijft altijd een mens: beslist, keurt goed, geeft beheerrecht. Uitvoerder = `nodes.performer_user_id` of `performer_agent_id` (hoogstens één, actief; zetten = update-recht op de knoop). Uitvoerder geeft geen rechten.
- `gov_library.node_people(node)` → `{owner, performer}` met `kind` user/agent, `name`, `via` (niveau waarvan geërfd, null = eigen); invoker, klim stopt bij onzichtbare ouder. In API: knoop (`people`), pagina, flow-items. Agents: `/v1/agents`.

## Wat AI krijgt (11 dec 2026)
- Besluit Guus: standaard open, per koppeling dicht te zetten. `app.ai_exposure_rules`: item_id (id uit elke module, geen FK) × client_id (null = alle AI-koppelingen) × role_id (null = iedereen) × effect block/allow. `app.ai_client_policies`: per OAuth-client `mode` open/allowlist (geen rij = open). Lezen en beheren: access.manage.
- `app.ai_exposure(p_client)` (security definer): modus + geblokkeerde en toegestane ids voor de huidige gebruiker (via zijn rollen). De API filtert: item of iets in zijn kruimelpad geblokkeerd = achtergehouden; allowlist = item of voorouder moet toegestaan zijn. Blokkeren wint.
- `app.deliveries.withheld`: aantal achtergehouden items per levering (geen ids).

## Demotenant (12 dec 2026)
- `tenants.is_demo`: alleen waar via `app.platform_demo_create(actor, name, admin_email, admin_name)`; daarna onveranderlijk (trigger `demo_guard`).
- `app.platform_demo_reset(actor, tenant, confirm_name, set_code)`: weigert als de tenant geen demo is, de naam niet klopt of `actor` geen platformbeheerder is; execute alleen `nordstyr_platform`. Cascade-wist de tenant en bouwt hem op met hetzelfde id: tenantrij (instellingen leeg), modules, IdP's en de oudste Tenantbeheerder blijven; vangnetlus wist elke tabel met `tenant_id` (app + moduleschema's, ook nieuwe) en weigert als er iets achterblijft. Basisinrichting via `app.seed_tenant_baseline` (ook gebruikt door `create_tenant`).
- `app.platform_demo_events`: platformlog (create/reset, actor, set, gewiste rijen), append-only, geen FK (blijft na wissen), alleen via `app.platform_demo_events(limit)`.
## Kennisverbanden (12 dec 2026, second brain stap 1)
- `app.links`: getypeerd verband tussen twee items uit elke module (`from_module`/`from_id` → `to_module`/`to_id`, geen FK; kern kent geen module). Soort (vaste lijst): `depends_on` (hangt af van), `feeds_into` (levert aan), `complies_with` (moet voldoen aan), `conflicts_with` (botst met), `see_also` (zie ook), plus architectuur: `exchanges_data_with`, `uses_system`, `maintains_data` (zie Architectuurplaat). `attributes` jsonb per soort (`app.link_attributes_error`), alleen te wijzigen door de voorsteller zolang het een voorstel is. `origin` user/ai/import, `status` proposed/active/objected/rejected/retired, voorsteller, beslisser, `review_note`. Eén levend verband per bron × doel × soort. Ladder (`parent_id`) wordt niet opgeslagen: de graaf-API leidt die af als `part_of`.
- Regels (trigger `app.links_fill`): nieuw = altijd voorstel van jezelf; bron-eigenaar keurt goed/wijst af/trekt in; doel-eigenaar maakt bezwaar op een actief verband (objected → bron-eigenaar beslist opnieuw). Soort, bron en doel vast. Voorsteller wijzigt toelichting of verwijdert zolang voorstel.
- Zien = beide punten zichtbaar (RLS via `app.link_item_visible`). Modulehooks (verplicht, schema-lint): `<schema>.link_visible(uuid[])`, `link_owns(uuid)`, `link_hidden()`; kern roept ze dynamisch aan. `app.link_hidden()` = aantal onzichtbare items per module (anonieme punten, alleen een getal).
- Item verwijderd = verbanden weg (trigger `forget_links` op `gov_library.nodes` en `ref_data.items`). Flow-afhankelijkheden en richtlijnkoppelingen staan nog in hun eigen tabellen (latere migratie naar `depends_on`/`complies_with`).
- API (`apps/api/src/links.ts`): `GET /v1/links?item=` (levend, `all=1` alles, met titels), `POST /v1/links` {from_id, to_id, kind, note} (module bepaalt de database; onzichtbaar = 404, bestaat = 409), `POST /v1/links/:id/decide` {status active|rejected|objected|retired, note}, `DELETE /v1/links/:id` (eigen voorstel). `GET /v1/graph[?status=active]`: neutraal `{kinds, nodes[id, module, type, title, parent_id, group], edges[id, from, to, kind, status, origin, derived], hidden[module, count]}`; ladder = `part_of` (derived), groep = bovenste zichtbare voorouder of module-groep. Modules leveren knopen via optioneel `graph(tx)` op hun adapter.

## Demoloader (12 dec 2026)
- `app.demo_loads` (één per demotenant: pakket, versie, status loading/failed/ready, fase 1-7, cursor, totalen, overgeslagen, haakjes, ankertijd, bronpakket) en `app.demo_load_rows` (staging, leeg na laden). Alleen platform, geen policies.
- `app.platform_demo_stage(actor, tenant, pakket)`: format 1, alleen lege demotenant; zet sleutels om naar vaste ids `app.demo_uuid(tenant, '<soort>:<sleutel>')`, relatieve tijden via `app.demo_rel`. Fasen: organisatie, kennisbank, flow, richtlijnen (+ landschap), verbanden (alleen soorten die `links_kind_check` kent), activiteit (voorstellen, leveringslog, Wat AI krijgt), afronden.
- `app.platform_demo_step(actor, tenant, n)`: n rijen in één transactie, idempotent; fout = status failed + melding, cursor blijft. Afronden = één `notify_access_change`. `platform_demo_status`, `platform_demo_list`, `platform_demo_restore` (reset + zelfde pakket).
- Demo-modus (`app.demo_load` = tenant én `is_demo`, `app.demo_loading`): geen herberekening per batch, geen audit, verbanden en leveringen met eigen status/tijd. `app.demo_purging`: reset herberekent niet. Reset wist eerst tabel voor tabel (FK's zonder cascade), dan de tenant.
- Mapping: manager = Eigenaar (Management), medewerker = Bijdrager (Werknemer) in eigen afdeling; `visibility: tenant` = leesgrant hoofdafdeling; vertrouwelijke kast = AI-blokregel; AI-voorstel = versie zonder `created_by`, note "Govern-AI (demo): ...". Volgordevoorstellen bestaan niet (overgeslagen).
- API `/platform/demo` (platform_demo.ts): GET lijst, POST aanmaken, GET `:id`, PUT `:id/pack`, POST `:id/step`, POST `:id/restore`, POST `:id/reset` (+ Storage `imports`/`reference` onder `<tenant>/`), GET `events`.
