# NordStyr v1

Zie `CLAUDE.md` voor stack, regels en werkwijze, en `docs/schema.md` voor het datamodel.

Lokaal testen: start een Postgres (bijv. `docker run -d -p 54400:5432 -e POSTGRES_PASSWORD=postgres supabase/postgres:17.12.0.006`)
en draai `DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:54400/postgres pnpm db:test`.
