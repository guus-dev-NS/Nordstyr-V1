# Een methodiekmodule toevoegen

Een governance-module bepaalt hoe een klant kennis vastlegt (nu `gov_library`: Kennisbank met Afdeling > Proces > Taak > Stap; later bijv. ISO of SQEME).
De kern kent geen module bij naam. Een nieuwe methodiek bouw je als extra module en zet je per tenant aan; er is geen kernwijziging nodig.
Besluit: modulaire monoliet, methodiek is code per module (geen configuratie).

## Stappen

1. **Catalogusrij** in een nieuwe migratie (`supabase/migrations/`, versie nieuwer dan de laatste): `insert into app.modules (code, kind, name, schema_name, is_default) values ('gov_iso', 'governance', '<neutrale naam>', 'gov_iso', false)`. `kind = 'governance'`.
2. **Eigen schema** `gov_iso` voor de data. Regels uit CLAUDE.md gelden: `tenant_id not null`, samengestelde FK's `(tenant_id, id)` naar de kern, RLS `enable` + `force`, policies `to nordstyr_user`, audit-trigger `app.audit_row()`. De kern verwijst nooit naar de module.
3. **Hooks in de database** (optioneel, de kern roept ze aan als ze bestaan): `gov_iso.on_enable(p_tenant uuid)` zaait de startdata (bijv. lagen) zodra de module voor een tenant aan gaat; `gov_iso.on_access_change(p_tenant uuid)` na wijziging van rechten. Zie `gov_library.on_enable` als voorbeeld.
4. **Adapter** `apps/api/src/modules/gov_iso.ts` die `GovernanceModule` uit `modules/types.ts` implementeert. Verplicht: `code`, `describe`, `list`, `get`, `search`, `addVersion`, `relevant`, `titles`, `accessOf`. Optioneel (zonder = functie ontbreekt, route geeft 404/leeg): `processText`, `openProposals`, `notifications`, `ownsAnything`, `proposals`, `publish`, `reject`, `confirmReview`, `reviewDue`, `overview`, `captureOverview`, `importTarget`, `applyImport`.
5. **`describe(tx)`** is het contract met de rest: lagen (`position`, `name`, `children`, `has_flow`, `org_wide`). De webapp (`apps/web/src/methodology.ts`) rendert navigatie, kruimelpad en teksten hieruit; de import-prompt gebruikt de laagnamen via `importTarget().levels`. Hardcode dus geen laagnamen in de kern of web.
6. **Import** (optioneel): `importTarget(tx, id)` zegt of een doelpagina een import kan ontvangen (`mode` "create" of "children", `levels` = [proces, taak, stap]); `applyImport(tx, proposalId, tree)` past een goedgekeurd voorstel toe. Heeft de methodiek een andere boomvorm, breid dan `capture/tree.ts` uit.
7. **Registreren** in `apps/api/src/modules/registry.ts`: voeg de adapter toe aan `governance`.
8. **Routes** (optioneel) in `gov_iso.routes.ts` onder een eigen prefix, gemount in `app.ts`. Onzichtbaar = 404, nooit 403. Rechtencheck in de database (`app.has_permission`, RLS), niet in de API.
9. **Rechtcodes**: nieuwe code = rij in `app.permissions` (met `module_code`) plus test.
10. **Aanzetten per tenant**: alleen team NordStyr, `PUT /platform/tenants/:id/modules/:code` (rol `nordstyr_platform`). Klanten zien `app.tenant_modules` niet. Eén governance-module per tenant tegelijk.
11. **Tests**: pgTAP in `supabase/tests/` (isolatie, rechten, `on_enable`), API-test voor `describe` en routes, en `apps/api/test/modulariteit.test.ts` moet groen blijven (geen nieuwe koppeling van kern of web aan de module; allowlists nooit verhogen).
12. **Docs**: `docs/schema.md` bijwerken.

## Let op
- Migraties pas naar remote na akkoord van Guus; de Supabase GitHub-integratie past ze toe bij merge naar main. Nooit via `apply_migration`.
- Bestaande tenants houden hun data; `on_enable` draait alleen bij aanzetten.
- MCP-tools (`search_knowledge`, `list_knowledge`, `get_context`) lopen via `governanceFor(tx)`: een nieuwe module krijgt ze zonder extra werk, mits `search`, `list`, `get` en `relevant` kloppen.
