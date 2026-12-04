# NordStyr v1

Multi-tenant SaaS: goedgekeurde bedrijfskennis (bibliotheek) die via MCP als context naar AI-toepassingen gaat.
Bron van waarheid voor keuzes: technisch ontwikkelplan (claude.ai artifact 5eyc1mwf9co4zjAGLfqymV) en afwijkingenregister.

## Stack
- Postgres 17 op Supabase (EU, Frankfurt), project-ref `ykrxrlifqhyobglcrseh`. Code blijft Postgres-puur.
- TypeScript-monorepo (pnpm): `apps/web` Next.js, `apps/api` Hono, `apps/mcp`, `packages/db` Kysely. (Volgt per PR.)

## Mappen
- `supabase/migrations/` SQL-migraties, enige plek voor schemawijzigingen. Nooit handwerk in het dashboard.
- `supabase/tests/*.test.sql` pgTAP-tests: isolatie, rechtenmatrix, schema-lint. Blokkerend in CI.
- `docs/schema.md` korte schema-samenvatting. Lees dit, niet alle migraties.
- `scripts/db-test.sh` migraties op lege db + alle tests (`DATABASE_URL` verplicht).
- `apps/api` Hono-API: `src/auth.ts` (JWT → tenant_id/app_user_id), `src/db.ts` (`withContext`), `src/app.ts` (routes), `src/mcp.ts` (MCP-server op /mcp, alleen lezende tools). Tests: `pnpm --filter @nordstyr/api test` na db-test.sh.

## Regels (niet onderhandelbaar)
- Alle tabellen in schema `app` (niet ontsloten via Data API). Elke tabel: `tenant_id not null`, RLS `enable` + `force`, policies `to nordstyr_user`, audit-trigger `app.audit_row()`.
- Cross-tenant verwijzingen onmogelijk: samengestelde FK's `(tenant_id, x_id)`.
- Context per transactie via `app.set_context(tenant, user)`; zonder context nul rijen.
- Rechten: `app.has_permission(code, department)`. Nieuwe rechtcode = rij in `app.permissions` + test.
- Login: `app.custom_access_token_hook` zet tenant_id + app_user_id in het token; tenant via IdP-claim (Entra tid, Google hd, SAML-provider), nooit via e-maildomein.
- Onzichtbaar = 404, nooit 403. Beheerder is niet automatisch lezer.
- Buiten scope v1: alternatieve weergaven van de bibliotheek (bijv. ISO).
- Tests voor isolatie en rechten nooit aanpassen om groen te worden. Elke nieuwe tabel/actie breidt ze uit.
- Geen secrets in de repo. Migraties op het remote project alleen na akkoord van Guus.

## Werkwijze (token-zuinig)
- Lees gericht: `grep`/regelbereik, geen hele bestanden als het niet hoeft.
- Lees NIET: het HTML-prototype (300 KB, alleen grep op een scherm), `.claude/skills/**/references` tenzij nodig, lockfiles.
- Kleine PR's, één onderwerp. Na een falende test alleen die test opnieuw: `scripts/db-test.sh supabase/tests/<file>` (met `SKIP_MIGRATE=1` als migraties niet veranderden).
- Supabase-vragen: skill `supabase` (in `.claude/skills`), Postgres/RLS-performance: `supabase-postgres-best-practices`.
- Remote migraties: bestandsnaam-versie = versie in `supabase_migrations.schema_migrations` op Nordstyr V1. Na `apply_migration` het bestand hernoemen naar de versie die Supabase gaf.
