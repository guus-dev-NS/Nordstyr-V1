# NordStyr v1

Multi-tenant SaaS: goedgekeurde bedrijfskennis (bibliotheek) gaat via MCP als context naar AI-toepassingen.
Bron van waarheid voor keuzes: technisch ontwikkelplan (claude.ai artifact 5eyc1mwf9co4zjAGLfqymV) + afwijkingenregister.

## Stack en hosting
- Postgres 17 op Supabase (EU Frankfurt), ref `ykrxrlifqhyobglcrseh`. SQL blijft Postgres-puur.
- pnpm-monorepo: `apps/api` Hono (API + MCP + platform), `apps/web` Vite + React SPA (headless, alleen via API).
- API = Supabase Edge Function `api` (`src/edge.ts`, `build:edge`, deploy `.github/workflows/deploy-api.yml` bij merge). Edge-secrets: `WEB_ORIGIN`, `MCP_PUBLIC_URL`, `EXTRACTION_PROVIDER`/`EXTRACTION_MODEL`, per aanbieder `MISTRAL_API_KEY`, `AZURE_OPENAI_*`, `OPENAI_COMPAT_*`.
- Web = Cloudflare Workers static assets (`wrangler.jsonc`, `npx wrangler deploy`): https://nordstyr-v1.guus-ca4.workers.dev
- Tussenhosting; eindhost na pilots. Draagbaar: `src/main.ts` = enige samenstelling, `src/server.ts` = zelfde API op Node.

## Commando's
- DB: `scripts/db-test.sh` (migraties op lege db + pgTAP; `DATABASE_URL` verplicht). Eén test: `scripts/db-test.sh supabase/tests/<file>` (+ `SKIP_MIGRATE=1` als migraties gelijk bleven).
- API-tests na db-test: `pnpm --filter @nordstyr/api test`. Alles: `pnpm test`, `pnpm typecheck`. Web build: `pnpm --filter @nordstyr/web build`.

## Waar staat wat
- `supabase/migrations/` enige plek voor schemawijzigingen. `supabase/tests/*.test.sql` isolatie, rechtenmatrix, schema-lint (blokkerend in CI). `docs/schema.md` schema-samenvatting: lees dit, niet alle migraties.
- `apps/api/src`: `auth.ts` (JWT → tenant/app_user), `db.ts` (`withContext`), `app.ts` (routes), `admin.ts` (rollenbouwer /v1/admin), `platform.ts` (team NordStyr; `platform_demo.ts` demotenants laden/wissen), `settings.ts` (tenantinstellingen o.a. AI-model), `deliveries.ts` (leveringslog), `links.ts` (kennisverbanden + neutrale `/v1/graph`), `mcp.ts` (/mcp: `get_context`, `get_guardrails`, lezen, `propose_change` publiceert nooit), `capture/` (import: `extract.ts`, `model.ts` adapters, `tree.ts` document als boom Proces > Taak > Stap + flow, nieuw model = entry in `PROVIDERS`, `store.ts` origineel in Storage), `sources/registry.ts` (externe bronnen), `modules/` (`gov_library.routes.ts` = /v1/library).
- `apps/web`: huisstijl alleen in `src/theme/tokens.css` (test weigert kleuren elders); data alleen via `src/api.ts`; `/trust` openbaar; `#/platform` alleen met claim `platform_admin`. Config `.env.local` (zie `.env.example`).

## Modulair (modulaire monoliet, geen microservices)
- Kern = schema `app`. Modules: `governance` (`gov_library`), `reference` (`ref_data`, `modules/ref_data*.ts`, /v1/reference), `identity` (sso_entra/google/saml), `connector`. Kern verwijst nooit naar een module; module met data = eigen schema, FK via `(tenant_id, id)`, levert `<schema>.on_access_change(tenant)`.
- Governance-API via `modules/types.ts` (`GovernanceModule`) + `modules/registry.ts`. Nieuwe module = rij in `app.modules` + adapter + tests.
- Modules aan/uit, plan/limieten: alleen team NordStyr (`app.platform_*`, rol `nordstyr_platform`). Klanten lezen `app.tenant_modules` niet.

## Regels (niet onderhandelbaar)
- Tabellen alleen in `app` of een moduleschema (niet via Data API). Elke tabel: `tenant_id not null`, RLS `enable` + `force`, policies `to nordstyr_user`, trigger `app.audit_row()`. Cross-tenant FK's onmogelijk: `(tenant_id, x_id)`.
- Context per transactie via `app.set_context(tenant, user)`; zonder context nul rijen. Rechten: `app.has_permission(code, department)`; nieuwe code = rij in `app.permissions` + test.
- Login: `app.custom_access_token_hook` zet tenant_id, app_user_id (en `platform_admin`); tenant via `app.tenant_identity_providers`, nooit via e-maildomein.
- Onzichtbaar = 404, nooit 403. Beheerder is niet automatisch lezer.
- Hybride second brain: sla op wat nergens anders thuis is; wat in systemen staat wordt gerefereerd (`node_sources`, `ref_data.sources`; adapter in `sources/registry.ts`, live ophalen = fase 2), nooit gekopieerd. Bedrijfsbrede kennis (HR, legal, compliance, merk) = module `ref_data` (Instellingen > Referentiedata, kast alleen access.manage, eigenaar publiceert, iedereen leest) = guardrails voor AI; niet in de bibliotheekladder.
- AI-model: klant kiest model, alleen NordStyr-platformsleutels; model krijgt nooit directe DB-toegang, output alleen als voorstel.
- Buiten scope v1: alternatieve bibliotheekweergaven (bijv. ISO).
- Isolatie- en rechtentests nooit aanpassen om groen te worden; elke nieuwe tabel/actie breidt ze uit. Geen secrets in de repo.
- Remote migraties: alleen na akkoord van Guus; de Supabase GitHub-integratie past ze toe bij merge naar main (production branch = main). Nooit handmatig of via `apply_migration`. Versie in bestandsnaam uniek en nieuwer dan de laatste remote.

## Werkwijze (token-zuinig)
- Eén onderwerp per thread en per PR; klein houden.
- Lees gericht (`grep`, regelbereik). Lees NIET: HTML-prototype (alleen grep), `.claude/skills/**/references` tenzij nodig, lockfiles.
- Skills: `supabase`, `supabase-postgres-best-practices` (in `.claude/skills`).
