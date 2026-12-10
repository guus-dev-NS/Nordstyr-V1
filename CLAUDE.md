# NordStyr v1

Multi-tenant SaaS: goedgekeurde bedrijfskennis (bibliotheek) die via MCP als context naar AI-toepassingen gaat.
Bron van waarheid voor keuzes: technisch ontwikkelplan (claude.ai artifact 5eyc1mwf9co4zjAGLfqymV) en afwijkingenregister.

## Stack
- Postgres 17 op Supabase (EU, Frankfurt), project-ref `ykrxrlifqhyobglcrseh`. Code blijft Postgres-puur.
- TypeScript-monorepo (pnpm): `apps/api` Hono (API + MCP + platform), `apps/web` Vite + React SPA (headless: praat alleen met de API).

## Mappen
- `supabase/migrations/` SQL-migraties, enige plek voor schemawijzigingen. Nooit handwerk in het dashboard.
- `supabase/tests/*.test.sql` pgTAP-tests: isolatie, rechtenmatrix, schema-lint. Blokkerend in CI.
- `docs/schema.md` korte schema-samenvatting. Lees dit, niet alle migraties.
- `scripts/db-test.sh` migraties op lege db + alle tests (`DATABASE_URL` verplicht).
- `apps/api` Hono-API: `src/auth.ts` (JWT → tenant_id/app_user_id), `src/db.ts` (`withContext`), `src/app.ts` (routes), `src/mcp.ts` (MCP-server op /mcp: `get_context` (guardrails eerst, dan relevante pagina's), lezen + `propose_change`, dat nooit publiceert; elke levering gelogd via `src/deliveries.ts` in `app.deliveries`, scherm Deliver > Leveringslog), `src/admin.ts` (rollenbouwer-API /v1/admin, access.manage), `src/platform.ts` (platform-API voor team NordStyr), `src/settings.ts` (tenantinstellingen, o.a. AI-model), `src/capture/` (documentimport: `extract.ts` omzetten naar Markdown, `model.ts` taalmodel-adapters; nieuw model = entry in `PROVIDERS`; `store.ts` opslag origineel, Supabase Storage via `SUPABASE_SECRET_KEYS`), `src/modules/` (adapters; `gov_library.routes.ts` = bibliotheekbeheer op /v1/library). Tests: `pnpm --filter @nordstyr/api test` na db-test.sh.

## Hosting (tussenoplossing, besluit Guus 9 dec 2026; eindhost na pilots)
- API = Supabase Edge Function `api` (`apps/api/src/edge.ts`, gebundeld door `build:edge`, deploy via `.github/workflows/deploy-api.yml` met repo-secret `SUPABASE_ACCESS_TOKEN`). URL: `https://ykrxrlifqhyobglcrseh.supabase.co/functions/v1/api`. Edge-secrets: `WEB_ORIGIN`, `MCP_PUBLIC_URL`, optioneel per taalmodel-aanbieder (`MISTRAL_API_KEY`, `AZURE_OPENAI_ENDPOINT`/`AZURE_OPENAI_API_KEY`, `OPENAI_COMPAT_BASE_URL`/`OPENAI_COMPAT_API_KEY`) en standaard `EXTRACTION_PROVIDER`/`EXTRACTION_MODEL`.
- Webapp = Cloudflare Workers static assets (`wrangler.jsonc`, build `pnpm --filter @nordstyr/web build`, deploy `npx wrangler deploy`). URL: `https://nordstyr-v1.guus-ca4.workers.dev`.
- Draagbaar: `src/main.ts` is de enige samenstelling; `src/server.ts` draait dezelfde API op Node.

## Webapp
- Huisstijl op één plek: `apps/web/src/theme/tokens.css` (kleuren, fonts, maten). `components.css` gebruikt alleen variabelen; een test weigert kleurwaarden buiten tokens.css.
- Login via Supabase Auth (Entra); data alleen via `apps/web/src/api.ts`. Openbaar zonder login: `/trust` (trust center, inhoud in `pages/Trust.tsx`, open punten `[invullen]`). Platformscherm `#/platform` alleen bij token-claim `platform_admin`. Config in `.env.local` (zie `.env.example`), API-CORS via `WEB_ORIGIN`.

## Modulair (besluit Guus 6 dec 2026: modulaire monoliet, geen microservices)
- Kern = schema `app` (tenants, gebruikers, afdelingen, rollen, rechten, audit, modules, platform).
- Modules: `governance` (nu `gov_library`, later ISO/SQEME), `identity` (sso_entra/google/saml), `connector` (connector_mcp).
- De kern verwijst nooit naar een module. Een module met data krijgt een eigen schema, verwijst via `(tenant_id, id)` naar de kern en levert `<schema>.on_access_change(tenant)`.
- API: governance via `apps/api/src/modules/types.ts` (`GovernanceModule`), keuze in `modules/registry.ts`. Nieuwe module = catalogusrij in `app.modules` + adapter + tests.
- Modules aan/uit en plan/limieten: alleen team NordStyr (`app.platform_*`, rol `nordstyr_platform`, `/platform/*`). Klanten kunnen `app.tenant_modules` niet lezen.

## Regels (niet onderhandelbaar)
- Alle tabellen in schema `app` of een moduleschema (niet ontsloten via Data API). Elke tabel: `tenant_id not null`, RLS `enable` + `force`, policies `to nordstyr_user`, audit-trigger `app.audit_row()`.
- Cross-tenant verwijzingen onmogelijk: samengestelde FK's `(tenant_id, x_id)`.
- Context per transactie via `app.set_context(tenant, user)`; zonder context nul rijen.
- Rechten: `app.has_permission(code, department)`. Nieuwe rechtcode = rij in `app.permissions` + test.
- Login: `app.custom_access_token_hook` zet tenant_id + app_user_id (en `platform_admin` voor team NordStyr) in het token; tenant via `app.tenant_identity_providers` (Entra tid, Google hd, SAML-provider), nooit via e-maildomein.
- Onzichtbaar = 404, nooit 403. Beheerder is niet automatisch lezer.
- Buiten scope v1: alternatieve weergaven van de bibliotheek (bijv. ISO).
- Hybride second brain (besluit Guus 10 dec 2026): NordStyr slaat op wat nergens anders een thuis heeft; wat al in systemen staat wordt gerefereerd (`gov_library.node_sources`, adapter = connectormodule, `apps/api/src/sources/registry.ts`), nooit gekopieerd. Organisatiebrede kast (`org_wide`, alleen access.manage) = guardrails voor iedereen, via MCP `get_guardrails`.
- Tests voor isolatie en rechten nooit aanpassen om groen te worden. Elke nieuwe tabel/actie breidt ze uit.
- Geen secrets in de repo. Migraties op het remote project alleen na akkoord van Guus.

## Werkwijze (token-zuinig)
- Lees gericht: `grep`/regelbereik, geen hele bestanden als het niet hoeft.
- Lees NIET: het HTML-prototype (300 KB, alleen grep op een scherm), `.claude/skills/**/references` tenzij nodig, lockfiles.
- Kleine PR's, één onderwerp. Na een falende test alleen die test opnieuw: `scripts/db-test.sh supabase/tests/<file>` (met `SKIP_MIGRATE=1` als migraties niet veranderden).
- Supabase-vragen: skill `supabase` (in `.claude/skills`), Postgres/RLS-performance: `supabase-postgres-best-practices`.
- Remote migraties: de Supabase GitHub-integratie past nieuwe migraties toe bij merge naar main (sinds 9 dec 2026; production branch in Supabase = `main`, gecorrigeerd 10 dec). Nooit handmatig of via `apply_migration` toepassen. Bestandsnaam-versie moet uniek en nieuwer zijn dan de laatste in `supabase_migrations.schema_migrations`.
